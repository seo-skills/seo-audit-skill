/**
 * What a real browser's render records of a page's requests: the page's own
 * and none of the audit's, a request its frame gave up told from one that
 * failed, and what a page that never finished loading was waiting for.
 * Pages are served on the loopback address, with a second port as the other
 * origin. Skipped when no Chromium build can be launched.
 */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
import { gzipSync, zstdCompressSync } from 'node:zlib';
import * as cheerio from 'cheerio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeBrowser, fetchPageWithPlaywright, initBrowser, type PlaywrightFetchResult } from '../crawler/playwright-fetcher.js';
import { failedRequestsRule } from '../rules/js/failed-requests.js';
import { consoleErrorsRule } from '../rules/js/console-errors.js';
import { assetCompressionRule } from '../rules/perf/asset-compression.js';
import { createTestContext } from '../testing/test-context.js';
import { renderProblem } from './time-limit.js';
import { readImageSizing } from './image-sizing.js';
import type { AxeResult } from './axe.js';

const available = await initBrowser().then(
  () => true,
  () => false
);

const doc = (body: string, head = '') =>
  `<!doctype html><html lang="en"><head><title>Requests</title>${head}</head><body><h1>Requests</h1>${body}</body></html>`;
const script = (name: string) => `window.${name} = 1;${'/* the same words again */'.repeat(200)}`;
const DICTIONARY = script('base');

const asked: string[] = [];
let other = '';

const PAGES: Record<string, () => string> = {
  // Light text on white, coloured by a stylesheet of another origin that allows no CORS
  '/other-css': () => doc('<p class="faint">Too light to read.</p>', `<link rel="stylesheet" href="${other}/faint.css">`),
  // A component mounts its frame twice: the first copy is taken out while it loads
  '/remounted': () =>
    doc(`<div id="slot"></div><script>
      const mount = () => { slot.innerHTML = ''; const f = document.createElement('iframe'); f.src = '/frame?ms=300'; slot.append(f); };
      mount(); setTimeout(mount, 100);
    </script>`),
  // The frame goes on to another page before its first one has arrived
  '/moved-on': () =>
    doc('<iframe id="f" src="/frame?ms=3000&first"></iframe><script>setTimeout(() => { f.src = "/frame?second"; }, 100)</script>'),
  // The page stops its own loading, and a script it needed never comes
  '/given-up': () =>
    doc('<script>addEventListener("load", () => { const s = document.createElement("script"); s.src = "/never.js"; document.body.append(s); setTimeout(() => stop(), 100); })</script>'),
  // One file in a closed dialog and on the page, one twice in the dialog and far below as a lazy image, and a cropped one
  '/images': () =>
    doc(`<div style="display:none"><img src="/shown.svg" alt=""><img src="/hidden.svg" alt=""><img src="/hidden.svg" alt=""><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='30' height='30'/%3E" alt=""></div>
      <img src="/shown.svg" width="40" height="40" alt=""><img src="/crop.svg" style="width:80px;height:20px;object-fit:cover" alt="">
      <div style="height:9000px"></div><img src="/hidden.svg" loading="lazy" width="30" height="30" alt="">`),
  // A frame of another site asks for a file that is not there, one without an address of its own asks for one too
  '/embeds': () => doc(`<iframe src="${other.replace('127.0.0.1', 'localhost')}/embedded"></iframe><iframe srcdoc="<script src='/own-gone.js'></script>"></iframe>`),
  '/embedded': () => doc('<script src="/frame-gone.js"></script><iframe src="/no-such-frame"></iframe>'),
  '/waits': () => doc('<script src="/never.js" async></script><script>fetch("/never.json")</script>'),
  '/dictionary': () =>
    doc('<script>setTimeout(() => { const s = document.createElement("script"); s.src = "/js/next.js"; document.body.append(s); }, 500); fetch("/frame?ms=1000")</script>', '<script src="/js/base.js"></script>'),
};

const handler: http.RequestListener = (request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  asked.push(`${request.headers.host === new URL(other).host ? 'other ' : ''}${url.pathname}`);
  const send = (type: string, body: string | Buffer, headers: Record<string, string> = {}) =>
    setTimeout(() => response.writeHead(200, { 'content-type': type, ...headers }).end(body), Number(url.searchParams.get('ms') ?? 0));
  const page = PAGES[url.pathname];
  if (page) return void send('text/html', page());
  if (url.pathname === '/frame') return void send('text/html', doc('A frame'));
  if (url.pathname === '/faint.css') return void send('text/css', '.faint { color: #ccc; }');
  if (url.pathname === '/favicon.ico') return void response.writeHead(204).end();
  if (url.pathname.endsWith('.svg')) return void send('image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>');
  if (url.pathname.startsWith('/never')) return;
  if (url.pathname.startsWith('/js/')) {
    const source = script(url.pathname.slice(4, -3));
    if (request.headers['available-dictionary']) {
      // RFC 9842: a header naming the dictionary, then a Zstandard frame
      const body = Buffer.concat([Buffer.from([0x5e, 0x2a, 0x4d, 0x18, 0x20, 0, 0, 0]), createHash('sha256').update(DICTIONARY).digest(), zstdCompressSync(source)]);
      return void send('text/javascript', body, { 'content-encoding': 'dcz' });
    }
    return void send('text/javascript', gzipSync(source), { 'content-encoding': 'gzip', 'cache-control': 'max-age=3600', 'use-as-dictionary': 'match="/js/*"' });
  }
  response.writeHead(404).end();
};

const servers = [http.createServer(handler), http.createServer(handler)];
let origin = '';

beforeAll(async () => {
  const listen = (server: http.Server) =>
    new Promise<string>((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
  [origin, other] = await Promise.all(servers.map(listen));
});

afterAll(async () => {
  await closeBrowser();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

const render = (path: string, timeout = 15_000) => fetchPageWithPlaywright(`${origin}${path}`, timeout, {});
const contextOf = (result: PlaywrightFetchResult) =>
  createTestContext(result.html, {
    renderedHtml: result.html,
    rendered$: cheerio.load(result.html),
    renderDiagnostics: result.diagnostics,
    assets: result.assets,
    resourceLedger: result.resourceLedger,
  });

describe.skipIf(!available)("a render's requests", () => {
  it('are the page\'s own: axe asks for no stylesheet of another origin, and finds the same problems', async () => {
    asked.length = 0;
    const result = await render('/other-css');
    expect(asked.filter((path) => path === 'other /faint.css')).toHaveLength(1);
    expect(result.diagnostics).toEqual({ pageErrors: [], consoleMessages: [], failedRequests: [] });
    expect((await consoleErrorsRule.run(contextOf(result))).status).toBe('pass');
    // Read from the computed style, which that stylesheet set
    expect((result.probes!['axe'] as AxeResult).violations.map((v) => v.id)).toContain('color-contrast');
  }, 60_000);

  it('tell what an embedded frame asked for from what the page did', async () => {
    const result = await render('/embeds');
    const failed = result.diagnostics!.failedRequests.map(({ url, frameOrigin }) => [new URL(url).pathname, frameOrigin]);
    expect(failed).toHaveLength(2);
    expect(failed).toEqual(expect.arrayContaining([['/frame-gone.js', other.replace('127.0.0.1', 'localhost')], ['/own-gone.js', undefined]]));
  }, 60_000);

  it.each([
    ['/remounted', 'loaded-later'],
    ['/moved-on', 'replaced'],
  ])('%s: a frame called off and loaded again is not a failure', async (path, how) => {
    const context = contextOf(await render(path));
    expect(context.renderDiagnostics!.failedRequests).toMatchObject([{ resourceType: 'document', failure: 'net::ERR_ABORTED', cancelled: how }]);
    expect(await failedRequestsRule.run(context)).toMatchObject({ status: 'pass', details: { cancelledCount: 1 } });
  }, 60_000);

  it('a script called off that never came is a failure', async () => {
    const context = contextOf(await render('/given-up'));
    expect(context.renderDiagnostics!.failedRequests).toEqual([{ url: `${origin}/never.js`, resourceType: 'script', method: 'GET', failure: 'net::ERR_ABORTED' }]);
    expect((await failedRequestsRule.run(context)).status).toBe('fail');
  }, 60_000);

  it('name what a page that did not finish loading was waiting for', async () => {
    const error = await render('/waits', 2000).catch((caught: unknown) => caught);
    expect(renderProblem(error, 2000)).toEqual({
      kind: 'load-timeout',
      message: `The page did not finish loading in the browser within 2 s; still waiting for script ${origin}/never.js`,
    });
  }, 60_000);

  it('an image file hidden in one place and shown in another is shown, each hidden one counts once, and one written in the page is no download', async () => {
    const sizing = readImageSizing((await render('/images')).probes!['imageSizing'])!;
    expect(sizing).toMatchObject({ loadedNotShown: 1, loadedNotShownSample: [`${origin}/hidden.svg`] });
    expect(sizing.images.map(({ src, fit }) => [src, fit])).toEqual([[`${origin}/shown.svg`, undefined], [`${origin}/crop.svg`, 'cover'], [`${origin}/hidden.svg`, undefined]]);
  }, 60_000);

  it('a script compressed against a dictionary counts as compressed', async () => {
    const context = contextOf(await render('/dictionary'));
    expect(context.assets!.find((asset) => asset.url.endsWith('/next.js'))?.headers['content-encoding']).toBe('dcz');
    expect((await assetCompressionRule.run(context)).status).toBe('pass');
  }, 60_000);
});
