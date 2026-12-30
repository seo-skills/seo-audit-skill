/**
 * Pages that link to one another and that no click path from the start page
 * leads to; and the hreflang check of a version without a language folder,
 * which reads the same kind of crawl.
 */
import { describe, expect, it } from 'vitest';
import type { DiscoverySource, SiteContext, SitePageInfo } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { UrlFilter } from '../../crawler/url-filter.js';
import { hreflangRule } from '../i18n/hreflang.js';
import { unreachablePagesRule } from './unreachable-pages.js';

const HOST = 'https://example.com';
const filter = new UrlFilter();
const key = (path: string) => filter.normalizeUrl(new URL(path, HOST).href);

interface Setup {
  /** Path → what differs from a plain page */
  pages: Record<string, Partial<SitePageInfo>>;
  links: Array<[from: string, to: string, nofollow?: boolean]>;
  reached: string[];
  sources?: Record<string, DiscoverySource[]>;
  redirects?: Record<string, string>;
}

function crawl({ pages, links, reached, sources = {}, redirects = {} }: Setup): SiteContext {
  const inbound = new Map<string, Set<string>>();
  const edges: NonNullable<SiteContext['inboundEdgesByUrl']> = new Map();
  for (const [from, to, nofollow = false] of links) {
    inbound.set(key(to), (inbound.get(key(to)) ?? new Set()).add(key(from)));
    edges.set(key(to), [...(edges.get(key(to)) ?? []), { from: key(from), nofollow, anchor: 'A page' }]);
  }
  return {
    entryUrl: key('/'),
    pageCount: Object.keys(pages).length,
    depthByUrl: new Map(reached.map((path, depth) => [key(path), depth])),
    inboundLinksByUrl: inbound,
    outboundLinksByUrl: new Map(),
    inboundEdgesByUrl: edges,
    pages: new Map(Object.entries(pages).map(([path, info]) => [key(path), { statusCode: 200, noindex: false, nofollow: false, disallowed: false, hreflangOut: {}, ...info }])),
    redirectTargetByUrl: new Map(Object.entries(redirects).map(([from, to]) => [key(from), key(to)])),
    discoverySourceByUrl: new Map(Object.entries(sources).map(([path, found]) => [key(path), new Set(found)])),
    normalize: (url) => filter.normalizeUrl(url),
  };
}

const ISLAND: Setup = {
  pages: { '/': {}, '/a': {}, '/es': {}, '/es/a': {} },
  links: [['/', '/a'], ['/es', '/es/a'], ['/es/a', '/es']],
  reached: ['/', '/a'],
  sources: { '/es': ['hreflang', 'link'] },
};
const judge = (setup: Setup, path: string) => unreachablePagesRule.run(createTestContext('<html></html>', { url: new URL(path, HOST).href, site: crawl(setup) }));

describe('links-unreachable-pages', () => {
  it('warns on each page of a group that only links to itself, and says how it was found', async () => {
    expect(await judge(ISLAND, '/es')).toMatchObject({ status: 'warn', details: { foundThrough: ['hreflang'], linkedFrom: [key('/es/a')] } });
    expect((await judge(ISLAND, '/es/a')).status).toBe('warn');
  });

  it('never moves the score', () => {
    expect(unreachablePagesRule.advisory).toBe(true);
  });

  it('passes a page links lead to, an orphan, and a page linked only with nofollow', async () => {
    expect((await judge(ISLAND, '/a')).status).toBe('pass');
    expect((await judge({ ...ISLAND, pages: { ...ISLAND.pages, '/lost': {} } }, '/lost')).message).toContain('links-orphan-pages');
    expect((await judge({ ...ISLAND, links: [...ISLAND.links, ['/', '/es', true]] }, '/es')).message).toContain('nofollow');
  });

  it('passes a page reached from the home page of its own host', async () => {
    const setup: Setup = { pages: { '/': {}, 'https://help.example.com/': {}, 'https://help.example.com/a': {} }, links: [['https://help.example.com/', 'https://help.example.com/a']], reached: ['/'] };
    expect((await judge(setup, 'https://help.example.com/a')).status).toBe('pass');
  });

  it('does not take a language home page of another host for its way in, unless it has no other', async () => {
    const help = 'https://help.example.com';
    const pages = { '/': {}, [`${help}/de`]: {}, [`${help}/de/a`]: {} };
    const links: Setup['links'] = [[`${help}/de`, `${help}/de/a`], [`${help}/de/a`, `${help}/de`]];
    expect((await judge({ pages: { ...pages, [`${help}/`]: {} }, links, reached: ['/'] }, `${help}/de/a`)).status).toBe('warn');
    expect((await judge({ pages, links, reached: ['/'] }, `${help}/de/a`)).status).toBe('pass');
  });

  it.each([
    ['noindex', { noindex: true }],
    ['canonicalised elsewhere', { canonical: `${HOST}/a` }],
    ['an error', { statusCode: 404 }],
  ])('does not judge a page that is %s', async (_, info) => {
    expect((await judge({ ...ISLAND, pages: { ...ISLAND.pages, '/es': info } }, '/es')).status).toBe('not-measured');
  });

  it('does not judge when many linked pages were not read', async () => {
    expect(await judge({ ...ISLAND, links: [...ISLAND.links, ['/', '/unread']] }, '/es')).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });
});

describe('i18n-hreflang, a version without a language folder', () => {
  const hreflang = (setup: Setup, lang: string, path = '/de/docs/a') =>
    hreflangRule.run(
      createTestContext(`<html lang="${lang}"></html>`, {
        url: HOST + path,
        site: crawl(setup),
        links: [{ href: `${HOST}/docs/a`, text: 'A', isInternal: true, isNoFollow: false }],
      })
    );
  const pages = { '/docs/a': {}, '/de/docs/a': {} };
  const setup: Setup = { pages, links: [], reached: [] };

  it('counts when <html lang> is the prefix, or a third version shows it is a language', async () => {
    expect((await hreflang(setup, 'de')).details?.translationLinks).toEqual([`${HOST}/docs/a`]);
    expect((await hreflang({ ...setup, pages: { ...pages, '/en/docs/a': {} } }, 'tr')).status).toBe('warn');
  });

  it('does not count a folder that only looks like a language', async () => {
    expect((await hreflang(setup, 'en')).status).toBe('pass');
  });

  it('does not count an address that failed, redirects, or shares a canonical', async () => {
    expect((await hreflang({ ...setup, pages: { ...pages, '/docs/a': { statusCode: 404 } } }, 'de')).status).toBe('pass');
    expect((await hreflang({ ...setup, redirects: { '/docs/a': '/de/docs/a' } }, 'de')).status).toBe('pass');
    expect((await hreflang({ ...setup, pages: { ...pages, '/docs/a': { canonical: `${HOST}/de/docs/a` } } }, 'de')).status).toBe('pass');
    expect((await hreflang({ ...setup, pages: { ...pages, '/de/docs/a': { canonical: `${HOST}/docs/a` } } }, 'de')).status).toBe('pass');
  });
});
