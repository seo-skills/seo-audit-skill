/**
 * When a crawl slows a whole host down: for a host that limits it, not for
 * one page of it that is down. Driven through the injected fetcher, with
 * delays of milliseconds; the waits the crawl set are read, not timed.
 */
import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import { Crawler } from './crawler.js';
import { HOST_FAILURE_LIMIT, MAX_RATE_LIMIT_RETRIES } from './crawl-limits.js';
import type { FetchResult } from './fetcher.js';
import { CrawlScope } from './scope.js';

const ORIGIN = 'https://site.test';
/** The first wait and the first raise; 5 s in a real run */
const BASE_MS = 40;

type Answer = number | { status: number; retryAfter: string };

function answer(url: string, reply: Answer, body = ''): FetchResult {
  const { status, retryAfter } = typeof reply === 'number' ? { status: reply, retryAfter: undefined } : reply;
  const html = `<!doctype html><html><head><title>${url}</title></head><body>${body}</body></html>`;
  return {
    html,
    $: cheerio.load(html),
    headers: { 'content-type': 'text/html', ...(retryAfter !== undefined && { 'retry-after': retryAfter }) },
    statusCode: status,
    responseTime: 1,
    finalUrl: url,
  };
}

/**
 * Crawl a start page linking to `paths`, in that order, one at a time.
 * `replies` holds what a path answers, request by request, the last one
 * for good; the rest answer 200. `extra` has the delay the host had been
 * given as each request started.
 */
async function crawl(paths: string[], replies: Record<string, Answer[]>, options: { concurrency?: number } = {}) {
  const requests: Array<{ path: string; extra: number }> = [];
  const waits: number[] = [];
  const crawler: Crawler = new Crawler({
    maxPages: paths.length + 1,
    concurrency: options.concurrency ?? 1,
    respectRobots: false,
    backoffBaseMs: BASE_MS,
    onWaiting: ({ waitMs }) => waits.push(waitMs),
    fetchPage: async (url) => {
      const { pathname, host } = new URL(url);
      requests.push({ path: pathname, extra: delayOf(crawler, host) });
      if (pathname === '/') return answer(url, 200, paths.map((path) => `<a href="${path}">x</a>`).join(''));
      const left = replies[pathname] ?? [200];
      return answer(url, left.length > 1 ? left.shift()! : left[0]!);
    },
  });
  const pages = await crawler.crawl(`${ORIGIN}/`);
  return { requests, waits, pages, report: crawler.getReport(), extra: delayOf(crawler, new URL(ORIGIN).host) };
}

/** A request that is no page waits out what the rate limits added, and nothing else, on a host without a Crawl-delay */
const delayOf = (crawler: Crawler, host: string): number => crawler.pace.gapMs(`https://${host}/x`);

const many = (n: number, prefix = 'p') => Array.from({ length: n }, (_, i) => `/${prefix}${i}`);

describe('a page that is down is not a host that limits', () => {
  it('one URL that always answers 503 leaves the pages after it at the base pace', async () => {
    const { requests, waits, pages, extra } = await crawl(['/down', ...many(8)], { '/down': [503] });
    // Its own retries, waits and give-up are as ever
    expect(requests.filter(({ path }) => path === '/down')).toHaveLength(MAX_RATE_LIMIT_RETRIES + 1);
    expect(waits).toHaveLength(MAX_RATE_LIMIT_RETRIES);
    waits.forEach((wait, at) => expect(wait).toBeGreaterThanOrEqual(BASE_MS * 2 ** at * 0.8 - 1));
    expect(pages.find((page) => page.url.endsWith('/down'))?.rateLimited).toBe(true);
    // No request waited longer for it
    expect(requests.map(({ extra }) => extra)).toEqual(requests.map(() => 0));
    expect(extra).toBe(0);
  });

  it('the same with the Retry-After it sends, which is still waited out', async () => {
    const { waits, extra } = await crawl(['/down', ...many(3)], { '/down': [{ status: 503, retryAfter: '0.03' }] });
    expect(waits).toEqual([30, 30, 30]);
    expect(extra).toBe(0);
  });

  it('several broken pages apart from each other do not add up', async () => {
    const paths = ['/down1', '/ok1', '/down2', '/ok2', '/down3', '/ok3'];
    const { extra } = await crawl(paths, { '/down1': [503], '/down2': [503], '/down3': [503] });
    expect(extra).toBe(0);
  });
});

describe('a host that limits is slowed down', () => {
  it('when different URLs answer 503 one after another', async () => {
    const { requests } = await crawl(['/a', '/b', '/c', '/d', '/ok'], { '/a': [503], '/b': [503], '/c': [503], '/d': [503] });
    const first = (path: string) => requests.find((request) => request.path === path)!.extra;
    // The second URL raises it, the fourth doubles it
    expect(first('/b')).toBe(0);
    expect(first('/c')).toBe(BASE_MS);
    expect(first('/ok')).toBe(BASE_MS * 2);
  });

  it('when one URL answers 429 again and again', async () => {
    const { requests } = await crawl(['/limited', '/ok'], { '/limited': [429] });
    expect(requests.filter(({ path }) => path === '/limited').map(({ extra }) => extra)).toEqual([0, 0, BASE_MS, BASE_MS]);
    expect(requests.at(-1)).toEqual({ path: '/ok', extra: BASE_MS });
  });

  it('when a URL that answered 503 answers 429 next', async () => {
    const { extra } = await crawl(['/both', '/ok'], { '/both': [503, 429, 200] });
    expect(extra).toBe(BASE_MS);
  });

  it('and given up after 10 pages in a row that failed, as before', async () => {
    const paths = many(HOST_FAILURE_LIMIT + 5, 'down');
    const { requests, report } = await crawl(paths, Object.fromEntries(paths.map((path) => [path, [500]])));
    expect(report.abandonedHosts).toEqual(['site.test']);
    expect(requests).toHaveLength(1 + HOST_FAILURE_LIMIT);
    expect(report.notFetched).toHaveLength(5);
  });
});

describe('a raised delay', () => {
  const pagesOf = (requests: Array<{ path: string; extra: number }>, prefix: string) =>
    requests.filter(({ path }) => path.startsWith(prefix)).map(({ extra }) => extra);
  const times = (n: number, value: number) => Array.from({ length: n }, () => value);

  it('comes down step by step as the host answers, to the configured delay and no lower', async () => {
    const { requests, extra } = await crawl(['/limited', ...many(45)], { '/limited': [429, 429, 200] });
    // `/limited` itself is the first of the ten answers
    expect(pagesOf(requests, '/p')).toEqual([
      ...times(9, BASE_MS), ...times(10, BASE_MS / 2), ...times(10, BASE_MS / 4), ...times(10, BASE_MS / 8), ...times(6, 0),
    ]);
    expect(extra).toBe(0);
  });

  it('stays while the answers are too few', async () => {
    const { extra } = await crawl(['/limited', ...many(8)], { '/limited': [429, 429, 200] });
    expect(extra).toBe(BASE_MS);
  });

  it('is raised at once by a 429 on the way down, and then stays twice as long', async () => {
    const { requests } = await crawl(
      ['/limited', ...many(12, 'a'), '/again', ...many(25, 'b')],
      { '/limited': [429, 429, 200], '/again': [429, 200] }
    );
    expect(pagesOf(requests, '/a')).toEqual([...times(9, BASE_MS), ...times(3, BASE_MS / 2), BASE_MS / 2, BASE_MS]);
    expect(pagesOf(requests, '/b')).toEqual([...times(19, BASE_MS), ...times(6, BASE_MS / 2)]);
  });

  it('is not brought down by one page that answers 503 on the way, nor raised by it', async () => {
    const { requests } = await crawl(['/limited', ...many(5, 'a'), '/down', ...many(6, 'b')], { '/limited': [429, 429, 200], '/down': [503] });
    expect(pagesOf(requests, '/a')).toEqual(times(5, BASE_MS));
    expect(pagesOf(requests, '/down')).toEqual(times(MAX_RATE_LIMIT_RETRIES + 1, BASE_MS));
    expect(pagesOf(requests, '/b')).toEqual([...times(4, BASE_MS), ...times(2, BASE_MS / 2)]);
  });

  it('is not brought down by the answers of another host', async () => {
    const replies: Record<string, number[]> = { 'https://b.site.test/limited': [429, 429, 200] };
    const crawler = new Crawler({
      maxPages: 40,
      concurrency: 1,
      respectRobots: false,
      backoffBaseMs: BASE_MS,
      scope: new CrawlScope({ includeSubdomains: true }),
      fetchPage: async (url) => {
        const links = url === `${ORIGIN}/` ? ['https://b.site.test/limited', ...many(30).map((path) => ORIGIN + path)] : [];
        const left = replies[url] ?? [200];
        return answer(url, left.length > 1 ? left.shift()! : left[0]!, links.map((to) => `<a href="${to}">x</a>`).join(''));
      },
    });
    const pages = await crawler.crawl(`${ORIGIN}/`);
    expect(pages).toHaveLength(32);
    expect(delayOf(crawler, 'b.site.test')).toBe(BASE_MS);
    expect(delayOf(crawler, 'site.test')).toBe(0);
  });

  it('leaves the configured delay as it is', async () => {
    const starts: number[] = [];
    const crawler = new Crawler({
      maxPages: 60,
      concurrency: 2,
      respectRobots: false,
      backoffBaseMs: BASE_MS,
      perHostDelayMs: 15,
      fetchPage: async (url) => {
        starts.push(performance.now());
        const status = url.endsWith('/limited') && starts.length <= 3 ? 429 : 200;
        return answer(url, status, url === `${ORIGIN}/` ? ['/limited', ...many(50)].map((path) => `<a href="${path}">x</a>`).join('') : '');
      },
    });
    await crawler.crawl(`${ORIGIN}/`);
    expect(delayOf(crawler, 'site.test')).toBe(0);
    // Every gap at the end is the configured one; a timer may fire a moment early or late
    const last = starts.slice(-8);
    expect((last.at(-1)! - last[0]!) / 7).toBeGreaterThanOrEqual(13);
  });
});
