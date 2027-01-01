/**
 * A crawl checks the first response of sitemap URLs it did not reach, on
 * its own origin, up to the smaller of 500 and `max_pages`, shared across the
 * child sitemaps; the answers go to the sitemap rules and never become pages.
 *
 * Driven against a loopback server. The one test about the time limit holds
 * a response until the limit has passed; nothing else waits on a timer.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Auditor, createAuditor, type AuditorOptions } from '../audit/auditor.js';
import { evaluateGate } from '../scoring/gate.js';
import { coverageLine } from '../reporters/coverage-line.js';
import { crawlWarnings } from '../commands/audit.js';
import type { AuditResult, RuleResult } from '../types.js';
import type { StatusCheckProgress } from './crawl-types.js';
import { allResults } from '../testing/test-results.js';
import '../rules/loader.js';

interface Route {
  status?: number;
  location?: string;
  links?: string[];
  headers?: Record<string, string>;
}

let server: http.Server;
let base: string;
let home: string;
let routes: Record<string, Route> = {};
/** Path to XML body; `/sitemap.xml` is the one robots.txt names */
let sitemaps: Record<string, string> = {};
let robots: { status: number; body: string } = { status: 404, body: '' };
let log: string[] = [];
/** When each line of `log` arrived */
let stamps: number[] = [];
/** Answer every HEAD with 405, as some servers do */
let refuseHead = false;
/** Hold this path's response until the time given */
let holdUntil: { path: string; at: number } | null = null;

function page(path: string, links: string[]): string {
  return (
    `<!doctype html><html lang="en"><head><title>Fixture ${path}</title></head><body><h1>Page ${path}</h1>` +
    `<p>${'Words on the page. '.repeat(30)}</p>${links.map((href) => `<a href="${href}">link</a>`).join(' ')}</body></html>`
  );
}

const urlset = (paths: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
  paths.map((p) => `<url><loc>${p.startsWith('http') ? p : base + p}</loc></url>`).join('') +
  `</urlset>`;

const sitemapIndex = (paths: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
  paths.map((p) => `<sitemap><loc>${base}${p}</loc></sitemap>`).join('') +
  `</sitemapindex>`;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-sitemap-checks-'));
  server = http.createServer(async (req, res) => {
    const path = req.url ?? '/';
    log.push(`${req.method} ${path}`);
    stamps.push(Date.now());
    if (refuseHead && req.method === 'HEAD') return void res.writeHead(405).end();
    if (holdUntil && holdUntil.path === path) {
      const wait = holdUntil.at - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    }
    if (path === '/robots.txt') {
      res.writeHead(robots.status, { 'content-type': 'text/plain' });
      return void res.end(robots.body);
    }
    if (sitemaps[path] !== undefined) {
      res.writeHead(200, { 'content-type': 'application/xml' });
      return void res.end(sitemaps[path]);
    }
    const route = routes[path];
    if (!route) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Not found</h1>');
    const status = route.status ?? 200;
    if (route.location) return void res.writeHead(status, { location: route.location }).end();
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...route.headers });
    res.end(page(path, route.links ?? []));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  rmSync(home, { recursive: true, force: true });
});

beforeEach(() => {
  process.env['SEOMATOR_HOME'] = home;
  routes = { '/': { links: ['/a'] }, '/a': {} };
  sitemaps = {};
  robots = { status: 200, body: `User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n` };
  log = [];
  stamps = [];
  refuseHead = false;
  holdUntil = null;
});

afterEach(() => {
  delete process.env['SEOMATOR_HOME'];
});

function crawl(maxPages = 10, options: AuditorOptions = {}): Promise<AuditResult> {
  return new Auditor({ measureCwv: false, crawlSitemapUrls: false, externalLinks: { enabled: false }, ...options }).auditWithCrawl(`${base}/`, maxPages, 2);
}

const all = (result: AuditResult): RuleResult[] => allResults(result);
const rule = (result: AuditResult, ruleId: string) =>
  all(result).find((r) => r.ruleId === ruleId && r.details?.['pageUrl'] === `${base}/`);
const requestsFor = (path: string) => log.filter((line) => line.endsWith(` ${path}`));

describe('sitemap URLs the crawl did not reach', () => {
  it('checks them, reports a 404 there, and still calls them orphans', async () => {
    routes['/fine'] = {};
    routes['/moved'] = { status: 301, location: `${base}/a` };
    sitemaps['/sitemap.xml'] = urlset(['/', '/a', '/gone', '/moved', '/fine']);
    const result = await crawl();

    const status = rule(result, 'crawl-sitemap-non-200');
    expect(status?.status).toBe('fail');
    expect(status?.details).toMatchObject({
      checkedCount: 5,
      clientErrors: [{ url: `${base}/gone`, statusCode: 404 }],
      redirects: [{ url: `${base}/moved`, statusCode: 301 }],
      sitemapChecks: { enabled: true, eligible: 3, cap: 10, checked: 3, notChecked: 0, judgedByCheckOnly: 3 },
    });
    // Statuses, not pages: the crawl still has two pages, and what no page
    // links to stays an orphan. /moved leads to /a, which is linked
    expect(result.crawledPages).toBe(2);
    expect(rule(result, 'crawl-sitemap-orphan-urls')?.details?.['orphanUrls']).toEqual([`${base}/gone`, `${base}/fine`]);
    // One first response each: the redirect is not followed, the 200 not downloaded
    expect(requestsFor('/fine')).toEqual(['HEAD /fine']);
    expect(requestsFor('/moved')).toEqual(['HEAD /moved']);
    expect(result.run?.checkSitemapUrls).toBe(true);
    expect(result.coverage).toMatchObject({ sitemapEligible: 3, sitemapChecked: 3, sitemapCap: 10, sitemapNotChecked: 0 });
    expect(coverageLine(result)).toBe('Sitemap: checked 3 of 3 URLs the crawl did not reach');
  }, 30000);

  it('takes from each child sitemap in turn, so a long first one does not use up the cap', async () => {
    const first = Array.from({ length: 20 }, (_, i) => `/one/${i}`);
    const second = ['/two/0', '/two/1', '/two/2'];
    for (const path of [...first, ...second]) routes[path] = {};
    // Past the cap of 4: never asked, so never reported
    delete routes['/two/2'];
    sitemaps['/sitemap.xml'] = sitemapIndex(['/sm-1.xml', '/sm-2.xml']);
    sitemaps['/sm-1.xml'] = urlset(first);
    sitemaps['/sm-2.xml'] = urlset(second);
    const result = await crawl(4);

    expect(log.filter((line) => /^\w+ \/(one|two)\//.test(line)).sort()).toEqual(
      ['HEAD /one/0', 'HEAD /one/1', 'HEAD /two/0', 'HEAD /two/1'].sort()
    );
    expect(requestsFor('/two/2')).toEqual([]);
    const status = rule(result, 'crawl-sitemap-non-200');
    expect(status?.status).toBe('pass');
    expect(status?.details?.['sitemapChecks']).toMatchObject({
      eligible: 23,
      cap: 4,
      checked: 4,
      perSitemap: [
        { sitemap: `${base}/sm-1.xml`, eligible: 20, checked: 2 },
        { sitemap: `${base}/sm-2.xml`, eligible: 3, checked: 2 },
      ],
    });
    expect(coverageLine(result)).toBe('Sitemap: checked 4 of 23 URLs the crawl did not reach (limit: max_pages)');
  }, 30000);

  it('asks nothing in a single-page audit, or in a crawl with the checks turned off', async () => {
    sitemaps['/sitemap.xml'] = urlset(['/gone', '/elsewhere']);

    const single = await new Auditor({ measureCwv: false, crawlSitemapUrls: false, externalLinks: { enabled: false } }).audit(`${base}/`);
    expect(requestsFor('/gone')).toEqual([]);
    expect(single.run?.checkSitemapUrls).toBeUndefined();

    log = [];
    const off = await crawl(10, { checkSitemapUrls: false });
    expect(requestsFor('/gone')).toEqual([]);
    expect(requestsFor('/elsewhere')).toEqual([]);
    expect(off.run?.checkSitemapUrls).toBe(false);
    expect(off.coverage?.sitemapEligible).toBeUndefined();
    // Nothing crawled is listed and nothing else was asked: not requested, and the gate says so
    const status = rule(off, 'crawl-sitemap-non-200');
    expect(status).toMatchObject({ status: 'not-measured', reason: 'not-requested' });
    const gate = evaluateGate(off, { failUnder: 0, overrides: { 'crawl-sitemap-non-200': { fail_ci: true } } });
    expect(gate.skipped.map((s) => s.ruleId)).toEqual(['crawl-sitemap-non-200']);
  }, 30000);

  it('leaves the gate unevaluated when the time limit stops the checks short', async () => {
    for (const i of [0, 1, 2, 3, 4]) routes[`/slow/${i}`] = {};
    sitemaps['/sitemap.xml'] = urlset(['/slow/0', '/slow/1', '/slow/2', '/slow/3', '/slow/4']);
    const limitMs = 3000;
    const startedAt = Date.now();
    // The first check is answered only once the limit has passed: it is
    // stopped there, and counts as not checked
    holdUntil = { path: '/slow/0', at: startedAt + limitMs + 200 };
    const result = await new Auditor({ measureCwv: false, crawlSitemapUrls: false, externalLinks: { enabled: false }, maxDurationMs: limitMs })
      .auditWithCrawl(`${base}/`, 10, 1);

    expect(result.crawledPages).toBe(2);
    expect(result.coverage).toMatchObject({ sitemapEligible: 5, sitemapChecked: 0, sitemapNotChecked: 5 });
    const status = rule(result, 'crawl-sitemap-non-200');
    expect(status).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    const gate = evaluateGate(result, { failUnder: 0, overrides: { 'crawl-sitemap-non-200': { fail_ci: true } } });
    expect(gate.unevaluated.map((u) => u.ruleId)).toEqual(['crawl-sitemap-non-200']);
    expect(coverageLine(result)).toBe('Sitemap: checked 0 of 5 URLs the crawl did not reach (5 not checked before the time limit)');
    // The noindex reading of the same checks cannot vouch for the URLs nobody asked either
    expect(rule(result, 'crawl-noindex-in-sitemap')).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect(crawlWarnings(result, 0)).toContain(
      'Sitemap: checked 0 of 5 URLs before the time limit; raise --max-duration (MCP: maxDurationS) or set check_sitemap_urls = false.'
    );
  }, 30000);

  it('keeps the checks their share of the time limit when a Crawl-delay spaces the pages', async () => {
    robots = { status: 200, body: `User-agent: *\nCrawl-delay: 1\nSitemap: ${base}/sitemap.xml\n` };
    routes['/'] = { links: ['/p0', '/p1', '/p2', '/p3', '/p4'] };
    for (const i of [0, 1, 2, 3, 4]) routes[`/p${i}`] = {};
    for (const i of [0, 1, 2]) routes[`/s${i}`] = {};
    sitemaps['/sitemap.xml'] = urlset(['/s0', '/s1', '/s2']);
    // Room for a page or two, then the sitemap file and a check, each a second apart
    const limitMs = 5000;
    const startedAt = Date.now();
    const result = await new Auditor({ measureCwv: false, crawlSitemapUrls: false, externalLinks: { enabled: false }, maxDurationMs: limitMs })
      .auditWithCrawl(`${base}/`, 10, 2);

    // No page starts after the limit, and the pages leave the checks room: a page
    // whose turn falls inside their share goes back unfetched. A page's first GET
    // is the crawl's (rules ask some again while scoring)
    const firstGet = new Map<string, number>();
    log.forEach((line, i) => {
      if (/^GET \/(p\d)?$/.test(line) && !firstGet.has(line)) firstGet.set(line, stamps[i]);
    });
    expect(firstGet.size).toBeGreaterThan(0);
    for (const at of firstGet.values()) expect(at).toBeLessThan(startedAt + limitMs);
    // The estimate said which checks it counted
    expect(result.extras?.['crawl']).toMatchObject({ stoppedByDeadline: true, crawlDelayApplied: { formChecks: 10, sitemapChecks: 10 } });
    expect(result.coverage?.notFetched).toBeGreaterThan(0);
    expect(result.coverage?.sitemapChecked).toBeGreaterThanOrEqual(1);
  }, 30000);

  it.each([429, 503])('stops a check waiting out a %i at the time limit, and counts it as not checked', async (status) => {
    for (const i of [0, 1]) routes[`/busy/${i}`] = { status, headers: { 'retry-after': '10' } };
    sitemaps['/sitemap.xml'] = urlset(['/busy/0', '/busy/1']);
    const limitMs = 3000;
    const startedAt = Date.now();
    let checksEndedAt = 0;
    const result = await new Auditor({
      measureCwv: false, crawlSitemapUrls: false,
      externalLinks: { enabled: false },
      maxDurationMs: limitMs,
      onStatusChecks: (progress) => {
        if (progress.kind === 'sitemap-urls' && progress.done) checksEndedAt = Date.now();
      },
    }).auditWithCrawl(`${base}/`, 10, 1);
    // Without the stop, the retries alone run 30 s past the 429
    expect(checksEndedAt - startedAt).toBeLessThan(limitMs + 2000);
    // One status check (HEAD, then GET), never retried; the second never asked
    expect(requestsFor('/busy/0')).toEqual(['HEAD /busy/0', 'GET /busy/0']);
    expect(requestsFor('/busy/1')).toEqual([]);
    expect(result.coverage).toMatchObject({ sitemapEligible: 2, sitemapChecked: 0, sitemapNotChecked: 2 });
    expect(rule(result, 'crawl-sitemap-non-200')).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  }, 30000);

  it('blames a host the crawl gave up on, not the time limit, for checks it skipped', async () => {
    const failing = Array.from({ length: 12 }, (_, i) => `/down/${i}`);
    routes['/'] = { links: failing };
    for (const path of failing) routes[path] = { status: 500 };
    routes['/listed'] = {};
    sitemaps['/sitemap.xml'] = urlset(['/listed']);
    const result = await crawl(20);

    expect(result.extras?.['crawl']).toMatchObject({ abandonedHosts: [new URL(base).host], stoppedByDeadline: false });
    expect(requestsFor('/listed')).toEqual([]);
    expect(result.coverage?.sitemapNotChecked ?? 0).toBe(0);
    const status = rule(result, 'crawl-sitemap-non-200');
    expect(status).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect(status?.details?.['sitemapChecks']).toMatchObject({ checked: 0, notChecked: 0, givenUp: 1 });
    for (const text of [status?.message, rule(result, 'crawl-noindex-in-sitemap')?.message, coverageLine(result), ...crawlWarnings(result, 0)]) {
      expect(text).not.toMatch(/time limit|max-duration/);
    }
    expect(status?.message).toContain('gave up');
    expect(coverageLine(result)).toContain('1 on a host the crawl gave up on');
  }, 30000);

  it('spaces the GET a refused HEAD leads to like any other request', async () => {
    refuseHead = true;
    robots = { status: 200, body: `User-agent: *\nCrawl-delay: 1\nSitemap: ${base}/sitemap.xml\n` };
    routes['/s1'] = {};
    routes['/s2'] = {};
    sitemaps['/sitemap.xml'] = urlset(['/s1', '/s2']);
    await crawl(10);
    const at = (line: string) => stamps[log.indexOf(line)];
    for (const path of ['/s1', '/s2']) {
      expect(requestsFor(path)).toEqual([`HEAD ${path}`, `GET ${path}`]);
      // Crawl-delay: 1 holds between the two requests of one check
      expect(at(`GET ${path}`) - at(`HEAD ${path}`), path).toBeGreaterThanOrEqual(950);
    }
  }, 30000);

  it('asks nothing outside the crawl: another port, an excluded path, a disallowed path, another host', async () => {
    const otherLog: string[] = [];
    const other = http.createServer((req, res) => {
      otherLog.push(`${req.method} ${req.url}`);
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    const otherBase = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    try {
      robots = { status: 200, body: `User-agent: *\nDisallow: /blocked/\nSitemap: ${base}/sitemap.xml\n` };
      routes['/ok-only'] = {};
      const credentialed = base.replace('http://', 'http://user:secret@');
      sitemaps['/sitemap.xml'] = urlset([
        `${otherBase}/x`,
        '/private/x',
        '/blocked/x',
        'http://10.0.0.1/x',
        `${credentialed}/with-credentials`,
        'javascript:alert(1)',
        '/ok-only',
      ]);
      const result = await crawl(10, {
        urlFilter: { include: [], exclude: ['/private/**'], allowQueryParams: [], dropQueryPrefixes: [] },
      });
      expect(otherLog).toEqual([]);
      expect(requestsFor('/private/x')).toEqual([]);
      expect(requestsFor('/blocked/x')).toEqual([]);
      expect(requestsFor('/with-credentials')).toEqual([]);
      expect(requestsFor('/ok-only')).toEqual(['HEAD /ok-only']);
      expect(result.coverage).toMatchObject({ sitemapEligible: 1, sitemapChecked: 1 });
    } finally {
      other.close();
    }
  }, 30000);

  it('passes a gate when no listed URL is one the crawl would request', async () => {
    // The same server under another name: another origin, so never asked
    const elsewhere = base.replace('127.0.0.1', 'localhost');
    sitemaps['/sitemap.xml'] = urlset([`${elsewhere}/`, `${elsewhere}/a`, '/private/x']);
    const result = await crawl(10, {
      urlFilter: { include: [], exclude: ['/private/**'], allowQueryParams: [], dropQueryPrefixes: [] },
    });
    expect(requestsFor('/private/x')).toEqual([]);
    const status = rule(result, 'crawl-sitemap-non-200');
    expect(status).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    const gate = evaluateGate(result, { failUnder: 0, overrides: { 'crawl-sitemap-non-200': { fail_ci: true } } });
    expect(gate.unevaluated).toEqual([]);
    expect(gate.exitCode).toBe(0);
  }, 30000);

  it('reads a sitemap URL that loops as the redirect it answers, after one request', async () => {
    routes['/loop-a'] = { status: 301, location: `${base}/loop-b` };
    routes['/loop-b'] = { status: 301, location: `${base}/loop-a` };
    sitemaps['/sitemap.xml'] = urlset(['/', '/loop-a']);
    const result = await crawl();
    const status = rule(result, 'crawl-sitemap-non-200');
    expect(status?.status).toBe('warn');
    expect(status?.details?.['redirects']).toEqual([{ url: `${base}/loop-a`, statusCode: 301 }]);
    expect(requestsFor('/loop-a')).toEqual(['HEAD /loop-a']);
    expect(requestsFor('/loop-b')).toEqual([]);
  }, 30000);

  it('says which sitemap did not answer, instead of calling the site one without', async () => {
    robots = { status: 200, body: `Sitemap: ${base}/down.xml\n` };
    routes['/down.xml'] = { status: 500 };
    const result = await crawl();
    const problem = { url: `${base}/down.xml`, problem: 'HTTP 500' };
    expect(result.coverage?.sitemapProblems).toEqual([problem]);
    expect(coverageLine(result)).toContain(`Sitemap: ${base}/down.xml answered HTTP 500; pages only listed there were not crawled`);
    for (const id of ['crawl-indexable-not-in-sitemap', 'crawl-sitemap-non-200', 'crawl-sitemap-orphan-urls', 'crawl-sitemap-duplicate-urls']) {
      expect(rule(result, id), id).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', message: `Not checked: the sitemap ${base}/down.xml answered HTTP 500` });
    }
    robots = { status: 200, body: 'User-agent: *\nAllow: /\n' };
    expect((await crawl()).coverage?.sitemapProblems).toBeUndefined(); // 404 at /sitemap.xml: the site has none
  });

  it('goes ahead when robots.txt answers 5xx, as the crawl does', async () => {
    robots = { status: 503, body: 'down' };
    sitemaps['/sitemap.xml'] = urlset(['/', '/gone']);
    const result = await crawl();
    expect(result.coverage?.robotsTxtProblem).toBeDefined();
    expect(rule(result, 'crawl-sitemap-non-200')?.status).toBe('fail');
    expect(result.coverage).toMatchObject({ sitemapEligible: 1, sitemapChecked: 1 });
  }, 30000);

  it('reads a canonical a checked sitemap URL names in its Link header', async () => {
    routes['/alias'] = { headers: { link: `<${base}/a>; rel="canonical"` } };
    routes['/self'] = { headers: { link: `<${base}/self>; rel="canonical"` } };
    sitemaps['/sitemap.xml'] = urlset(['/', '/a', '/alias', '/self']);
    const result = await crawl();
    const canonical = rule(result, 'crawl-sitemap-non-canonical');
    expect(canonical?.status).toBe('fail');
    expect(canonical?.details).toMatchObject({
      headerCanonicalCount: 2,
      canonicalisedUrls: [{ url: `${base}/alias`, canonical: `${base}/a` }],
    });
  }, 30000);

  describe('noindex in the X-Robots-Tag of a checked URL', () => {
    const noindexResults = (result: AuditResult) => all(result).filter((r) => r.ruleId === 'crawl-noindex-in-sitemap');

    it('fails every page of the crawl when a checked URL answers noindex', async () => {
      routes['/hidden'] = { headers: { 'x-robots-tag': 'noindex' } };
      routes['/shown'] = {};
      sitemaps['/sitemap.xml'] = urlset(['/', '/a', '/hidden', '/shown']);
      const result = await crawl();

      const results = noindexResults(result);
      expect(results).toHaveLength(2);
      for (const pageResult of results) {
        expect(pageResult.status).toBe('fail');
        expect(pageResult.message).toContain('1 sitemap URL the crawl did not reach answers noindex');
        expect(pageResult.details?.['sitemapOnly']).toMatchObject({
          enabled: true,
          judgedByHeaders: 2,
          noindexCount: 1,
          noindexUrls: [{ url: `${base}/hidden`, xRobotsTag: 'noindex' }],
        });
      }
      // Read from the first response's headers: the page itself was never downloaded
      expect(requestsFor('/hidden')).toEqual(['HEAD /hidden']);
      expect(result.crawledPages).toBe(2);
    }, 30000);

    it('reads a noindex addressed to googlebot', async () => {
      routes['/hidden'] = { headers: { 'x-robots-tag': 'googlebot: noindex' } };
      sitemaps['/sitemap.xml'] = urlset(['/', '/hidden']);
      const result = await crawl();
      const noindex = rule(result, 'crawl-noindex-in-sitemap');
      expect(noindex?.status).toBe('fail');
      expect(noindex?.details?.['sitemapOnly']).toMatchObject({ noindexCount: 1 });
    }, 30000);

    it('leaves a noindex addressed to another crawler alone', async () => {
      routes['/hidden'] = { headers: { 'x-robots-tag': 'otherbot: noindex' } };
      sitemaps['/sitemap.xml'] = urlset(['/', '/hidden']);
      const result = await crawl();
      const noindex = rule(result, 'crawl-noindex-in-sitemap');
      expect(noindex?.status).toBe('pass');
      expect(noindex?.details?.['sitemapOnly']).toMatchObject({ judgedByHeaders: 1, noindexCount: 0, noindexUrls: [] });
    }, 30000);

    it('judges only the crawled pages with the checks turned off', async () => {
      routes['/hidden'] = { headers: { 'x-robots-tag': 'noindex' } };
      sitemaps['/sitemap.xml'] = urlset(['/', '/hidden']);
      const result = await crawl(10, { checkSitemapUrls: false });
      expect(requestsFor('/hidden')).toEqual([]);
      const noindex = rule(result, 'crawl-noindex-in-sitemap');
      // The page itself was judged, so its verdict stands and a gate reads it
      expect(noindex?.status).toBe('pass');
      expect(noindex?.details?.['sitemapOnly']).toMatchObject({ enabled: false, checked: 0, noindexCount: 0 });
      const gate = evaluateGate(result, { failUnder: 0, overrides: { 'crawl-noindex-in-sitemap': { fail_ci: true } } });
      expect(gate.failedCiRules).toEqual([]);
      expect(gate.unevaluated).toEqual([]);
      expect(gate.skipped).toEqual([]);
    }, 30000);
  });

  it('tells the caller how the link-form checks, then the sitemap checks, are going', async () => {
    routes['/'] = { links: ['/a', '/a/'] };
    routes['/a/'] = {};
    routes['/fine'] = {};
    sitemaps['/sitemap.xml'] = urlset(['/', '/a', '/gone', '/fine']);
    const events: StatusCheckProgress[] = [];
    await crawl(10, { onStatusChecks: (progress) => void events.push(progress) });

    const forms = events.filter((e) => e.kind === 'link-forms');
    const listed = events.filter((e) => e.kind === 'sitemap-urls');
    expect(forms[0]).toEqual({ kind: 'link-forms', checked: 0, total: 1, done: false });
    expect(forms.at(-1)).toEqual({ kind: 'link-forms', checked: 1, total: 1, done: true });
    expect(listed[0]).toEqual({ kind: 'sitemap-urls', checked: 0, total: 2, done: false });
    expect(listed).toContainEqual({ kind: 'sitemap-urls', checked: 1, total: 2, done: false });
    expect(listed.at(-1)).toEqual({ kind: 'sitemap-urls', checked: 2, total: 2, done: true });
    // The link forms are checked inside the crawl, the sitemap URLs after it
    expect(events.map((e) => e.kind)).toEqual([...forms.map(() => 'link-forms'), ...listed.map(() => 'sitemap-urls')]);
  }, 30000);

  it('runs through createAuditor().auditWithCrawl() with the checks on by default', async () => {
    sitemaps['/sitemap.xml'] = urlset(['/', '/gone']);
    const result = await createAuditor({ measureCwv: false, crawlSitemapUrls: false, externalLinks: { enabled: false } }).auditWithCrawl(`${base}/`, 5, 1);
    expect(requestsFor('/gone').length).toBeGreaterThan(0);
    expect(result.run?.checkSitemapUrls).toBe(true);
  }, 30000);
});
