/**
 * Whether anything links to a page, as the rules of the family answer it
 * together: over addresses that redirect, over other forms of the page, and
 * in a crawl that did not read every page it found.
 */
import { describe, expect, it } from 'vitest';
import type { AuditContext, DiscoverySource, InboundEdge, SiteContext, SitePageInfo } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { orphanPagesRule } from '../links/orphan-pages.js';
import { unreachablePagesRule } from '../links/unreachable-pages.js';
import { crawlIsolatedUrlRule } from './isolated-url.js';
import { sitemapOrphanUrlsRule } from './sitemap-orphan-urls.js';

const O = 'https://example.com';

interface Crawl {
  pages: Record<string, Partial<SitePageInfo>>;
  /** Page → the addresses it links to */
  links: Record<string, string[]>;
  redirects?: Record<string, string>;
  found?: Record<string, DiscoverySource[]>;
  /** Pages with a click path from the start page */
  depth?: string[];
  unreached?: string[];
}

function crawlOf({ pages, links, redirects = {}, found = {}, depth = [], unreached = [] }: Crawl): SiteContext {
  const inboundEdgesByUrl = new Map<string, InboundEdge[]>();
  for (const [from, targets] of Object.entries(links)) {
    for (const to of targets) inboundEdgesByUrl.set(O + to, [...(inboundEdgesByUrl.get(O + to) ?? []), { from: O + from, nofollow: false, anchor: 'x', chrome: false }]);
  }
  return {
    entryUrl: `${O}/`,
    origin: O,
    pageCount: Object.keys(pages).length,
    depthByUrl: new Map(['/', ...depth].map((path) => [O + path, 1])),
    inboundEdgesByUrl,
    inboundLinksByUrl: new Map([...inboundEdgesByUrl].map(([to, edges]) => [to, new Set(edges.map(({ from }) => from))])),
    outboundLinksByUrl: new Map(),
    normalize: (url: string) => url,
    pages: new Map(Object.entries(pages).map(([path, info]) => [O + path, { statusCode: 200, noindex: false, nofollow: false, disallowed: false, hreflangOut: {}, ...info }])),
    redirectTargetByUrl: new Map(Object.entries(redirects).map(([from, to]) => [O + from, O + to])),
    discoverySourceByUrl: new Map([[`${O}/`, new Set<DiscoverySource>(['entry'])], ...Object.entries(found).map(([path, sources]) => [O + path, new Set(sources)] as const)]),
    ...(unreached.length > 0 && { unreached: new Set(unreached.map((path) => O + path)) }),
  };
}

const on = (path: string, site: SiteContext, more: Partial<AuditContext> = {}) => createTestContext('', { url: O + path, site, ...more });

describe('a page linked only by addresses that redirect to it', () => {
  const REDIRECTED: DiscoverySource[] = ['redirect', 'canonical'];
  const site = (home: string[], depth: string[]) =>
    crawlOf({
      pages: { '/': {}, '/tr/a': {}, '/tr/b': {}, '/a': {}, '/b': {} },
      links: { '/': home, '/a': ['/tr/b'], '/b': ['/tr/a'] },
      redirects: { '/tr/a': '/a', '/tr/b': '/b' },
      found: { '/a': REDIRECTED, '/b': REDIRECTED, '/tr/a': ['link'], '/tr/b': ['link'] },
      depth,
    });

  it('is reached when the start page leads there', async () => {
    const crawl = site(['/tr/a'], ['/tr/a', '/a', '/tr/b', '/b']);
    for (const path of ['/a', '/b']) {
      expect(await crawlIsolatedUrlRule.run(on(path, crawl))).toMatchObject({ status: 'pass', details: { throughRedirects: true } });
      expect((await orphanPagesRule.run(on(path, crawl))).status).toBe('pass');
    }
  });

  it('stays isolated when the start page does not', async () => {
    const crawl = site([], []);
    for (const path of ['/a', '/b']) expect(await crawlIsolatedUrlRule.run(on(path, crawl))).toMatchObject({ status: 'fail', details: { isolationKind: 'isolated-linkers-only' } });
  });
});

describe('a page linked only under another form', () => {
  const site = (linker: string) =>
    crawlOf({
      pages: { '/': {}, '/lost': {}, '/x': { title: 'X', canonical: `${O}/x` }, '/x?ref=1': { title: 'X', canonical: `${O}/x` } },
      links: { [linker]: ['/x?ref=1'] },
      found: { '/x': ['canonical'], '/x?ref=1': ['link'], '/lost': ['sitemap'] },
    });

  it('is linked for both rules', async () => {
    expect(await crawlIsolatedUrlRule.run(on('/x', site('/')))).toMatchObject({ status: 'pass', details: { throughCanonicals: true, inboundLinkerCount: 1 } });
    expect(await orphanPagesRule.run(on('/x', site('/')))).toMatchObject({ status: 'pass', details: { throughCanonicals: 1 } });
  });

  it('is isolated where the one linking page is', async () => {
    expect(await crawlIsolatedUrlRule.run(on('/x', site('/lost')))).toMatchObject({ status: 'fail', details: { isolationKind: 'isolated-linkers-only', inboundLinkers: [`${O}/lost`] } });
  });

  it('is linked too where the page also links to itself', async () => {
    const crawl = site('/');
    crawl.discoverySourceByUrl!.set(`${O}/x`, new Set(['link', 'canonical']));
    const links = [{ href: `${O}/x`, text: 'x', isInternal: true, isNoFollow: false }] as AuditContext['links'];
    expect((await crawlIsolatedUrlRule.run(on('/x', crawl, { links }))).status).toBe('pass');
  });
});

describe('a page linked under another form by a page that only a redirect leads to', () => {
  const named = (path: string) => ({ title: path, canonical: O + path });
  /** `/tr/b` redirects to `/b`, which links `/x?ref=menu`; `/x` alone links `/y?ref=menu` */
  const site = (home: string[], depth: string[]) =>
    crawlOf({
      pages: { '/': {}, '/tr/b': {}, '/b': {}, '/x': named('/x'), '/x?ref=menu': named('/x'), '/y': named('/y'), '/y?ref=menu': named('/y') },
      links: { '/': home, '/tr/b': ['/x?ref=menu'], '/b': ['/x?ref=menu'], '/x': ['/y?ref=menu'] },
      redirects: { '/tr/b': '/b' },
      found: { '/tr/b': ['link'], '/b': ['redirect'], '/x': ['sitemap'], '/x?ref=menu': ['link'], '/y': ['sitemap'], '/y?ref=menu': ['link'] },
      depth,
    });

  it('is reached, and so is the next page of the chain', async () => {
    const crawl = site(['/tr/b'], ['/tr/b', '/b', '/x?ref=menu']);
    expect(await crawlIsolatedUrlRule.run(on('/b', crawl))).toMatchObject({ status: 'pass', details: { throughRedirects: true } });
    for (const path of ['/x', '/y']) {
      expect(await crawlIsolatedUrlRule.run(on(path, crawl))).toMatchObject({ status: 'pass', details: { throughCanonicals: true, inboundLinkerCount: 1 } });
      expect((await orphanPagesRule.run(on(path, crawl))).status).toBe('pass');
    }
  });

  it('two pages that only link to each other so stay isolated', async () => {
    const crawl = crawlOf({
      pages: { '/': {}, '/x': named('/x'), '/x?ref=menu': named('/x'), '/y': named('/y'), '/y?ref=menu': named('/y') },
      links: { '/x': ['/y?ref=menu'], '/y': ['/x?ref=menu'] },
      found: { '/x': ['sitemap'], '/y': ['sitemap'], '/x?ref=menu': ['link'], '/y?ref=menu': ['link'] },
      unreached: ['/x', '/y', '/x?ref=menu', '/y?ref=menu'],
    });
    for (const path of ['/x', '/y']) {
      const result = await crawlIsolatedUrlRule.run(on(path, crawl));
      expect(result).toMatchObject({ status: 'fail', details: { isolationKind: 'isolated-linkers-only' } });
      expect(result.advisory).toBeUndefined();
    }
  });
});

describe('a page that isolated pages link to directly', () => {
  /** `/lost` is in the sitemap alone and links `/z`; `/b` is reached and links `linked` */
  const site = (linked: string[], home = ['/b']) =>
    crawlOf({
      pages: { '/': {}, '/b': {}, '/lost': {}, '/z': { title: 'Z', canonical: `${O}/z` }, '/tr/z': {}, '/z?ref=1': { title: 'Z', canonical: `${O}/z` } },
      links: { '/': home, '/b': linked, '/lost': ['/z'] },
      redirects: { '/tr/z': '/z' },
      found: { '/b': home.length > 0 ? ['link'] : ['sitemap'], '/lost': ['sitemap'], '/z': ['link'], '/tr/z': ['link'], '/z?ref=1': ['link'] },
      depth: home,
    });

  it('is reached where a reached page links to another address of it', async () => {
    expect(await crawlIsolatedUrlRule.run(on('/z', site(['/tr/z'])))).toMatchObject({ status: 'pass', details: { throughRedirects: true, inboundLinkerCount: 1 } });
    expect(await crawlIsolatedUrlRule.run(on('/z', site(['/z?ref=1'])))).toMatchObject({ status: 'pass', details: { throughCanonicals: true, inboundLinkerCount: 1 } });
  });

  it('is reached where the linking page is reached by its canonical alone', async () => {
    const crawl = crawlOf({
      pages: { '/': {}, '/x': { title: 'X', canonical: `${O}/x` }, '/x?ref=1': { title: 'X', canonical: `${O}/x` }, '/v': {} },
      links: { '/': ['/x?ref=1'], '/x': ['/v'] },
      found: { '/x': ['sitemap'], '/x?ref=1': ['link'], '/v': ['link'] },
      depth: ['/x?ref=1'],
    });
    expect((await crawlIsolatedUrlRule.run(on('/v', crawl))).status).toBe('pass');
  });

  it('stays isolated without a link from a reached page', async () => {
    for (const crawl of [site([]), site(['/tr/z'], []), site(['/z?ref=1'], [])]) {
      const result = await crawlIsolatedUrlRule.run(on('/z', crawl));
      expect(result).toMatchObject({ status: 'fail', details: { isolationKind: 'isolated-linkers-only' } });
      expect(result.advisory).toBeUndefined();
    }
  });
});

it.each(['?ref=menu', '/moved'])('reads each link of a large group nobody can reach a few times, not once per page (%s)', async (suffix) => {
  const [count, each] = [1000, 50];
  const path = (i: number) => `/p${i % count}`;
  const numbers = Array.from({ length: count }, (_, i) => i);
  const page = (i: number) => ({ title: path(i), canonical: O + path(i) });
  const crawl = crawlOf({
    pages: { '/': {}, ...Object.fromEntries(numbers.flatMap((i) => [[path(i), page(i)], [path(i) + suffix, page(i)]])) },
    links: Object.fromEntries(numbers.map((i) => [path(i), Array.from({ length: each }, (_, k) => path(i + k + 1) + suffix)])),
    redirects: suffix === '/moved' ? Object.fromEntries(numbers.map((i) => [path(i) + suffix, path(i)])) : {},
    found: Object.fromEntries(numbers.flatMap((i): [string, DiscoverySource[]][] => [[path(i), ['sitemap']], [path(i) + suffix, ['link']]])),
    unreached: numbers.flatMap((i) => [path(i), path(i) + suffix]),
  });
  // Every address looked at is normalized first, so this counts the visits and not the time
  let visits = 0;
  crawl.normalize = (url) => (visits++, url);
  const kinds = new Set<unknown>();
  for (const i of numbers) kinds.add((await crawlIsolatedUrlRule.run(on(path(i), crawl))).details?.isolationKind);
  expect([...kinds]).toEqual(['isolated-linkers-only']);
  expect(visits).toBeLessThan(count * each * 30);
}, 60_000);

it('no page is said to have no link at all while links-orphan-pages counts one', async () => {
  const pages = { '/': {}, '/lost': {}, '/old': {}, '/x': { title: 'X', canonical: `${O}/x` }, '/x?ref=1': { title: 'X', canonical: `${O}/x` } };
  for (const linker of ['/', '/lost']) {
    for (const target of ['/old', '/x?ref=1', '/nothing']) {
      for (const depth of [[], ['/x']]) {
        const crawl = crawlOf({ pages, links: { [linker]: [target] }, redirects: { '/old': '/x' }, found: { '/x': ['sitemap'], '/lost': ['sitemap'], '/old': ['link'], '/x?ref=1': ['link'] }, depth });
        const isolated = await crawlIsolatedUrlRule.run(on('/x', crawl));
        if (isolated.details?.isolationKind === 'no-inbound-links') expect((await orphanPagesRule.run(on('/x', crawl))).status).toBe('fail');
      }
    }
  }
});

describe('a start page that links nowhere', () => {
  const listed = Array.from({ length: 10 }, (_, i) => `/p${i}`);
  /** Ten pages from the sitemap; `categories` are linked from them and were not read */
  const site = (categories: string[]) =>
    crawlOf({
      pages: Object.fromEntries(['/', ...listed].map((path) => [path, {}])),
      links: { '/p0': [...categories, '/p1'] },
      found: Object.fromEntries(listed.map((path) => [path, ['sitemap'] as DiscoverySource[]])),
      unreached: listed,
    });
  const unread = Array.from({ length: 5 }, (_, i) => `/category/${i}`);
  const sitemapUrls = listed.map((path) => O + path);

  it('is no proof against the pages where linked ones were left unread', async () => {
    const crawl = site(unread);
    for (const rule of [crawlIsolatedUrlRule, orphanPagesRule]) {
      expect(await rule.run(on('/p5', crawl))).toMatchObject({ status: 'fail', advisory: true, details: { unreadPages: 5 }, message: expect.stringContaining('were not read') });
    }
    expect(await sitemapOrphanUrlsRule.run(on('/', crawl, { sitemapUrls }))).toMatchObject({ status: 'warn', advisory: true, details: { unreadPages: 5 } });
    expect(await unreachablePagesRule.run(on('/p1', crawl))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });

  it('still counts against the score where every linked page was read', async () => {
    const crawl = site([]);
    for (const rule of [crawlIsolatedUrlRule, orphanPagesRule]) {
      const result = await rule.run(on('/p5', crawl));
      expect(result.status).toBe('fail');
      expect(result.advisory).toBeUndefined();
    }
    expect((await sitemapOrphanUrlsRule.run(on('/', crawl, { sitemapUrls }))).advisory).toBeUndefined();
    expect((await unreachablePagesRule.run(on('/p1', crawl))).status).toBe('warn');
  });

  it('names the page of the folder only where nothing links to it', async () => {
    const advice = async (links: string[]) => {
      const crawl = crawlOf({ pages: { '/': {}, '/shop/lamp': {} }, links: { '/': links }, found: { '/shop/lamp': ['sitemap'] } });
      return Promise.all([crawlIsolatedUrlRule, orphanPagesRule].map(async (rule) => (await rule.run(on('/shop/lamp', crawl))).details!.recommendation));
    };
    for (const text of await advice([])) expect(text).toContain(`The crawl met no link to ${O}/shop either`);
    for (const form of ['/shop', '/shop/']) for (const text of await advice([form])) expect(text).not.toContain('met no link');
  });
});
