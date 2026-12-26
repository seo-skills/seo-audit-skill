/**
 * A URL that only redirects is an address of the page it leads to. The checks
 * that compare pages with each other meet that page once: neither the URL nor
 * the page is a duplicate because of the redirect, and two different pages
 * with the same text still are.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import '../rules/loader.js';
import { Auditor } from '../auditor.js';
import { listDuplicateGroups } from '../dashboard/site-views.js';
import { getRuleById } from '../rules/registry.js';
import { createTestContext, createTestSite, type TestPage } from '../rules/test-context.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { tempDatabase } from '../storage/audits-db/test-fixtures.js';
import type { InboundEdge, RuleResult, SiteContext } from '../types.js';
import { landingKey, linkingPageCount, linksInFrom, redirectsTo } from './redirect-aliases.js';

const HOST = 'https://example.com';
const DUPLICATE_RULES = ['core-title-unique', 'content-duplicate-description', 'content-duplicate-h1', 'content-duplicate-exact', 'content-duplicate-near', 'social-duplicate-og'];

/** Sixty words nobody else has */
const text = (name: string) => Array.from({ length: 60 }, (_, i) => `${name}${i}`).join(' ');
const html = (name: string, head = '') =>
  `<html lang="en"><head><title>Title ${name}</title><meta name="description" content="About ${name}"><meta property="og:title" content="Share ${name}">${head}</head>` +
  `<body><h1>Heading ${name}</h1><main><p>${text(name)}</p></main></body></html>`;
const page = (path: string, name: string, more: Partial<TestPage> = {}): TestPage => ({ url: `${HOST}${path}`, html: html(name), ...more });

async function verdicts(pages: TestPage[], ruleId: string, prepare?: (site: SiteContext) => void): Promise<Record<string, RuleResult>> {
  const { site, contexts } = await createTestSite(pages);
  prepare?.(site);
  const out: Record<string, RuleResult> = {};
  for (const [url, context] of contexts) out[url.slice(HOST.length)] = await getRuleById(ruleId)!.run(context);
  return out;
}
const statuses = (results: Record<string, RuleResult>) => Object.fromEntries(Object.entries(results).map(([url, { status }]) => [url, status]));

describe.each(DUPLICATE_RULES)('%s and redirects', (ruleId) => {
  it('does not call a redirect and the page it leads to duplicates', async () => {
    const results = await verdicts([page('/', 'home'), page('/new', 'new'), page('/old', 'new', { redirectsTo: `${HOST}/new` }), page('/older', 'new', { redirectsTo: `${HOST}/new` })], ruleId);
    expect(statuses(results)).toEqual({ '/': 'pass', '/new': 'pass', '/old': 'not-measured', '/older': 'not-measured' });
    expect(results['/old']).toMatchObject({ message: `Not compared: redirects to ${HOST}/new`, reason: 'not-compared' });
  });

  it('still flags two different pages, and names neither redirect', async () => {
    const results = await verdicts([page('/a', 'same'), page('/b', 'same'), page('/old-a', 'same', { redirectsTo: `${HOST}/a` })], ruleId);
    const bad = ruleId === 'content-duplicate-exact' || ruleId === 'content-duplicate-near' ? 'fail' : 'warn';
    expect(statuses(results)).toEqual({ '/a': bad, '/b': bad, '/old-a': 'not-measured' });
    expect(JSON.stringify([results['/a']!.details, results['/b']!.details])).not.toContain('/old-a');
  });

  it('compares a page the crawl met only through redirects once, under one of them', async () => {
    const results = await verdicts([page('/a', 'same'), page('/old-1', 'same', { redirectsTo: `${HOST}/new` }), page('/old-2', 'same', { redirectsTo: `${HOST}/new` })], ruleId);
    expect(results['/a']!.status).not.toBe('pass');
    expect(results['/old-1']!.status).toBe(results['/a']!.status);
    expect(results['/old-2']!.status).toBe('not-measured');
    // Alone, that page has no double
    const alone = await verdicts([page('/a', 'a'), page('/old-1', 'same', { redirectsTo: `${HOST}/new` }), page('/old-2', 'same', { redirectsTo: `${HOST}/new` })], ruleId);
    expect(alone['/old-1']!.status).toBe('pass');
  });

  it('keeps a real duplicate whose canonical names the URL that redirects to it', async () => {
    const own = html('same', `<link rel="canonical" href="${HOST}/old-a">`);
    const results = await verdicts([{ url: `${HOST}/a`, html: own }, page('/b', 'same'), { url: `${HOST}/old-a`, html: own, redirectsTo: `${HOST}/a` }], ruleId);
    expect(results['/a']!.status).not.toMatch(/pass|not-measured/);
    expect(results['/b']!.status).toBe(results['/a']!.status);
  });
});

describe('other comparisons with the rest of the site', () => {
  it('content-title-pattern counts a title once and judges it once', async () => {
    const titled = (path: string, title: string, to?: string): TestPage => ({ url: `${HOST}${path}`, html: `<title>${title}</title>`, ...(to && { redirectsTo: `${HOST}${to}` }) });
    const pages = [
      titled('/x', 'Page x | Acme'), titled('/y', 'Page y | Acme'), titled('/z', 'Something else'), titled('/v', 'Another'), titled('/w', 'A third'),
      // Five more copies of one suffix would make it the site's
      ...['1', '2', '3', '4', '5'].map((n) => titled(`/old-${n}`, 'Page x | Acme', '/x')),
    ];
    expect(new Set(Object.values(statuses(await verdicts(pages, 'content-title-pattern'))))).toEqual(new Set(['pass', 'not-measured']));

    const outlier = await verdicts([...['a', 'b', 'c', 'd'].map((n) => titled(`/${n}`, `Page ${n} | Acme`)), titled('/odd', 'Nothing here'), titled('/odd-old', 'Nothing here', '/odd')], 'content-title-pattern');
    expect(outlier['/odd']!.status).toBe('warn');
    expect(outlier['/odd-old']!.status).toBe('not-measured');
  });

  it('content-thin-vs-site takes its median from pages, not from the URLs that lead to them', async () => {
    const long = (path: string, words: number, to?: string): TestPage => ({
      url: `${HOST}${path}`,
      html: `<html><body><main><p>${'word '.repeat(words)}</p></main></body></html>`,
      ...(to && { redirectsTo: `${HOST}${to}` }),
    });
    const pages = [long('/a', 400), long('/b', 400), long('/c', 400), long('/d', 100), ...['1', '2', '3', '4'].map((n) => long(`/old-${n}`, 100, '/d'))];
    const results = await verdicts(pages, 'content-thin-vs-site');
    // With the redirects counted the median was 100 words, and the thin page passed
    expect(results['/d']).toMatchObject({ status: 'warn', details: { median: 400 } });
    expect(results['/old-1']!.status).toBe('not-measured');
  });

  it('crawl-indexable-not-in-sitemap asks for the page, not for a URL that redirects to it', async () => {
    const pages = [page('/new', 'new'), page('/old', 'new', { redirectsTo: `${HOST}/new` }), page('/via', 'far', { redirectsTo: `${HOST}/far` }), page('/lost', 'lost')];
    const { contexts } = await createTestSite(pages);
    const found: Record<string, string> = {};
    for (const [url, context] of contexts) {
      context.sitemapUrls = [`${HOST}/new`, `${HOST}/far`];
      found[url.slice(HOST.length)] = (await getRuleById('crawl-indexable-not-in-sitemap')!.run(context)).status;
    }
    expect(found).toEqual({ '/new': 'pass', '/old': 'not-measured', '/via': 'pass', '/lost': 'warn' });
  });

  it('a page does not annotate itself through a redirect', async () => {
    const tagged = (path: string, code: string, to?: string): TestPage => ({
      url: `${HOST}${path}`,
      html: `<head><link rel="alternate" hreflang="${code}" href="${HOST}/en"></head>`,
      ...(to && { redirectsTo: `${HOST}${to}` }),
    });
    const conflict = await verdicts([tagged('/en', 'en-US'), tagged('/de', 'en'), tagged('/old-en', 'en-US', '/en')], 'crawl-hreflang-incoming-conflict');
    expect(conflict['/en']!.status).toBe('pass');
    const real = await verdicts([tagged('/en', 'en'), tagged('/de', 'en'), tagged('/fr', 'en-GB'), tagged('/old-fr', 'en-GB', '/fr')], 'crawl-hreflang-incoming-conflict');
    expect(real['/en']).toMatchObject({ status: 'fail', details: { conflicts: [{ sources: [`${HOST}/de`] }, { sources: [`${HOST}/fr`] }] } });

    const invalid = await verdicts([tagged('/en', 'english'), tagged('/old-en', 'english', '/en')], 'i18n-hreflang-incoming-invalid');
    expect(invalid['/en']!.status).toBe('pass');
    const wrong = await verdicts([tagged('/en', 'en'), tagged('/de', 'english'), tagged('/old-de', 'english', '/de')], 'i18n-hreflang-incoming-invalid');
    expect(wrong['/en']).toMatchObject({ status: 'fail', details: { incomingCount: 1 } });
  });
});

describe('pages that link here', () => {
  const REDIRECTS = { '/old': '/page', '/blog-old': '/blog' };
  /** Links as [from, to] among crawled URLs */
  function graph(links: Array<[from: string, to: string, nofollow?: boolean]>): SiteContext {
    const edges = new Map<string, InboundEdge[]>();
    const inbound = new Map<string, Set<string>>();
    for (const [from, to, nofollow = false] of links) {
      edges.set(HOST + to, [...(edges.get(HOST + to) ?? []), { from: HOST + from, nofollow, anchor: 'Read this', chrome: false }]);
      inbound.set(HOST + to, (inbound.get(HOST + to) ?? new Set()).add(HOST + from));
    }
    const urls = ['/', '/page', '/blog', '/about', ...Object.keys(REDIRECTS)];
    return {
      entryUrl: `${HOST}/`,
      pageCount: urls.length,
      depthByUrl: new Map(),
      inboundLinksByUrl: inbound,
      outboundLinksByUrl: new Map(),
      inboundEdgesByUrl: edges,
      pages: new Map(urls.map((url) => [HOST + url, { statusCode: 200, noindex: false, nofollow: false, disallowed: false, hreflangOut: {} }])),
      redirectTargetByUrl: new Map(Object.entries(REDIRECTS).map(([from, to]) => [HOST + from, HOST + to])),
      normalize: (url) => url,
    };
  }
  const judge = async (ruleId: string, site: SiteContext, path: string) => getRuleById(ruleId)!.run(createTestContext('<html></html>', { url: HOST + path, site }));

  it('links-weak-inbound counts a link to a redirect for the page it leads to', async () => {
    const site = graph([['/blog', '/page'], ['/about', '/old']]);
    expect((await judge('links-weak-inbound', site, '/page')).status).toBe('pass');
    expect(await judge('links-weak-inbound', site, '/old')).toMatchObject({ status: 'not-measured', reason: 'not-compared' });
  });

  it('links-weak-inbound counts a linking page once, whatever URL it was read under', async () => {
    const twice = await judge('links-weak-inbound', graph([['/blog', '/page'], ['/blog-old', '/page']]), '/page');
    expect(twice).toMatchObject({ status: 'warn', details: { from: `${HOST}/blog`, followed: 1 } });
    // The page's own copy linking to it is not another page
    const self = await judge('links-weak-inbound', graph([['/blog', '/page'], ['/old', '/page']]), '/page');
    expect(self.status).toBe('warn');
    expect((await judge('links-weak-inbound', graph([['/blog', '/page'], ['/about', '/page', true]]), '/page')).status).toBe('warn');
  });

  it('links-orphan-pages does the same', async () => {
    expect(await judge('links-orphan-pages', graph([['/blog', '/old']]), '/page')).toMatchObject({ status: 'pass', details: { inboundLinkCount: 1, linkedFrom: [`${HOST}/blog`] } });
    expect((await judge('links-orphan-pages', graph([['/blog', '/old']]), '/old')).status).toBe('not-measured');
    // Linked by nothing but itself
    expect((await judge('links-orphan-pages', graph([['/old', '/page']]), '/page')).status).toBe('fail');
  });
});

describe('where a URL leads', () => {
  const site = (redirects: Record<string, string>, pages: Record<string, number>) =>
    ({
      normalize: (url: string) => url,
      redirectTargetByUrl: new Map(Object.entries(redirects)),
      pages: new Map(Object.entries(pages).map(([url, statusCode]) => [url, { statusCode }])),
    }) as unknown as SiteContext;

  it('follows one redirect to the next, and settles two that lead to each other', () => {
    const chain = site({ a: 'b', b: 'c' }, { a: 200, b: 200, c: 200 });
    expect(['a', 'b', 'c'].map((url) => redirectsTo(chain, url))).toEqual(['c', 'c', undefined]);
    const cycle = site({ x: 'y', y: 'x', z: 'x' }, { x: 200, y: 200, z: 200 });
    expect(['x', 'y', 'z'].map((url) => landingKey(cycle, url))).toEqual(['x', 'x', 'x']);
    expect(['x', 'y', 'z'].map((url) => redirectsTo(cycle, url))).toEqual([undefined, 'x', 'x']);
  });

  it('lets a URL that redirects speak for a page whose own fetch failed', () => {
    const failed = site({ old: 'new' }, { old: 200, new: 0 });
    expect(redirectsTo(failed, 'old')).toBeUndefined();
    expect(redirectsTo(failed, 'new')).toBe('new');
    expect(redirectsTo(site({ old: 'gone' }, { old: 404, gone: 404 }), 'old')).toBe('gone');
  });
});

describe('a crawl of a site that redirects', () => {
  let server: http.Server;
  let base: string;
  const MOVED: Record<string, string> = { '/': '/en', '/old-1': '/one', '/old-2': '/two', '/blog/one': '/one' };
  const PAGES: Record<string, string> = { '/en': 'home', '/one': 'one', '/two': 'two', '/twin-a': 'twin', '/twin-b': 'twin' };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const path = new URL(req.url!, 'http://x').pathname;
      if (MOVED[path]) return void res.writeHead(301, { location: MOVED[path] }).end();
      const name = PAGES[path];
      if (!name) return void res.writeHead(404).end();
      const links = [...Object.keys(MOVED), ...Object.keys(PAGES)].map((to) => `<a href="${to}">${to}</a>`).join(' ');
      res.writeHead(200, { 'content-type': 'text/html' }).end(html(name).replace('</body>', `<footer>${links}</footer></body>`));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  it('reports the two real duplicates and the redirects, and no redirect as a duplicate', async () => {
    const auditor = new Auditor({ measureCwv: false, externalLinks: { enabled: false } });
    const result = await auditor.auditWithCrawl(`${base}/`, 20, 2);
    const rows = result.categoryResults.flatMap(({ results }) => results);
    const flagged = (ruleId: string) =>
      rows.filter((row) => row.ruleId === ruleId && (row.status === 'warn' || row.status === 'fail')).map((row) => String(row.details?.pageUrl).slice(base.length)).sort();
    for (const ruleId of DUPLICATE_RULES) expect(flagged(ruleId), ruleId).toEqual(['/twin-a', '/twin-b']);
    // Every page is still audited, a URL that redirects too. The start URL and the page it lands on are one.
    expect(result.categoryResults.flatMap(({ rules }) => rules ?? []).find(({ ruleId }) => ruleId === 'core-title-present')).toMatchObject({ passed: Object.keys({ ...MOVED, ...PAGES }).length - 1 });
    expect(auditor.getPageRecords().find(({ url }) => url === `${base}/`)).toMatchObject({ state: 'audited', finalUrl: `${base}/en`, title: 'Title home' });
    // A link to a redirect is still the link rules' finding, on the pages that carry it
    expect(flagged('links-redirect-chains')).toContain('/one');

    const { db, cleanup } = tempDatabase();
    try {
      const { auditId } = saveAuditToDatabase(result, { db, pages: auditor.getPageRecords() });
      for (const kind of listDuplicateGroups(db, auditId)!.kinds) expect(kind, kind.kind).toMatchObject({ groups: 1, pages: 2, reportedRedirects: 0, reportedAlone: 0 });
    } finally {
      cleanup();
    }
  }, 30_000);
});

it('the links in and the number of linking pages leave out the same records', async () => {
  const [home, page, first, second] = [`${HOST}/`, `${HOST}/page`, `${HOST}/old-1`, `${HOST}/old-2`];
  // The page was not fetched under its own name: one URL that leads to it stands for it, and its link there is the page's own
  const { site } = await createTestSite([{ url: home, html: '' }, { url: first, html: '', redirectsTo: page }, { url: second, html: '', redirectsTo: page }]);
  const linkers = [home, first, second];
  site.inboundLinksByUrl = new Map([[page, new Set(linkers)]]);
  expect(linkers.filter(linksInFrom(site, page))).toEqual([home]);
  expect(linkingPageCount(site, page)).toBe(1);
});
