/** A 403 is about missing pages only where the site answers this audit's other requests */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { UrlService } from '../net/url-service.js';
import { createTestContext } from '../testing/test-context.js';
import { llmsTxtRule } from './geo/llms-txt.js';
import { fourOhFourPageRule } from './technical/404-page.js';

let server: http.Server | undefined;
afterEach(async () => {
  await new Promise((done) => (server ? server.close(done) : done(undefined)));
  server = undefined;
});

/** Judge two pages of a site: `start` answers /start, `other` every address the site does not have */
async function judge(start: number, other: number, html = '<p>x</p>') {
  const asked: string[] = [];
  server = http.createServer((req, res) => {
    asked.push(req.url!);
    res.writeHead(req.url === '/start' ? start : other, { 'content-type': 'text/html', connection: 'close' }).end('<p>Text</p>');
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const urls = new UrlService({ siteUrl: `${base}/start` });
  const pages = ['/start', '/about'].map((path) => createTestContext(html, { url: base + path, urls }));
  const results = await Promise.all(pages.flatMap((page) => [fourOhFourPageRule.run(page), llmsTxtRule.run(page)]));
  return { results, statuses: results.map(({ status }) => status), askedForStart: asked.filter((path) => path === '/start').length };
}

describe('a site that answers 403 for an address it does not have', () => {
  it.each([401, 403])('is not judged when its start page is refused as well (%i), asked once for all pages', async (status) => {
    const { results, statuses, askedForStart } = await judge(status, status);
    expect(statuses).toEqual(Array(4).fill('not-measured'));
    expect(results.map(({ reason }) => reason)).toEqual(Array(4).fill('could-not-verify'));
    expect(results[0]!.message).toContain(`HTTP ${status}, and the start page is refused now too`);
    expect(askedForStart).toBe(1);
  });

  it('still warns when the start page opens', async () => {
    const { results, statuses, askedForStart } = await judge(200, 403);
    expect(statuses).toEqual(Array(4).fill('warn'));
    expect(results[0]!.message).toBe('Non-existent page returned 403 instead of 404');
    expect(results[1]!.message).toContain('(HTTP 403)');
    expect(askedForStart).toBe(1);
  });

  it('says so of a file the page names, too', async () => {
    const named = '<link rel="llms" href="/docs/llms.txt">';
    expect((await judge(403, 403, named)).statuses[1]).toBe('not-measured');
    server!.close();
    expect((await judge(200, 403, named)).statuses[1]).toBe('warn');
  });

  it('is not asked for its start page after any other status', async () => {
    const { statuses, askedForStart } = await judge(200, 404);
    expect(statuses[1]).toBe('warn');
    expect(askedForStart).toBe(0);
  });
});
