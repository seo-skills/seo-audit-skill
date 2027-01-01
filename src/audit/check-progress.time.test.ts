/** The time the link and image checks still take, when the site asks for a gap between requests */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { UrlService } from '../net/url-service.js';
import type { RequestPace } from '../types.js';
import { Auditor, type AuditorOptions, type LinkCheckProgress } from './auditor.js';
import { aboutTime } from './check-words.js';

const URLS = (host: string, count: number) => Array.from({ length: count }, (_, i) => `https://${host}/${i}`);

function paced(gaps: Record<string, number>, endsAt?: number): UrlService {
  const urls = new UrlService({ siteUrl: 'https://www.shop.test/' });
  urls.pace = { gapMs: (url) => gaps[new URL(url).host] ?? 0, endsAt: () => endsAt } as RequestPace;
  return urls;
}

describe('the time of the requests left', () => {
  it('is one gap for each, and follows the gap', () => {
    const gaps = { 'www.shop.test': 1_000 };
    const urls = paced(gaps);
    expect(urls.pacedTime(URLS('www.shop.test', 100))).toEqual({ ms: 100_000, limited: false });
    gaps['www.shop.test'] = 5_000;
    expect(urls.pacedTime(URLS('www.shop.test', 100))).toEqual({ ms: 500_000, limited: false });
  });

  it('is absent when no host asks for a gap, or nothing is left', () => {
    expect(paced({}).pacedTime(URLS('www.shop.test', 100))).toBeUndefined();
    expect(paced({ 'www.shop.test': 1_000 }).pacedTime([])).toBeUndefined();
    expect(new UrlService().pacedTime(URLS('www.shop.test', 100))).toBeUndefined();
  });

  it('adds the site’s two names, which wait in one queue, and not hosts that run beside each other', () => {
    const urls = paced({ 'www.shop.test': 1_000, 'shop.test': 1_000, 'help.shop.test': 2_000 });
    expect(urls.pacedTime([...URLS('www.shop.test', 60), ...URLS('shop.test', 40), ...URLS('help.shop.test', 10), ...URLS('cdn.test', 900)])?.ms).toBe(100_000);
  });

  it('ends at the time limit', () => {
    const time = paced({ 'www.shop.test': 1_000 }, Date.now() + 30_000).pacedTime(URLS('www.shop.test', 100))!;
    expect(time.limited).toBe(true);
    expect(time.ms).toBeLessThanOrEqual(30_000);
  });

  it.each([
    [20_000, 'less than a minute'],
    [100_000, 'about 2 min'],
    [3_580_000, 'about 1 h'],
    [9_498_000, 'about 2 h 40 min'],
  ])('is said roughly: %i ms is %s', (ms, words) => {
    expect(aboutTime(ms)).toBe(words);
  });
});

describe('a crawl that tells its progress', () => {
  let server: http.Server | undefined;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
  });

  async function crawl(robots: string, options: AuditorOptions = {}): Promise<LinkCheckProgress[]> {
    server = http.createServer((req, res) => {
      if (req.url === '/robots.txt') return void res.writeHead(200, { 'content-type': 'text/plain' }).end(robots);
      if (!/^\/(?:f\d+|i\d+\.png)?$/.test(req.url!)) return void res.writeHead(404).end();
      if (req.url === '/') {
        const items = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `<a href="/f${i}">File ${i}</a><img src="/i${i}.png" alt="">`);
        return void res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>Home</title>${items.join('')}`);
      }
      setTimeout(() => {
        res.writeHead(200, { 'content-type': req.url!.startsWith('/i') ? 'image/png' : 'application/pdf', 'content-length': 5 });
        res.end(req.method === 'HEAD' ? undefined : 'bytes');
      }, 400);
    });
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    const told: LinkCheckProgress[] = [];
    const auditor = new Auditor({ categories: ['links', 'images'], checkSitemapUrls: false, perHostDelayMs: 0, onLinkChecks: (progress) => told.push(progress), ...options });
    await auditor.auditWithCrawl(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, 1, 1);
    return told;
  }

  it('counts the links and the images under a Crawl-delay, less each time', async () => {
    const told = await crawl('User-agent: *\nCrawl-delay: 0.5\n');
    const times = told.flatMap(({ timeLeft }) => (timeLeft ? [timeLeft.ms] : []));
    expect(told[0]!.timeLeft).toBeUndefined();
    // More than the eight links alone would take, less than all sixteen requests
    expect(times[0]).toBeGreaterThan(4_000);
    expect(times[0]).toBeLessThan(8_000);
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(told.at(-1)).toMatchObject({ done: true });
    expect(told.at(-1)!.timeLeft).toBeUndefined();
  }, 30_000);

  it('says no time where nothing is spaced', async () => {
    const told = await crawl('User-agent: *\n');
    expect(told.length).toBeGreaterThan(2);
    expect(told.every(({ timeLeft }) => timeLeft === undefined)).toBe(true);
  }, 30_000);
});
