/**
 * A crawl under a time limit takes its turns on whole milliseconds.
 *
 * The crawl keeps a share of its time limit for the status checks that
 * follow the pages: at most half of it. Half of an odd number of
 * milliseconds is not a whole number, and the wait for a page's turn set a
 * timer with what was left. A timer takes whole milliseconds only, so the
 * crawl ended there with "The value of "delay" is out of range. It must be
 * an integer.": about one time-limited crawl in four, depending on the
 * millisecond it started in.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Crawler } from './crawler.js';

const servers: http.Server[] = [];
afterEach(() => {
  while (servers.length) servers.pop()!.close();
});

async function serve(): Promise<string> {
  const server = http.createServer((req, res) => {
    if (req.url === '/robots.txt') return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><head><title>t</title></head><body>one page</body></html>');
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('a page turn under a time limit', () => {
  it('is taken whether the limit is an odd or an even number of milliseconds away', async () => {
    const base = await serve();
    // Four limits one millisecond apart: whatever millisecond a crawl starts
    // in, two of them are an odd number of milliseconds from its start. The
    // checks' share is the half here: 500 reserved checks would take longer.
    for (let extra = 0; extra < 4; extra++) {
      const crawler = new Crawler({ maxPages: 1, concurrency: 1, reservedChecks: 500, deadline: Date.now() + 2001 + extra });
      const pages = await crawler.crawl(`${base}/`);
      expect(pages.map((page) => page.context.statusCode)).toEqual([200]);
    }
  }, 20000);

  it('is taken when the share kept for the checks is not a whole number of milliseconds', async () => {
    const base = await serve();
    // One reserved check among seven requests in flight: a seventh of the
    // time one check is assumed to take
    const crawler = new Crawler({
      maxPages: 1,
      concurrency: 7,
      perHostConcurrency: 7,
      reservedChecks: 1,
      deadline: Date.now() + 4000,
    });
    const pages = await crawler.crawl(`${base}/`);
    expect(pages.map((page) => page.context.statusCode)).toEqual([200]);
  }, 20000);
});
