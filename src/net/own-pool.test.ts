/**
 * The site's own link checks have a request pool of their own, so they do
 * not queue behind slow external hosts; and a crawl reports how long each of
 * its parts took and how many requests each started.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UrlService } from './url-service.js';
import { Auditor, type CrawlPhases } from '../audit/auditor.js';
import { phaseLine } from '../commands/audit.js';
import '../rules/loader.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Requests to `slow` hang until released; everything else answers 200 at once */
function stubFetch(slow: string) {
  const held: Array<() => void> = [];
  let ownInFlight = 0;
  const peak = { own: 0 };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (new URL(url).hostname === slow) {
        await new Promise<void>((resolve) => held.push(resolve));
        return new Response(null, { status: 200 });
      }
      ownInFlight++;
      peak.own = Math.max(peak.own, ownInFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      ownInFlight--;
      return new Response(init?.method === 'HEAD' ? null : 'ok', { status: 200 });
    })
  );
  return { release: () => held.splice(0).forEach((go) => go()), peak };
}

describe('the site has a request pool of its own', () => {
  it('answers the site while every shared slot waits on a slow external host', async () => {
    const { release, peak } = stubFetch('slow.test');
    const urls = new UrlService({ siteUrl: 'https://site.test/', concurrency: 2, perHostConcurrency: 2, ownConcurrency: 3 });
    const external = [urls.status('https://slow.test/a'), urls.status('https://slow.test/b')];
    const own = await Promise.all(Array.from({ length: 9 }, (_, i) => urls.status(`https://site.test/p${i}`)));
    expect(own.every((info) => info.status === 200)).toBe(true);
    // The www. form is the same site, in the same pool
    expect((await urls.status('https://www.site.test/x')).status).toBe(200);
    expect(peak.own).toBe(3);
    release();
    expect((await Promise.all(external)).map((info) => info.status)).toEqual([200, 200]);
  });

  it('keeps external hosts to their shared limits', async () => {
    const { release } = stubFetch('slow.test');
    const urls = new UrlService({ siteUrl: 'https://site.test/', concurrency: 1, perHostConcurrency: 1 });
    const first = urls.status('https://slow.test/a');
    let otherDone = false;
    const other = urls.status('https://other.test/b').then(() => (otherDone = true));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(otherDone).toBe(false);
    release();
    await Promise.all([first, other]);
    expect(otherDone).toBe(true);
  });
});

describe('a crawl reports its parts', () => {
  let home: string;
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'seomator-phases-'));
    process.env['SEOMATOR_HOME'] = home;
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  it('times each part and counts its requests; the link checks are made once, before scoring', async () => {
    const SITE = 'https://phases.test/';
    const page = (title: string) =>
      `<!doctype html><html lang="en"><head><title>${title} page of the phases site</title></head><body><h1>${title}</h1>` +
      `<p>${'Words on the page. '.repeat(30)}</p><a href="/">Home</a> <a href="/about">About</a> ` +
      `<a href="/files/a.pdf">A</a> <a href="/files/b.pdf">B</a> <a href="https://elsewhere.test/x">Elsewhere</a></body></html>`;
    const asked: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        asked.push(`${method}${init?.redirect === 'manual' ? ' first-hop' : ''} ${url}`);
        const body = (text: string | null, status: number, type: string) => new Response(method === 'HEAD' ? null : text, { status, headers: { 'content-type': type } });
        if (url === SITE || url === `${SITE}about`) return body(page(url === SITE ? 'Home' : 'About'), 200, 'text/html; charset=utf-8');
        if (url.endsWith('.pdf') || url.startsWith('https://elsewhere.test/')) return body('x', 200, 'application/pdf');
        return body(null, 404, 'text/plain');
      })
    );
    const result = await new Auditor({ measureCwv: false }).auditWithCrawl(SITE, 2, 2);
    const phases = (result.extras?.['crawl'] as { phases: CrawlPhases }).phases;

    expect(Object.keys(phases)).toEqual(['crawl', 'ownLinkChecks', 'externalChecks', 'imageChecks', 'fileChecks', 'scoring', 'pageRules']);
    for (const reading of Object.values(phases)) expect(reading.ms).toBeGreaterThanOrEqual(0);
    // Two pages, robots.txt and the sitemap at least
    expect(phases.crawl.requests).toBeGreaterThanOrEqual(4);
    // The two files the crawl did not fetch, one HEAD each; the crawled page is read from the crawl
    expect(phases.ownLinkChecks.requests).toBe(2);
    expect(phases.externalChecks.requests).toBe(1);
    // Each file's status was asked once; scoring walks redirects of a sample, a request of another kind
    expect(asked.filter((request) => request === `HEAD ${SITE}files/a.pdf`)).toHaveLength(1);
    expect(asked.filter((request) => request === `HEAD ${SITE}files/b.pdf`)).toHaveLength(1);
    // Every request the run made belongs to one part
    const counted = Object.values(phases).reduce((n, reading) => n + reading.requests, 0);
    expect(counted).toBe(asked.length);

    // Page rules are named only when the crawl left time to run some
    const line = phaseLine(result);
    expect(line).toMatch(/^Phases: crawl \d+\.\d s, \d+ requests(?: · page rules \d+\.\d s, during the crawl)? · own-link checks \d+\.\d s, 2 requests · external checks \d+\.\d s, 1 request · image checks \d+\.\d s, 0 requests · script and stylesheet checks \d+\.\d s, 0 requests · scoring/);
    expect(phaseLine({ ...result, extras: {} })).toBeNull();
  }, 30_000);

  it('counts the start URL redirect trace of a local site in the crawl', async () => {
    // No redirects: a request that follows one is one request, two exchanges
    let answered = 0;
    const server = http.createServer((req, res) => {
      answered++;
      if (req.url !== '/' && req.url !== '/about') return void res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head><title>Local ${req.url}</title></head><body><h1>Local</h1><a href="/about">About</a> <a href="/">Home</a></body></html>`);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      const result = await new Auditor({ measureCwv: false, externalLinks: { enabled: false } }).auditWithCrawl(site, 2, 2);
      const phases = (result.extras?.['crawl'] as { phases: CrawlPhases }).phases;
      // The trace asked `/` once before the crawl began; every request the site answered is counted
      expect(phases.crawl.requests).toBeGreaterThanOrEqual(4);
      expect(Object.values(phases).reduce((n, reading) => n + reading.requests, 0)).toBe(answered);
    } finally {
      server.close();
    }
  }, 30_000);
});
