/**
 * A crawl requests each page in a form a page linked (`/about/`, not a form
 * nobody linked), audits each page key once, and checks the other forms the
 * key was linked in, so a link rule judges the form each page actually
 * linked whichever order the forms were found in.
 *
 * Driven against a loopback server. Discovery order is held on promise
 * barriers: a page's response waits until the server has seen a given
 * request, never on a timer.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Auditor } from '../audit/auditor.js';
import type { AuditResult, RuleResult } from '../types.js';
import { allResults } from '../testing/test-results.js';
import '../rules/loader.js';

/** One fixture route: a page with links, or a bare status with a Location */
interface Route {
  status?: number;
  location?: string;
  links?: string[];
  /** Drop the connection instead of answering */
  drop?: boolean;
  /** Answer HEAD with this status instead (GET keeps `status`) */
  headStatus?: number;
}

let server: http.Server;
let base: string;
let home: string;
let routes: Record<string, Route> = {};
let robots: string | null = null;
/** Every request, in arrival order: "GET /a" */
let log: string[] = [];
/** Responses held until the server sees a request for another path */
let holds: Record<string, string> = {};
let arrivals = new Map<string, { promise: Promise<void>; resolve: () => void }>();

function arrival(path: string) {
  let entry = arrivals.get(path);
  if (!entry) {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    entry = { promise, resolve };
    arrivals.set(path, entry);
  }
  return entry;
}

function page(path: string, links: string[]): string {
  return (
    `<!doctype html><html lang="en"><head><title>Fixture ${path}</title></head><body><h1>Page ${path}</h1>` +
    `<p>${'Words on the page. '.repeat(30)}</p>${links.map((href) => `<a href="${href.replace(/&/g, '&amp;')}">link</a>`).join(' ')}</body></html>`
  );
}

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-forms-'));
  server = http.createServer(async (req, res) => {
    const path = req.url ?? '/';
    log.push(`${req.method} ${path}`);
    arrival(path).resolve();
    const trigger = holds[path];
    if (trigger) await arrival(trigger).promise;
    if (path === '/robots.txt') {
      if (robots === null) return void res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'text/plain' });
      return void res.end(robots);
    }
    if (path === '/sitemap.xml') return void res.writeHead(404).end();
    const route = routes[path];
    if (!route) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Not found</h1>');
    if (route.drop) return void req.socket.destroy();
    const status = req.method === 'HEAD' && route.headStatus !== undefined ? route.headStatus : (route.status ?? 200);
    if (route.location) return void res.writeHead(status, { location: route.location }).end();
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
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
  routes = {};
  robots = null;
  log = [];
  holds = {};
  arrivals = new Map();
});

afterEach(() => {
  delete process.env['SEOMATOR_HOME'];
});

function crawl(maxPages = 10, concurrency = 2, rendered?: string[]): Promise<AuditResult> {
  return new Auditor({
    measureCwv: rendered !== undefined,
    externalLinks: { enabled: false },
    // The sitemap is then read after these checks, which is where `crawlLog` cuts
    crawlSitemapUrls: false,
    ...(rendered && {
      browserFetcher: async (url: string) => {
        rendered.push(url);
        return { cwv: {}, html: '', statusCode: 200, responseTime: 0 };
      },
    }),
  }).auditWithCrawl(`${base}/`, maxPages, concurrency);
}

const all = (result: AuditResult): RuleResult[] => allResults(result);
const onPage = (result: AuditResult, ruleId: string, url: string) =>
  all(result).find((r) => r.ruleId === ruleId && r.details?.['pageUrl'] === url);
/**
 * Requests the crawl made for one path, any method: page fetches and form
 * checks, up to the sitemap request that follows the crawl. (Rules that probe
 * a page's own URL afterwards, such as the HTTPS redirect check, ask on
 * their own.)
 */
const crawlLog = () => {
  const end = log.findIndex((line) => line.includes('sitemap'));
  return end === -1 ? log : log.slice(0, end);
};
const requestsFor = (path: string) => crawlLog().filter((line) => line.endsWith(` ${path}`));

describe('the form a page linked', () => {
  it('is the one requested, and the one rendered', async () => {
    routes['/'] = { links: ['/about/'] };
    routes['/about/'] = {};
    const rendered: string[] = [];
    const result = await crawl(10, 2, rendered);
    expect(result.coverage?.pages).toEqual([`${base}/`, `${base}/about/`]);
    expect(requestsFor('/about')).toEqual([]);
    expect(requestsFor('/about/')).toEqual(['GET /about/']);
    expect(rendered).toContain(`${base}/about/`);
  });

  it('drops the query parameters the page key drops, so two links that differ only by one cost one request', async () => {
    routes['/'] = { links: ['/p?id=1&utm_source=a', '/p?utm_source=b&id=1'] };
    routes['/p?id=1'] = {};
    const result = await crawl();
    expect(result.coverage?.pages).toEqual([`${base}/`, `${base}/p?id=1`]);
    expect(requestsFor('/p?id=1')).toEqual(['GET /p?id=1']);
    expect(crawlLog().filter((line) => line.includes('utm_source'))).toEqual([]);
  });

  it('is matched against robots.txt as requested: Disallow: /x/ keeps out /x/, not /x', async () => {
    robots = 'User-agent: *\nDisallow: /x/\n';
    routes['/'] = { links: ['/x', '/y/', '/x/'] };
    routes['/x'] = {};
    routes['/y/'] = { links: ['/x/'] };
    routes['/x/'] = {};
    const result = await crawl();
    expect(result.coverage?.pages).toEqual([`${base}/`, `${base}/x`, `${base}/y/`]);
    // Neither fetched for content nor checked as another form of /x
    expect(log).not.toContain('GET /x/');
    expect(result.coverage).toMatchObject({ robotsBlocked: 1, robotsBlockedSample: [`${base}/x/`] });
    expect(result.coverage?.formChecksEligible).toBeUndefined();
  });
});

/**
 * `/` links `/p1` and `/p2`; each links one form of the same key. Holding one
 * page's response until the server has seen the other form's request sets
 * which form the crawl finds first.
 */
function twoParents(first: 'p1' | 'p2', p1Form: string, p2Form: string) {
  holds = {};
  routes['/'] = { links: ['/p1', '/p2'] };
  routes['/p1'] = { links: [p1Form] };
  routes['/p2'] = { links: [p2Form] };
  if (first === 'p1') holds['/p2'] = p1Form;
  else holds['/p1'] = p2Form;
}

describe('a key linked as /a and as /a/, one redirecting to the other', () => {
  async function run(first: 'p1' | 'p2') {
    twoParents(first, '/a', '/a/');
    routes['/a'] = { status: 301, location: '/a/' };
    routes['/a/'] = {};
    return crawl(10, 2);
  }

  it('is audited once, with the same redirect verdicts in both discovery orders', async () => {
    const verdicts: string[][] = [];
    for (const first of ['p1', 'p2'] as const) {
      log = [];
      arrivals = new Map();
      const result = await run(first);
      const pages = result.coverage?.pages ?? [];
      const forms = pages.filter((url) => url === `${base}/a` || url === `${base}/a/`);
      expect(forms).toHaveLength(1);
      verdicts.push(
        ['redirect-type', 'redirect-broken'].map((ruleId) => `${ruleId}:${onPage(result, ruleId, forms[0])?.status}`)
      );
      // One first-hop request per exact URL, whichever was fetched for content
      expect(requestsFor('/a')).toHaveLength(1);
      expect(requestsFor('/a/')).toHaveLength(1);
      expect(result.coverage).toMatchObject({ formChecks: 1, formChecksEligible: 1 });
      // The redirect is reported where /a is linked, not as a broken link
      expect(onPage(result, 'links-broken-internal', `${base}/p1`)?.status).toBe('pass');
    }
    expect(verdicts[0]).toEqual(['redirect-type:pass', 'redirect-broken:pass']);
    expect(verdicts[1]).toEqual(verdicts[0]);
  });

  it('records /a as a redirect, never as the form that answered 200', async () => {
    const result = await run('p2');
    const chains = onPage(result, 'links-redirect-chains', `${base}/p1`);
    expect(chains?.status).not.toBe('pass');
    expect(JSON.stringify(chains?.details)).toContain(`${base}/a/`);
  });
});

describe('a broken /b beside a working /b/', () => {
  it('audits /b/ and reports the broken link on the page that linked /b, in both discovery orders', async () => {
    for (const first of ['p1', 'p2'] as const) {
      log = [];
      arrivals = new Map();
      twoParents(first, '/b', '/b/');
      routes['/b'] = { status: 404 };
      routes['/b/'] = {};
      const result = await crawl(10, 2);
      const pages = result.coverage?.pages ?? [];
      expect(pages.filter((url) => url.startsWith(`${base}/b`))).toEqual([`${base}/b/`]);
      expect(result.coverage?.measured).toBe(result.coverage?.attempted);
      const broken = onPage(result, 'links-broken-internal', `${base}/p1`);
      expect(broken?.status).toBe('fail');
      expect(broken?.details?.['brokenLinks']).toEqual([{ href: `${base}/b`, statusCode: 404 }]);
      expect(onPage(result, 'links-broken-internal', `${base}/p2`)?.status).toBe('pass');
    }
  });

  it('keeps the first result when no linked form answers 2xx', async () => {
    twoParents('p1', '/c', '/c/');
    routes['/c'] = { status: 404 };
    routes['/c/'] = { status: 500 };
    const result = await crawl(10, 2);
    const pages = result.coverage?.pages ?? [];
    expect(pages.filter((url) => url.startsWith(`${base}/c`))).toEqual([`${base}/c`]);
    expect(requestsFor('/c/')).toHaveLength(1);
  });

  it('gives a failed page when every form fails to answer', async () => {
    twoParents('p1', '/d', '/d/');
    routes['/d'] = { drop: true };
    routes['/d/'] = { drop: true };
    const result = await crawl(10, 2);
    expect(result.coverage?.pages.filter((url) => url.startsWith(`${base}/d`))).toEqual([`${base}/d`]);
    expect(result.coverage?.failed).toBe(1);
  });
});

describe('form checks', () => {
  it('stop at max_pages: a form past the cap is left to the link rule, in both discovery orders', async () => {
    // One key linked in five orders of its query; max_pages 3 allows three
    // checks of the four other forms, and one of them is broken
    const working = ['/k?b=2&a=1&c=3', '/k?c=3&a=1&b=2', '/k?a=1&c=3&b=2'];
    const broken = '/k?c=3&b=2&a=1';
    for (const hubLinks of [[...working, broken], [broken, ...working]]) {
      log = [];
      routes = { '/': { links: ['/k?a=1&b=2&c=3', '/hub'] }, '/hub': { links: hubLinks }, '/k?a=1&b=2&c=3': {} };
      for (const form of working) routes[form] = {};
      routes[broken] = { status: 404 };
      const result = await crawl(3, 1);
      expect(result.coverage?.pages).toEqual([`${base}/`, `${base}/k?a=1&b=2&c=3`, `${base}/hub`]);
      expect(result.coverage).toMatchObject({ formChecks: 3, formChecksEligible: 4 });
      const links = onPage(result, 'links-broken-internal', `${base}/hub`);
      expect(links?.status).toBe('fail');
      expect(links?.details?.['brokenLinks']).toEqual([{ href: `${base}${broken}`, statusCode: 404 }]);
    }
  });

  it('that get no answer mean "could not verify", never a broken link, and the crawl finishes', async () => {
    routes['/'] = { links: ['/f/', '/g/', '/hub'] };
    routes['/hub'] = { links: ['/f', '/g'] };
    routes['/f/'] = {};
    routes['/g/'] = {};
    routes['/f'] = { drop: true };
    routes['/g'] = { drop: true };
    const result = await crawl(10, 2);
    expect(result.coverage).toMatchObject({ formChecks: 2, formChecksEligible: 2, failed: 0 });
    const links = onPage(result, 'links-broken-internal', `${base}/hub`);
    expect(links).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect(links?.details?.['uncheckedCount']).toBe(2);
    expect(links?.details?.['brokenLinks']).toBeUndefined();
  });

  it('ask HEAD first and confirm with GET when HEAD fails', async () => {
    routes['/'] = { links: ['/h/', '/hub'] };
    routes['/hub'] = { links: ['/h'] };
    routes['/h/'] = {};
    routes['/h'] = { status: 200, headStatus: 405 };
    const result = await crawl(10, 1);
    expect(requestsFor('/h')).toEqual(['HEAD /h', 'GET /h']);
    expect(onPage(result, 'links-broken-internal', `${base}/hub`)?.status).toBe('pass');
  });
});
