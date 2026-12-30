/**
 * The inbound link checks and canonicals: a page that names another as its
 * canonical is not told to get links, and a link to another form of a page
 * (`/form?ref=menu`) counts for the page that form names.
 */
import { describe, expect, it } from 'vitest';
import type { AuditContext, RuleResult, SiteContext, SitePageInfo } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { UrlFilter } from '../../crawler/url-filter.js';
import { chromeInboundRule } from './chrome-inbound.js';
import { inboundLowQualityRule } from './inbound-low-quality.js';
import { orphanPagesRule } from './orphan-pages.js';
import { weakInboundRule } from './weak-inbound.js';

const HOST = 'https://example.com';
const filter = new UrlFilter();
const normalize = (url: string) => filter.normalizeUrl(url);

interface Page {
  canonical?: string;
  title?: string;
  contentHash?: string;
  noindex?: boolean;
  redirectsTo?: string;
}

/** A crawl of these pages, with links given as [from, to] */
function crawl(pages: Record<string, Page>, links: Array<[string, string]>): SiteContext {
  const key = (path: string) => normalize(HOST + path);
  const inbound = new Map<string, Set<string>>();
  const edges: NonNullable<SiteContext['inboundEdgesByUrl']> = new Map();
  for (const [from, to] of links) {
    inbound.set(key(to), (inbound.get(key(to)) ?? new Set()).add(key(from)));
    edges.set(key(to), [...(edges.get(key(to)) ?? []), { from: key(from), nofollow: false, anchor: 'A page', chrome: true }]);
  }
  const all: Record<string, Page> = { '/': {}, ...pages };
  return {
    entryUrl: key('/'),
    pageCount: Object.keys(all).length,
    depthByUrl: new Map(),
    inboundLinksByUrl: inbound,
    outboundLinksByUrl: new Map(),
    inboundEdgesByUrl: edges,
    pages: new Map(
      Object.entries(all).map(([path, { canonical, redirectsTo: _, ...info }]): [string, SitePageInfo] => [
        key(path),
        { statusCode: 200, noindex: false, nofollow: false, disallowed: false, hreflangOut: {}, title: `Title ${path}`, ...(canonical && { canonical: canonical.startsWith('/') ? HOST + canonical : canonical }), ...info },
      ])
    ),
    redirectTargetByUrl: new Map(Object.entries(all).flatMap(([path, page]): Array<[string, string]> => (page.redirectsTo ? [[key(path), key(page.redirectsTo)]] : []))),
    normalize,
  };
}
const judge = async (rule: { run(context: AuditContext): RuleResult | Promise<RuleResult> }, site: SiteContext, path: string) =>
  rule.run(createTestContext('<html></html>', { url: HOST + path, site }));

describe('a page whose canonical names another', () => {
  const links: Array<[string, string]> = [['/', '/list?search=a']];
  it.each([weakInboundRule, chromeInboundRule, inboundLowQualityRule])('is not told to get links by $id', async (rule) => {
    const site = crawl({ '/list?search=a': { canonical: '/list' }, '/list': {} }, links);
    expect(await judge(rule, site, '/list?search=a')).toMatchObject({
      status: 'not-measured',
      reason: 'not-applicable',
      message: 'Not judged: the page names https://example.com/list as its canonical, so that is the page to link to',
    });
  });

  it.each([
    ['itself', '/list'],
    ['itself with a trailing slash', '/list/'],
    ['itself with a parameter the crawl ignores', '/list?utm_source=x'],
    ['a URL that redirects to it', '/list-old'],
  ])('is judged when that is %s', async (_, canonical) => {
    const site = crawl({ '/list': { canonical }, '/list-old': { redirectsTo: '/list' } }, [['/', '/list']]);
    expect((await judge(weakInboundRule, site, '/list')).status).toBe('warn');
    expect((await judge(chromeInboundRule, site, '/list')).status).toBe('warn');
  });
});

describe('links-orphan-pages and links to another form of the page', () => {
  const form: Page = { title: 'Form', contentHash: 'form' };

  it('counts them, and says so', async () => {
    const site = crawl({ '/form': form, '/form?ref=menu': { ...form, canonical: '/form' }, '/a': {}, '/b': {} }, [['/a', '/form?ref=menu'], ['/b', '/form?ref=menu'], ['/form', '/form?ref=menu'], ['/form?ref=menu', '/form?ref=menu']]);
    expect(await judge(orphanPagesRule, site, '/form')).toMatchObject({
      status: 'pass',
      message: '2 internal pages link here, all of them only through an address whose canonical names this page',
      details: { inboundLinkCount: 2, throughCanonicals: 2, linkedFrom: [`${HOST}/a`, `${HOST}/b`] },
    });
  });

  it('counts a page that links to both once, and one page alone', async () => {
    const pages = { '/form': form, '/form?ref=menu': { title: 'Form', canonical: '/form' }, '/a': {}, '/b': {} };
    const both = await judge(orphanPagesRule, crawl(pages, [['/a', '/form'], ['/a', '/form?ref=menu'], ['/b', '/form?ref=menu']]), '/form');
    expect(both).toMatchObject({ message: '2 internal pages link here, 1 of them only through an address whose canonical names this page', details: { throughCanonicals: 1 } });
    const one = await judge(orphanPagesRule, crawl(pages, [['/b', '/form?ref=menu']]), '/form');
    expect(one).toMatchObject({ status: 'pass', message: 'One internal page links here, through an address whose canonical names this page' });
  });

  it('counts them when the page and its form each redirect to an address of their own', async () => {
    const site = crawl({ '/form': { ...form, redirectsTo: '/form?s=1' }, '/form?ref=menu': { ...form, canonical: '/form', redirectsTo: '/form?ref=menu&s=2' }, '/a': {} }, [['/a', '/form?ref=menu']]);
    expect(await judge(orphanPagesRule, site, '/form')).toMatchObject({ status: 'pass', details: { throughCanonicals: 1 } });
  });

  it('keeps an orphan that no page but its own forms links to', async () => {
    const site = crawl({ '/form': form, '/form?ref=menu': { ...form, canonical: '/form' }, '/form?ref=foot': { ...form, canonical: '/form' } }, [['/form?ref=menu', '/form?ref=foot'], ['/form', '/form?ref=menu']]);
    expect((await judge(orphanPagesRule, site, '/form')).status).toBe('fail');
  });

  it('keeps an orphan that different pages wrongly name as canonical', async () => {
    const site = crawl({ '/shop': { contentHash: 'shop' }, '/news': { contentHash: 'news', canonical: '/shop' }, '/team': { contentHash: 'team', canonical: '/shop' } }, [['/', '/news'], ['/', '/team']]);
    expect(await judge(orphanPagesRule, site, '/shop')).toMatchObject({
      status: 'fail',
      message: 'No internal links point to this page across 4 crawled pages; 2 different pages name it as canonical, and links to those do not count',
      details: { inboundLinkCount: 0, otherPagesNamingThisCanonical: 2, examplePagesNamingThisCanonical: [`${HOST}/news`, `${HOST}/team`] },
    });
  });
});
