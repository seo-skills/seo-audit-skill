/** A start page whose first request got no answer: asked once more, then the run ends as before */
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchStartPage } from '../crawler/start-page.js';
import { BodyTooLargeError } from '../net/fetch.js';
import { AuditError } from '../shared/errors.js';
import { Auditor, type AuditorOptions } from './auditor.js';

let server: http.Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

const PAGE = '<!doctype html><html lang="en"><head><title>Shop</title></head><body><h1>Shop</h1><a href="/about">About</a></body></html>';

/** A site whose start page treats its nth request as `answer` says */
async function site(answer: (nth: number) => 'page' | 'silent' | 'broken' | number): Promise<{ url: string; asked: () => number }> {
  let asked = 0;
  server = http.createServer((req, res) => {
    const isPage = req.url === '/' && req.method === 'GET' && String(req.headers.accept).startsWith('text/html');
    if (req.url !== '/' && req.url !== '/about') return void res.writeHead(404).end();
    const kind = isPage ? answer(++asked) : 'page';
    if (kind === 'silent') return;
    if (kind === 'broken') return void req.socket.destroy();
    res.writeHead(kind === 'page' ? 200 : kind, { 'content-type': 'text/html' }).end(PAGE);
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, asked: () => asked };
}

const audit = (url: string, crawl: boolean, options: AuditorOptions = {}) => {
  const auditor = new Auditor({ categories: ['core'], timeout: 400, perHostDelayMs: 0, checkSitemapUrls: false, ...options });
  return crawl ? auditor.auditWithCrawl(url, 5, 1) : auditor.audit(url);
};

describe.each([
  ['a crawl', true],
  ['a single page', false],
])('%s whose start page gave no answer', (_, crawl) => {
  it.each(['silent', 'broken'] as const)('goes on when the second request is answered (%s)', async (first) => {
    const { url, asked } = await site((nth) => (nth === 1 ? first : 'page'));
    const result = await audit(url, crawl);
    expect(result.crawledPages).toBe(crawl ? 2 : 1);
    expect(asked()).toBe(2);
  });

  it('ends with the same error as before after two, not three', async () => {
    const { url, asked } = await site(() => 'silent');
    await expect(audit(url, crawl)).rejects.toMatchObject({ code: 'timeout' });
    expect(asked()).toBe(2);
  });

  it('ends at once on an error answer', async () => {
    const { url, asked } = await site(() => 404);
    await expect(audit(url, crawl)).rejects.toMatchObject({ code: 'http-error' });
    expect(asked()).toBe(1);
  });

  it('stops in the wait when it is cancelled', async () => {
    const stop = new AbortController();
    const { url, asked } = await site(() => 'silent');
    setTimeout(() => stop.abort(), 700);
    const started = Date.now();
    await expect(audit(url, crawl, { signal: stop.signal })).rejects.toMatchObject({ code: 'aborted' });
    expect(Date.now() - started).toBeLessThan(1_300);
    expect(asked()).toBe(1);
  });
});

describe('the second request of a start page', () => {
  const failed = (code: string) => new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });
  async function requests(error: Error, options?: Parameters<typeof fetchStartPage>[1]): Promise<number> {
    let count = 0;
    const fetch = async () => {
      count++;
      throw error;
    };
    await expect(fetchStartPage(fetch, options)).rejects.toBe(error);
    return count;
  }

  it.each([
    ['a refused connection', failed('ECONNREFUSED')],
    ['a name without a record', failed('ENOTFOUND')],
    ['a bad certificate', failed('CERT_HAS_EXPIRED')],
    ['a page too large to read', new BodyTooLargeError(1)],
    ['a redirect loop', new AuditError('redirect-loop', 'loop')],
    ['a private address', new AuditError('private-address', 'private')],
  ])('is not sent for %s', async (_, error) => {
    expect(await requests(error)).toBe(1);
  });

  it('is sent for a connection that took too long to come about', async () => {
    expect(await requests(failed('UND_ERR_CONNECT_TIMEOUT'))).toBe(2);
  });

  it('is not sent when the time limit ends before it', async () => {
    expect(await requests(failed('ECONNRESET'), { stopAt: Date.now() + 500 })).toBe(1);
  });

  it('is not sent to a recording, which answers the same each time', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'start-page-'));
    try {
      // Broken while recorded, so that is what the playback answers
      const { url, asked } = await site(() => 'broken');
      await expect(audit(url, true, { replay: { mode: 'record', dir } })).rejects.toThrow();
      expect(asked()).toBe(2);
      const started = Date.now();
      await expect(audit(url, true, { replay: { mode: 'playback', dir } })).rejects.toThrow();
      expect(Date.now() - started).toBeLessThan(900);
      expect(asked()).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
