import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { chromium, type Page } from 'playwright';
import { NetworkLedger, annotateAssets, attachNetworkLedger } from './network-ledger.js';
import { fetchPageWithPlaywright, closeBrowser } from './playwright-fetcher.js';
import type { AssetInfo } from '../types.js';

/** Feed one complete request through the ledger the way DevTools reports it */
function load(
  ledger: NetworkLedger,
  id: string,
  url: string,
  type: string,
  options: { status?: number; protocol?: string; chunks?: number[]; encoded?: number; fail?: boolean } = {}
): void {
  ledger.requestWillBeSent({ requestId: id, type, request: { url } });
  if (options.fail) {
    ledger.loadingFailed({ requestId: id });
    return;
  }
  ledger.responseReceived({ requestId: id, type, response: { url, status: options.status ?? 200, protocol: options.protocol ?? 'h2' } });
  for (const chunk of options.chunks ?? []) ledger.dataReceived({ requestId: id, dataLength: chunk });
  ledger.loadingFinished({ requestId: id, encodedDataLength: options.encoded ?? 0 });
}

function asset(url: string, resourceType = 'script'): AssetInfo {
  return { url, resourceType, statusCode: 200, headers: {}, redirectChain: [], redirectLoop: false };
}

describe('NetworkLedger', () => {
  it('counts transfer from loadingFinished and decoded size from the data chunks', () => {
    const ledger = new NetworkLedger();
    load(ledger, '1', 'https://example.com/', 'Document', { chunks: [40_000, 20_000], encoded: 12_000 });
    load(ledger, '2', 'https://example.com/app.js', 'Script', { chunks: [300_000], encoded: 90_000 });
    load(ledger, '3', 'https://cdn.example.net/a.png', 'Image', { chunks: [50_000], encoded: 50_400, protocol: 'http/1.1' });

    const { ledger: result, byUrl } = ledger.result(2);
    expect(result.totals).toEqual({ requests: 3, transferBytes: 152_400, decodedBytes: 410_000 });
    expect(result.byType.script).toEqual({ requests: 1, transferBytes: 90_000, decodedBytes: 300_000 });
    expect(result.byType.image).toEqual({ requests: 1, transferBytes: 50_400, decodedBytes: 50_000 });
    expect(result.document).toEqual({ url: 'https://example.com/', transferBytes: 12_000, decodedBytes: 60_000, protocol: 'h2' });
    expect(byUrl.get('https://cdn.example.net/a.png')).toEqual({ transferBytes: 50_400, decodedBytes: 50_000, protocol: 'http/1.1' });
    // The document is the page, not a row
    expect(byUrl.has('https://example.com/')).toBe(false);
    expect(result.origins).toEqual(['https://example.com', 'https://cdn.example.net']);
  });

  it('reads an empty body as 0 decoded bytes, and an unfinished request as unknown', () => {
    const ledger = new NetworkLedger();
    load(ledger, '1', 'https://example.com/beacon', 'Ping', { encoded: 180 });
    ledger.requestWillBeSent({ requestId: '2', type: 'Fetch', request: { url: 'https://example.com/stream' } });
    ledger.responseReceived({ requestId: '2', response: { url: 'https://example.com/stream', status: 200, protocol: 'h3-29' } });
    ledger.dataReceived({ requestId: '2', dataLength: 4096 });

    const { ledger: result, byUrl } = ledger.result(0);
    expect(byUrl.get('https://example.com/beacon')).toEqual({ transferBytes: 180, decodedBytes: 0, protocol: 'h2' });
    // Still streaming when the render ended: neither size is known yet
    expect(byUrl.get('https://example.com/stream')).toEqual({ protocol: 'h3' });
    expect(result.totals).toEqual({ requests: 2, transferBytes: 180, decodedBytes: 0 });
  });

  it('adds redirect hops to the transfer of the request they led to', () => {
    const ledger = new NetworkLedger();
    ledger.requestWillBeSent({ requestId: '9', type: 'Script', request: { url: 'http://example.com/app.js' } });
    ledger.requestWillBeSent({
      requestId: '9',
      type: 'Script',
      request: { url: 'https://example.com/app.js' },
      redirectResponse: { encodedDataLength: 310 },
    });
    ledger.responseReceived({ requestId: '9', response: { url: 'https://example.com/app.js', status: 200, protocol: 'h2' } });
    ledger.dataReceived({ requestId: '9', dataLength: 1000 });
    ledger.loadingFinished({ requestId: '9', encodedDataLength: 700 });

    const { ledger: result, byUrl } = ledger.result(1);
    expect(result.totals.requests).toBe(1);
    expect(byUrl.get('https://example.com/app.js')).toEqual({ transferBytes: 1010, decodedBytes: 1000, protocol: 'h2' });
    expect(result.origins).toEqual(['http://example.com', 'https://example.com']);
  });

  it('counts failed subresources: no response, or an error status', () => {
    const ledger = new NetworkLedger();
    load(ledger, '1', 'https://example.com/', 'Document', { status: 200, encoded: 1000 });
    load(ledger, '2', 'https://example.com/missing.js', 'Script', { status: 404, encoded: 200 });
    load(ledger, '3', 'https://gone.example.org/x.css', 'Stylesheet', { fail: true });
    load(ledger, '4', 'https://example.com/frame', 'Document', { status: 500, encoded: 100 });
    load(ledger, '5', 'https://example.com/ok.js', 'Script', { status: 200, encoded: 100 });

    const { ledger: result } = ledger.result(2);
    // A frame's own error status is not a failed subresource, as in the diagnostics
    expect(result.failedRequests).toBe(2);
    expect(result.totals.requests).toBe(5);
  });

  it('takes the row counts from the collector and still totals every request', () => {
    const ledger = new NetworkLedger();
    load(ledger, 'doc', 'https://example.com/', 'Document');
    for (let i = 0; i < 12; i++) load(ledger, `r${i}`, `https://example.com/${i}.png`, 'Image', { encoded: 10 });
    const { ledger: result } = ledger.result(10, 2);
    expect(result.rows).toBe(10);
    expect(result.droppedRows).toBe(2);
    // Every request still counts in the totals
    expect(result.totals.requests).toBe(13);
    expect(result.totals.transferBytes).toBe(120);
    expect(ledger.result(10).ledger.droppedRows).toBe(0);
  });

  it('counts CORS preflights in the totals', () => {
    const ledger = new NetworkLedger();
    load(ledger, 'doc', 'https://example.com/', 'Document');
    load(ledger, '1', 'https://api.example.net/data', 'Preflight', { status: 204 });
    load(ledger, '2', 'https://api.example.net/data', 'Fetch');
    expect(ledger.result(1).ledger.totals.requests).toBe(3);
    expect(ledger.result(1).ledger.byType.preflight.requests).toBe(1);
  });

  it('does not count the browser asking for a missing /favicon.ico as a failure', () => {
    const ledger = new NetworkLedger();
    load(ledger, 'doc', 'https://example.com/', 'Document');
    load(ledger, '1', 'https://example.com/favicon.ico', 'Other', { status: 404, encoded: 300 });
    // Redirected there from an icon the page named: also never reported
    ledger.requestWillBeSent({ requestId: '2', type: 'Other', request: { url: 'https://example.com/icon' } });
    ledger.requestWillBeSent({ requestId: '2', type: 'Other', request: { url: 'https://cdn.example.com/favicon.ico' }, redirectResponse: { encodedDataLength: 120 } });
    ledger.loadingFailed({ requestId: '2' });
    load(ledger, '3', 'https://example.com/missing.png', 'Image', { status: 404, encoded: 200 });

    const { ledger: result } = ledger.result(1);
    expect(result.failedRequests).toBe(1);
    // Its bytes were still downloaded
    expect(result.totals.requests).toBe(4);
    expect(result.byType.other).toEqual({ requests: 2, transferBytes: 420, decodedBytes: 0 });
  });

  it('does not count a failed CORS preflight as a failure of its own', () => {
    const ledger = new NetworkLedger();
    load(ledger, '1', 'https://api.example.net/data', 'Preflight', { fail: true });
    load(ledger, '2', 'https://api.example.net/data', 'Fetch', { fail: true });
    expect(ledger.result(1).ledger.failedRequests).toBe(1);
  });

  it('leaves out of the failed requests one the network policy did not let the browser make', () => {
    const ledger = new NetworkLedger();
    load(ledger, '1', 'https://e.com/', 'Document', { encoded: 100 });
    load(ledger, '2', 'http://10.0.0.5/admin.js', 'Script', { fail: true });
    load(ledger, '3', 'https://e.com/gone.js', 'Script', { fail: true });
    const refused = (url: string) => url.startsWith('http://10.0.0.5/');
    expect(ledger.result(0).ledger.failedRequests).toBe(2);
    expect(ledger.result(0, 0, refused).ledger).toMatchObject({ failedRequests: 1, totals: { requests: 3 } });
  });

  it('keeps the larger counts when one URL is requested twice (a preload, then its use)', () => {
    const ledger = new NetworkLedger();
    load(ledger, '1', 'https://example.com/app.js', 'Other', { encoded: 64_000, chunks: [] });
    load(ledger, '2', 'https://example.com/app.js', 'Script', { encoded: 0, chunks: [200_000] });
    const { byUrl } = ledger.result(1);
    expect(byUrl.get('https://example.com/app.js')).toEqual({ transferBytes: 64_000, decodedBytes: 200_000, protocol: 'h2' });
  });

  it('records origins up to a cap and says when it stopped', () => {
    const ledger = new NetworkLedger();
    for (let i = 0; i < 205; i++) load(ledger, `${i}`, `https://host${i}.example/x.js`, 'Script');
    const { ledger: result } = ledger.result(205);
    expect(result.origins).toHaveLength(200);
    expect(result.originsTruncated).toBe(true);
  });

  it('ignores data: and blob: URLs', () => {
    const ledger = new NetworkLedger();
    load(ledger, '1', 'data:image/png;base64,AAAA', 'Image');
    load(ledger, '2', 'blob:https://example.com/123', 'Script');
    expect(ledger.result(0).ledger.totals.requests).toBe(0);
  });
});

describe('attachNetworkLedger', () => {
  it('asks the browser to keep no response bodies for its session', async () => {
    const sent: Array<[string, unknown]> = [];
    const session = { send: async (method: string, params?: unknown) => void sent.push([method, params]), on: () => {} };
    const page = { context: () => ({ newCDPSession: async () => session }) } as unknown as Page;
    expect(await attachNetworkLedger(page)).toBeInstanceOf(NetworkLedger);
    expect(sent).toEqual([['Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }]]);
  });

  it('gives no ledger when the browser offers no DevTools session', async () => {
    const page = { context: () => ({ newCDPSession: async () => Promise.reject(new Error('not Chromium')) }) } as unknown as Page;
    expect(await attachNetworkLedger(page)).toBeNull();
  });
});

describe('annotateAssets', () => {
  it('copies sizes and protocol onto the matching rows and leaves the rest alone', () => {
    const rows = [asset('https://example.com/a.js'), asset('https://example.com/b.js')];
    annotateAssets(rows, new Map([['https://example.com/a.js', { transferBytes: 10, decodedBytes: 30, protocol: 'h3' }]]));
    expect(rows[0]).toMatchObject({ transferBytes: 10, decodedBytes: 30, protocol: 'h3' });
    expect(rows[1]).not.toHaveProperty('transferBytes');
    expect(rows[1]).not.toHaveProperty('decodedBytes');
  });
});

const hasChromium = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

/** A script with comments and indentation, gzip-encoded on the wire */
const SCRIPT = Array.from({ length: 400 }, (_, i) => `// step ${i}\nfunction step${i}(value) {\n    return value + ${i};\n}\n`).join('');
const GZIPPED = gzipSync(SCRIPT);
const PIXEL = Buffer.from('R0lGODlhAQABAAAAACw=', 'base64');
const IMAGES = 520;

describe.skipIf(!hasChromium)('the ledger on a real render', () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'content-encoding': 'gzip' });
      return void res.end(GZIPPED);
    }
    if (req.url === '/old.css') return void res.writeHead(302, { location: '/new.css' }).end();
    if (req.url === '/new.css') return void res.writeHead(200, { 'content-type': 'text/css' }).end('p { color: red; }');
    if (req.url === '/missing.png' || req.url === '/favicon.ico') return void res.writeHead(404).end();
    if (req.url?.startsWith('/i/')) return void res.writeHead(200, { 'content-type': 'image/gif' }).end(PIXEL);
    res.writeHead(200, { 'content-type': 'text/html' });
    const images = Array.from({ length: IMAGES }, (_, i) => `<img src="/i/${i}.gif" alt="">`).join('');
    res.end(
      // No icon declared: Chrome asks for /favicon.ico, which is missing
      `<!doctype html><html lang="en"><head><title>Ledger</title><link rel="stylesheet" href="/old.css">` +
        `<script src="/app.js"></script></head><body><h1>Ledger fixture</h1><img src="/missing.png" alt="">${images}</body></html>`
    );
  });
  let url = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });

  afterAll(async () => {
    server.close();
    await closeBrowser();
  });

  it('counts every request, sizes each file, and keeps no body', async () => {
    const render = await fetchPageWithPlaywright(url);
    const ledger = render.resourceLedger!;
    const app = render.assets!.find((a) => a.url.endsWith('/app.js'))!;

    // Decoded is the script as written; transfer is the gzip body plus headers
    expect(app.decodedBytes).toBe(Buffer.byteLength(SCRIPT));
    expect(app.transferBytes).toBeGreaterThan(GZIPPED.length);
    expect(app.transferBytes).toBeLessThan(Buffer.byteLength(SCRIPT));
    expect(app.protocol).toBe('http/1.1');
    expect(ledger.document).toMatchObject({ url, protocol: 'http/1.1' });

    // The document, the script, the redirected stylesheet, the 404, every
    // image and, when the browser asked for it in time, the favicon
    expect([4 + IMAGES, 5 + IMAGES]).toContain(ledger.totals.requests);
    expect(ledger.byType.image.requests).toBe(1 + IMAGES);
    // The missing image; the missing favicon is the browser's, not the page's
    expect(ledger.failedRequests).toBe(1);
    // Rows stop at the cap; the totals do not. Rows are the collector's: the
    // stylesheet's redirect hop is a row of its own there
    expect(ledger.rows).toBe(500);
    expect(ledger.droppedRows).toBe(4 + IMAGES - 500);
    expect(ledger.origins).toEqual([url.slice(0, -1)]);

    // Minification judged from the script's text while it was in memory
    const covered = render.coverage!.js.find((r) => r.url.endsWith('/app.js'))!;
    expect(covered.minifiableBytes).toBeGreaterThan(SCRIPT.length * 0.3);
  }, 60_000);
});
