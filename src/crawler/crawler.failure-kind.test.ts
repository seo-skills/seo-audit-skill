import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { Crawler } from './crawler.js';
import type { FetchResult } from './fetcher.js';
import { AuditError } from '../shared/errors.js';
import { BodyTooLargeError } from '../net/fetch.js';

describe('a linked page that gives no answer', () => {
  it('is recorded with the reason: a dead name is not a slow server', async () => {
    const html = '<a href="/dead">a</a> <a href="/shut">b</a> <a href="/slow">c</a>';
    const failed = (code: string) => new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });
    const errors: Record<string, Error> = {
      '/dead': failed('ENOTFOUND'),
      '/shut': failed('ECONNREFUSED'),
      '/slow': new AuditError('timeout', 'did not respond', { cause: new Error('aborted') }),
    };
    const crawler = new Crawler({
      maxPages: 10,
      perHostDelayMs: 0,
      respectRobots: false,
      fetchPage: async (url: string) => {
        const error = errors[new URL(url).pathname];
        if (error) throw error;
        return { html, $: cheerio.load(html), headers: { 'content-type': 'text/html' }, statusCode: 200, responseTime: 1, finalUrl: url } as FetchResult;
      },
    });
    await crawler.crawl('https://shop.test/');
    const { formStatus } = crawler.buildSiteContext();
    expect(Object.keys(errors).map((path) => formStatus!.get(`https://shop.test${path}`)?.failure)).toEqual(['dns', 'refused', 'timeout']);
  });

  /** A crawl of `count` linked pages, where `fail` says whether a page's nth request ends in no answer */
  async function crawlWith(count: number, fail: (path: string, nth: number) => string | null) {
    const html = Array.from({ length: count }, (_, i) => `<a href="/p${i}">${i}</a>`).join(' ');
    const asked = new Map<string, number>();
    const crawler = new Crawler({
      maxPages: 50,
      concurrency: 1,
      perHostDelayMs: 0,
      respectRobots: false,
      fetchPage: async (url: string) => {
        const { pathname } = new URL(url);
        const nth = (asked.get(pathname) ?? 0) + 1;
        asked.set(pathname, nth);
        const code = fail(pathname, nth);
        if (code) throw new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });
        return { html, $: cheerio.load(html), headers: { 'content-type': 'text/html' }, statusCode: 200, responseTime: 1, finalUrl: url } as FetchResult;
      },
    });
    const pages = await crawler.crawl('https://shop.test/');
    return { asked, failed: pages.filter((page) => page.error).map((page) => new URL(page.url).pathname) };
  }

  it('is asked for once more, unless its name has no DNS record', async () => {
    const { asked, failed } = await crawlWith(3, (path, nth) =>
      path === '/p0' && nth === 1 ? 'UND_ERR_CONNECT_TIMEOUT' : path === '/p1' ? 'ENOTFOUND' : null
    );
    expect(failed).toEqual(['/p1']);
    expect([asked.get('/p0'), asked.get('/p1'), asked.get('/p2')]).toEqual([2, 1, 1]);
  });

  it('is not asked for again on a host that has stopped answering', async () => {
    const { asked, failed } = await crawlWith(4, (path) => (path === '/' ? null : 'ECONNRESET'));
    expect(failed).toHaveLength(4);
    expect([...asked.values()].reduce((a, b) => a + b)).toBe(6); // the start page, the first twice, the others once
  });

  it('does not give its host up when the answers were only too large to read', async () => {
    const html = Array.from({ length: 12 }, (_, i) => `<a href="/big${i}">${i}</a>`).join(' ') + '<a href="/last">last</a>';
    const crawler = new Crawler({
      maxPages: 50,
      concurrency: 1,
      perHostDelayMs: 0,
      respectRobots: false,
      fetchPage: async (url: string) => {
        if (url.includes('/big')) throw new BodyTooLargeError(10 * 1024 * 1024);
        return { html, $: cheerio.load(html), headers: { 'content-type': 'text/html' }, statusCode: 200, responseTime: 1, finalUrl: url } as FetchResult;
      },
    });
    const pages = await crawler.crawl('https://shop.test/');
    expect(pages.filter((page) => page.error)).toHaveLength(12);
    expect(pages.find((page) => page.url === 'https://shop.test/last')?.error).toBeUndefined();
    expect(pages).toHaveLength(14);
  });
});
