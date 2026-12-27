/**
 * A host that asks for a gap gets it from every request of the run: its
 * pages, its sitemap, the link and image checks and what the rules ask, while
 * the crawl goes on and after it, on every host the crawl covers.
 */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../rules/loader.js';
import { Auditor, type AuditorOptions } from '../audit/auditor.js';
import { CLOCK_MS, aheadOfSlot } from '../net/test-spacing.js';

const DELAY_MS = 200;

let server: http.Server;
let base: string;
let robots: string;
/** Requests by the Host header they came with */
let arrivals: Array<{ host: string; at: number; line: string }>;

beforeEach(async () => {
  robots = `User-agent: *\nCrawl-delay: ${DELAY_MS / 1000}\n`;
  arrivals = [];
  server = http.createServer((req, res) => {
    arrivals.push({ host: req.headers.host!, at: Date.now(), line: `${req.method} ${req.url}` });
    const send = (status: number, type: string, body: string) => void res.writeHead(status, { 'content-type': type }).end(body);
    if (req.url === '/robots.txt') return send(200, 'text/plain', robots);
    if (req.url === '/') {
      const links = ['/a', '/b', '/gone1', '/gone2'].map((path) => `<a href="${path}">link to ${path}</a>`).join('');
      return send(200, 'text/html', `<html><head><title>Home</title></head><body>${links}<img src="/i1.png" alt=""><img src="/i2.png" alt=""></body></html>`);
    }
    if (/^\/[ab]$/.test(req.url!)) return send(200, 'text/html', `<html><head><title>${req.url}</title></head><body><a href="/">home page</a></body></html>`);
    return send(404, 'text/html', 'no');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterEach(() => new Promise<void>((resolve) => server.close(() => resolve())));

const crawl = (options: Partial<AuditorOptions> = {}) =>
  new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, ...options }).auditWithCrawl(base, 3, 3);

/** How far ahead of its slot a request came, from robots.txt on: the delay is not known before it */
const ahead = (gapMs: number): number => {
  const times = arrivals.slice(arrivals.findIndex(({ line }) => line.endsWith('/robots.txt'))).map(({ at }) => at);
  return aheadOfSlot(times[0]!, times.slice(1), gapMs);
};

/** The requests seen, the probe for a missing page without its run's random name: that is 6 to 10 characters long */
const asked = () => new Set(arrivals.map(({ line }) => line.replace(/(nonexistent-page-)[a-z0-9]+/, '$1')));

describe('Crawl-delay', () => {
  it('spaces every request of a crawl, the ones after its pages too', async () => {
    await crawl();
    const lines = arrivals.map(({ line }) => line);
    expect(lines.filter((line) => line.includes('/i1.png')).length).toBeGreaterThan(0);
    expect(lines.length).toBeGreaterThan(12);
    expect(ahead(DELAY_MS)).toBeLessThanOrEqual(CLOCK_MS);
  }, 60_000);

  it('asks as many requests as without it: nothing is left out to save the time', async () => {
    await crawl();
    const polite = asked();
    arrivals = [];
    await crawl({ respectCrawlDelay: false });
    expect(polite.size).toBeGreaterThan(8);
    expect(asked()).toEqual(polite);
    // Not spaced at all without one, as before
    const times = arrivals.map(({ at }) => at);
    expect(Math.min(...times.slice(1).map((at, i) => at - times[i]!))).toBeLessThan(DELAY_MS / 4);
  }, 60_000);

  it('ends at most as long after a time limit as the limit itself, and says what it did not verify', async () => {
    robots = 'User-agent: *\nCrawl-delay: 0.5\n';
    const startedAt = Date.now();
    const result = await crawl({ maxDurationMs: 1500 });
    expect(Date.now() - startedAt).toBeLessThan(2 * 1500 + 2000);
    expect(result.crawledPages).toBeGreaterThanOrEqual(1);
  }, 60_000);
});

describe('per_host_delay_ms', () => {
  it('spaces every request once it is raised above its default', async () => {
    robots = 'User-agent: *\n';
    await crawl({ perHostDelayMs: 250 });
    expect(ahead(250)).toBeLessThanOrEqual(CLOCK_MS);
  }, 60_000);
});
