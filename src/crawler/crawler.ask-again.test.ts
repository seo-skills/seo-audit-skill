/** Pages that gave no answer in a short break of the connection are asked once more when the crawl is over */
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { UrlService } from '../net/url-service.js';
import { Crawler, type CrawledPage, type CrawlerOptions } from './crawler.js';
import type { FetchResult } from './fetcher.js';

const ORIGIN = 'https://shop.test';
const pathOf = (page: Pick<CrawledPage, 'url'>) => page.url.slice(ORIGIN.length);

/**
 * Crawl `/`, which links to /p1 ... /p`count`.
 * `answer` gives a path's nth answer: a status, 'silent' for none, or the links of a 200
 */
async function crawl(
  count: number,
  answer: (path: string, nth: number) => number | 'silent' | string[],
  options: Partial<CrawlerOptions> = {}
) {
  const home = Array.from({ length: count }, (_, i) => `/p${i + 1}`);
  const asked: string[] = [];
  const crawler = new Crawler({
    maxPages: 50,
    concurrency: 1,
    perHostDelayMs: 0,
    respectRobots: false,
    fetchPage: async (url: string) => {
      const path = url.slice(ORIGIN.length);
      asked.push(path);
      const got = path === '/' ? home : answer(path, asked.filter((other) => other === path).length);
      if (got === 'silent') throw new TypeError('fetch failed', { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) });
      const html = Array.isArray(got) ? `<p>Links</p>${got.map((link) => `<a href="${link}">${link}</a>`).join(' ')}` : '<p>No page</p>';
      return {
        html,
        $: cheerio.load(html),
        headers: { 'content-type': 'text/html', ...(got === 429 && { 'retry-after': '0' }) },
        statusCode: Array.isArray(got) ? 200 : got,
        responseTime: 1,
        finalUrl: url,
      } as FetchResult;
    },
    ...options,
  });
  const pages = await crawler.crawl(`${ORIGIN}/`);
  const times = (path: string) => asked.filter((other) => other === path).length;
  return { crawler, pages, asked, times, site: crawler.buildSiteContext(), failed: pages.filter((page) => page.error).map(pathOf) };
}

/** p1, p2 and p3 give no answer in a row; the rest of the site does */
const shortBreak = (path: string, nth: number): 'silent' | string[] =>
  path === '/p1' && nth <= 2 ? 'silent' : (path === '/p2' || path === '/p3') && nth === 1 ? 'silent' : [];

describe('pages that gave no answer in a row', () => {
  it('are read after the crawl, in their old places, and what they link to is crawled', async () => {
    const ready: Array<[string, number]> = [];
    const { pages, failed, times, site } = await crawl(
      5,
      (path, nth) => (path === '/p3' && nth === 2 ? ['/deep', '/p4'] : shortBreak(path, nth)),
      { onPageReady: (page, index) => (ready.push([pathOf(page), index]), false) }
    );
    // p1 had its second request within the crawl, and is not asked a third time
    expect(failed).toEqual(['/p1']);
    expect([times('/p1'), times('/p2'), times('/p3')]).toEqual([2, 2, 2]);
    expect(pages.map(pathOf)).toEqual(['/', '/p1', '/p2', '/p3', '/p4', '/p5', '/deep']);
    expect(ready).toEqual([['/', 0], ['/p4', 4], ['/p5', 5], ['/p2', 2], ['/p3', 3], ['/deep', 6]]);
    expect(site.pages!.get(`${ORIGIN}/deep`)).toBeDefined();
    expect(site.formStatus!.get(`${ORIGIN}/p3`)).toMatchObject({ status: 200 });
    expect(site.formStatus!.get(`${ORIGIN}/p3`)!.failure).toBeUndefined();
  });

  it('tell the run’s request service their new answer', async () => {
    const urlService = new UrlService({ siteUrl: `${ORIGIN}/` });
    await crawl(5, shortBreak, { urlService });
    expect((await urlService.known(`${ORIGIN}/p2`)).first).toMatchObject({ status: 200, verdict: 'ok' });
    expect((await urlService.known(`${ORIGIN}/p1`)).first).toMatchObject({ failure: 'network' });
  });

  it('are left alone when their host never answers again', async () => {
    const { asked, failed } = await crawl(5, () => 'silent');
    expect(failed).toHaveLength(5);
    expect(asked).toHaveLength(7); // the start page, the first page twice, the others once
  });

  it('are asked once, whatever comes: a second silence stands, and a 404 or a 429 takes its place', async () => {
    const again: Record<string, number | 'silent' | string[]> = { '/p2': 'silent', '/p3': 404, '/p4': 429, '/p5': [] };
    const { pages, asked, crawler } = await crawl(6, (path, nth) => (path === '/p6' ? [] : nth === 1 || path === '/p1' ? 'silent' : again[path]!));
    expect(asked).toHaveLength(1 + 2 * 5 + 1);
    expect(pages.map((page) => [pathOf(page), page.rateLimited ? 'limited' : page.error ? 'silent' : page.context.statusCode])).toEqual([
      ['/', 200],
      ['/p1', 'silent'],
      ['/p2', 'silent'],
      ['/p3', 404],
      ['/p4', 'limited'],
      ['/p5', 200],
      ['/p6', 200],
    ]);
    expect(crawler.getReport().rateLimitedPages).toEqual([`${ORIGIN}/p4`]);
  });

  it('are not asked once the time is up', async () => {
    const deadline = Date.now() + 3_000;
    const { times, failed } = await crawl(4, (path, nth) => shortBreak(path, nth), {
      deadline,
      onPageReady: (page) => {
        // The last page of the crawl takes what is left of the limit
        if (page.url.endsWith('/p4')) while (Date.now() < deadline);
        return false;
      },
    });
    expect(failed).toEqual(['/p1', '/p2', '/p3']);
    expect(times('/p2') + times('/p3')).toBe(2);
  });

  it('take no page slot, and the links they show get none past the limit', async () => {
    const { pages, failed } = await crawl(5, (path, nth) => (path === '/p2' && nth === 2 ? ['/deep'] : shortBreak(path, nth)), { maxPages: 6 });
    expect(pages).toHaveLength(6);
    expect(failed).toEqual(['/p1']);
  });

  it('keep the pace, and stop with the run', async () => {
    const starts: number[] = [];
    await crawl(5, shortBreak, { perHostDelayMs: 60, onPageStart: () => starts.push(Date.now()) });
    expect(starts).toHaveLength(9);
    expect(starts.slice(1).every((at, i) => at - starts[i]! >= 50)).toBe(true);

    const stop = new AbortController();
    const asked: string[] = [];
    await expect(
      crawl(5, (path, nth) => {
        if (nth === 2 && path === '/p2') stop.abort();
        asked.push(path);
        return shortBreak(path, nth);
      }, { signal: stop.signal })
    ).rejects.toThrow();
    expect(asked.filter((path) => path === '/p3')).toHaveLength(1);
  });

  it('are read when only the sitemap lists them', async () => {
    const list = ['/s1', '/s2', '/s3', '/s4'].map((path) => ORIGIN + path);
    const { failed, pages } = await crawl(0, (path, nth) => (path !== '/s4' && (nth === 1 || path === '/s1') ? 'silent' : []), {
      sitemapPages: async () => list,
    });
    expect(failed).toEqual(['/s1']);
    expect(pages).toHaveLength(5);
  });
});
