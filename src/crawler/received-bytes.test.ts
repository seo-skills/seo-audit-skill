/**
 * What a page weighs is what the server sent, which only the request can say:
 * `fetch` hands the body on unpacked, and a streamed answer states no length.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { brotliCompressSync, constants } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { runWithNetPolicy, type NetPolicy } from '../net/policy.js';
import { pageWeightRule } from '../rules/perf/page-weight.js';
import { createAuditContext, fetchPage } from './fetcher.js';

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

const html = `<html><body>${Array.from({ length: 9000 }, (_, i) => `<p>${(i * 7919).toString(36)} row ${i}</p>`).join('')}</body></html>`;
// Compressed as a server that streams does: worse than the estimate made here
const sent = brotliCompressSync(html, { params: { [constants.BROTLI_PARAM_QUALITY]: 0 } });

async function serve(encoding: string | undefined): Promise<string> {
  server = createServer((request, response) => {
    if (request.url === '/old') {
      response.writeHead(301, { location: '/' });
      return void response.end('Moved to another address');
    }
    // No Content-Length: the body goes out in chunks
    response.writeHead(200, { 'content-type': 'text/html', ...(encoding && { 'content-encoding': encoding }) });
    const body = encoding ? sent : Buffer.from(html);
    response.write(body.subarray(0, 5000));
    setTimeout(() => response.end(body.subarray(5000)), 20);
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('the size of a page as it arrived', () => {
  const policies: Array<[string, (origin: string) => NetPolicy]> = [
    ['under a guarding policy', (origin) => ({ blockPrivate: true, allowHosts: new Set([new URL(origin).host]) })],
    ['under one that blocks nothing', () => ({ blockPrivate: false, allowHosts: new Set() })],
  ];
  it.each(policies)('is read off the connection %s, past a redirect too', async (_, policyFor) => {
    const origin = await serve('br');
    for (const [path, trackRedirects] of [['/', true], ['/old', true], ['/old', false]] as const) {
      const page = await runWithNetPolicy(policyFor(origin), () => fetchPage(origin + path, 5000, { trackRedirects }));
      expect(page.html).toBe(html);
      expect(page.receivedBytes).toBe(sent.length);
      const result = await pageWeightRule.run(createAuditContext(origin + path, page));
      expect(result.details).toMatchObject({ transferBytes: sent.length, transferMeasured: true, transferMethod: 'received' });
      expect(result.message).not.toContain('estimated');
    }
  });

  it('is not used for a page sent as it is: that is the compression check\'s to say', async () => {
    const origin = await serve(undefined);
    const page = await runWithNetPolicy({ blockPrivate: true, allowHosts: new Set([new URL(origin).host]) }, () => fetchPage(origin, 5000));
    expect(page.receivedBytes).toBe(Buffer.byteLength(html));
    expect((await pageWeightRule.run(createAuditContext(origin, page))).details).toMatchObject({ transferMethod: 'gzip', transferMeasured: false });
  });
});
