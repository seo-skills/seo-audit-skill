/**
 * Same-host hreflang alternates and rel=next/prev targets are discovered and
 * crawled within max_pages, after the URLs found by links at the same
 * depth: a page's links come first whichever page answers first.
 *
 * Driven against a loopback server. Response order is held on promise
 * barriers in the render hook (the step right before a page's links are
 * read), never on a timer.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Crawler } from './crawler.js';
import type { PageRenderResult } from './crawl-types.js';
import { Auditor } from '../audit/auditor.js';
import type { RuleResult } from '../types.js';
import { allResults } from '../testing/test-results.js';
import '../rules/loader.js';

interface Route {
  links?: string[];
  head?: string;
}

let server: http.Server;
let base: string;
let home: string;
let routes: Record<string, Route> = {};
let robots = '';
let log: string[] = [];

function page(path: string, route: Route): string {
  return (
    `<!doctype html><html lang="en"><head><title>Fixture ${path}</title>${route.head ?? ''}</head><body><h1>Page ${path}</h1>` +
    `<p>${'Words on the page. '.repeat(30)}</p>${(route.links ?? []).map((href) => `<a href="${href}">link</a>`).join(' ')}</body></html>`
  );
}

const alternate = (code: string, href: string) => `<link rel="alternate" hreflang="${code}" href="${href}">`;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-annotations-'));
  server = http.createServer((req, res) => {
    const path = req.url ?? '/';
    log.push(`${req.method} ${path}`);
    if (path === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return void res.end(robots);
    }
    const route = routes[path];
    if (!route) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Not found</h1>');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page(path, route));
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
  robots = 'User-agent: *\nAllow: /\n';
  log = [];
});

afterEach(() => {
  delete process.env['SEOMATOR_HOME'];
});

const paths = (urls: string[]) => urls.map((url) => new URL(url).pathname + new URL(url).search).sort();

describe('hreflang and rel=next/prev targets', () => {
  it('crawls the navigation links before 30 alternates of the home page, within max_pages 10', async () => {
    const nav = ['/n0', '/n1', '/n2', '/n3', '/n4'];
    const locales = Array.from({ length: 30 }, (_, i) => `/l/${i}`);
    routes['/'] = { links: nav, head: locales.map((path, i) => alternate(`x${i}`, path)).join('') };
    for (const path of [...nav, ...locales]) routes[path] = {};

    const crawler = new Crawler({ maxPages: 10, concurrency: 2 });
    const pages = await crawler.crawl(`${base}/`);
    expect(paths(pages.map((p) => p.url))).toEqual(['/', ...nav, '/l/0', '/l/1', '/l/2', '/l/3'].sort());

    const site = crawler.buildSiteContext();
    const sources = locales.map((path) => site.discoverySourceByUrl?.get(site.normalize(`${base}${path}`)));
    expect(sources.every((s) => s?.has('hreflang') && !s.has('link'))).toBe(true);
    // Reached in order: the first four alternates took the slots the links left
    expect(log.filter((line) => line.startsWith('GET /l/'))).toEqual(['GET /l/0', 'GET /l/1', 'GET /l/2', 'GET /l/3']);
  }, 30000);

  it('gives the last slot to a linked page, whichever parent answers first', async () => {
    routes['/'] = { links: ['/a', '/b'] };
    routes['/a'] = { head: alternate('de', '/a-de') };
    routes['/b'] = { links: ['/c'] };
    routes['/a-de'] = {};
    routes['/c'] = {};

    for (const first of ['/a', '/b']) {
      log = [];
      const second = first === '/a' ? '/b' : '/a';
      let firstRendered!: () => void;
      const firstDone = new Promise<void>((resolve) => (firstRendered = resolve));
      // The second parent's links are read only after the first's have been:
      // its render waits for the first render, then for the turn of the event
      // loop in which the first page's links were read
      const renderPage = async (url: string): Promise<PageRenderResult> => {
        const path = new URL(url).pathname;
        if (path === first) firstRendered();
        if (path === second) {
          await firstDone;
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        return { cwv: {} };
      };

      // Home, /a and /b take three slots; one is left
      const crawler = new Crawler({ maxPages: 4, concurrency: 2, renderPage });
      const pages = await crawler.crawl(`${base}/`);
      expect(paths(pages.map((p) => p.url))).toEqual(['/', '/a', '/b', '/c']);
      expect(log).not.toContain('GET /a-de');
      const site = crawler.buildSiteContext();
      expect(site.discoverySourceByUrl?.get(site.normalize(`${base}/a-de`))?.has('hreflang')).toBe(true);
    }
  }, 30000);

  it('follows rel=next and rel=prev, and the pagination rule says how many targets were crawled', async () => {
    routes['/'] = { links: ['/list'] };
    routes['/list'] = { head: '<link rel="next" href="/list?page=2">' };
    routes['/list?page=2'] = { head: '<link rel="prev" href="/list"><link rel="next" href="/list?page=3">' };
    routes['/list?page=3'] = { head: '<link rel="prev" href="/list?page=2">' };

    const result = await new Auditor({ measureCwv: false, externalLinks: { enabled: false } }).auditWithCrawl(`${base}/`, 10, 2);
    expect(result.crawledPages).toBe(4);
    const all: RuleResult[] = allResults(result);
    const isolated = all.find(
      (r) => r.ruleId === 'crawl-pagination-isolated' && r.details?.['pageUrl'] === `${base}/list?page=2`
    );
    expect(isolated?.status).toBe('fail');
    expect(isolated?.details?.['paginationTargets']).toEqual({ found: 3, crawled: 3 });
    const reachable = all.find((r) => r.ruleId === 'crawl-isolated-url' && r.details?.['pageUrl'] === `${base}/list?page=3`);
    expect(reachable?.status).toBe('fail');
    expect(reachable?.details?.['foundVia']).toEqual(['a rel=next/prev link']);
  }, 30000);

  it('asks nothing outside the crawl: another host, a disallowed or non-HTML target, a script URL', async () => {
    robots = 'User-agent: *\nDisallow: /blocked/\n';
    routes['/'] = {
      head:
        alternate('fr', 'https://example.org/fr/') +
        alternate('de', '/blocked/de') +
        alternate('it', '/guide.pdf') +
        alternate('es', 'javascript:alert(1)') +
        '<link rel="next" href="//other.test/page/2">' +
        alternate('nl', '/nl'),
    };
    routes['/nl'] = { head: alternate('en', '/') };

    const crawler = new Crawler({ maxPages: 10, concurrency: 2 });
    const pages = await crawler.crawl(`${base}/`);
    expect(paths(pages.map((p) => p.url))).toEqual(['/', '/nl']);
    expect(log.filter((line) => line.startsWith('GET ') && line !== 'GET /robots.txt')).toEqual(['GET /', 'GET /nl']);
  }, 30000);

  it('says how many hreflang targets of a page were crawled', async () => {
    routes['/'] = { links: ['/x'], head: alternate('en', '/') + alternate('de', '/de') + alternate('fr', '/fr') };
    routes['/x'] = {};
    routes['/de'] = { head: alternate('en', '/') + alternate('de', '/de') };

    // Home, /x and /de: /fr is found but there is no slot left for it
    const result = await new Auditor({ measureCwv: false, externalLinks: { enabled: false } }).auditWithCrawl(`${base}/`, 3, 1);
    const all: RuleResult[] = allResults(result);
    const onHome = (ruleId: string) => all.find((r) => r.ruleId === ruleId && r.details?.['pageUrl'] === `${base}/`);
    expect(onHome('crawl-hreflang-to-noindex')?.details).toMatchObject({ hreflangCount: 3, targetsCrawled: 2, uncheckedTargets: 1 });
    expect(onHome('crawl-hreflang-reciprocity')?.details).toMatchObject({ hreflangCount: 3, targetsCrawled: 2 });
    expect(onHome('i18n-hreflang-to-broken')?.details).toMatchObject({ targetsCrawled: 2 });
  }, 30000);
});
