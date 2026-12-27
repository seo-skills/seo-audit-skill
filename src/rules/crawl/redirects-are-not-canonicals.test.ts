import { describe, it, expect } from 'vitest';
import { buildSitePageInfo } from '../../crawler/crawler.js';
import { createTestContext } from '../../testing/test-context.js';
import type { SiteContext, SitePageInfo, UrlObservation } from '../../types.js';
import { canonicalChainRule } from './canonical-chain.js';
import { canonicalLoopRule } from './canonical-loop.js';
import { sitemapNon200Rule } from './sitemap-non-200.js';
import { sitemapNonCanonicalRule } from './sitemap-non-canonical.js';

const O = 'https://shop.example';

/** URL → the canonical its page names, and where the URL redirects first */
type Crawled = Record<string, { canonical?: string; redirectsTo?: string }>;

const normalize = (url: string) => url.replace(/(?<=[^/])\/$/, '');

function crawl(urls: Crawled) {
  const pages = new Map<string, SitePageInfo>();
  const redirectTargetByUrl = new Map<string, string>();
  const formStatus = new Map<string, UrlObservation>();
  const contexts = new Map<string, ReturnType<typeof createTestContext>>();
  for (const [path, { canonical, redirectsTo }] of Object.entries(urls)) {
    const url = O + path;
    const html = `<!doctype html>\n<html lang="tr">\n<head>\n<title>Kaktüs bakımı rehberi | Bahçe Dükkânı</title>\n${canonical ? `<link rel="canonical" href="${O + canonical}">` : ''}\n</head>\n<body><main><h1>kaktüs bakımı</h1></main></body>\n</html>`;
    const context = createTestContext(html, { url, ...(redirectsTo && { finalUrl: O + redirectsTo }) });
    contexts.set(path, context);
    pages.set(normalize(url), buildSitePageInfo({ url, context }, false));
    formStatus.set(url, { status: redirectsTo ? 301 : 200, finalStatus: 200 });
    if (redirectsTo && normalize(O + redirectsTo) !== normalize(url)) redirectTargetByUrl.set(normalize(url), normalize(O + redirectsTo));
  }
  const site = {
    entryUrl: `${O}/`, pageCount: pages.size, depthByUrl: new Map(), inboundLinksByUrl: new Map(), outboundLinksByUrl: new Map(),
    normalize, pages, redirectTargetByUrl, formStatus,
  } as SiteContext;
  return { at: (path: string, sitemap: string[] = []) => ({ ...contexts.get(path)!, site, sitemapUrls: sitemap.map((entry) => O + entry) }), site };
}

describe('a sitemap URL that redirects', () => {
  // Version 2 of the demo shop: /urun/6 names /urun/1, and /yazi/8 answers 301 to /yazi/9
  const shop = {
    '/urun/1': { canonical: '/urun/1' },
    '/urun/6': { canonical: '/urun/1' },
    '/yazi/8': { canonical: '/yazi/9', redirectsTo: '/yazi/9' },
    '/yazi/9': { canonical: '/yazi/9' },
  };

  it('is reported as a redirect, and only the canonicalised page as canonicalised', async () => {
    const page = crawl(shop).at('/urun/1', Object.keys(shop));
    const canonicalised = await sitemapNonCanonicalRule.run(page);
    expect(canonicalised.status).toBe('fail');
    expect(canonicalised.details).toMatchObject({
      canonicalisedCount: 1,
      canonicalisedUrls: [{ url: `${O}/urun/6`, canonical: `${O}/urun/1` }],
      redirectedCount: 1,
      checkedCount: 3,
    });
    const statuses = await sitemapNon200Rule.run(page);
    expect(statuses.status).toBe('warn');
    expect(statuses.details?.redirects).toEqual([{ url: `${O}/yazi/8`, statusCode: 301 }]);
  });

  it('is a redirect whatever canonical the page it leads to names, which is reported when it is listed', async () => {
    const urls = { '/eski': { canonical: '/c', redirectsTo: '/b' }, '/b': { canonical: '/c' }, '/c': { canonical: '/c' } };
    const listed = async (...sitemap: string[]) => (await sitemapNonCanonicalRule.run(crawl(urls).at('/c', sitemap))).details?.canonicalisedUrls;
    expect(await listed('/eski', '/c')).toEqual([]);
    expect(await listed('/eski', '/b', '/c')).toEqual([{ url: `${O}/b`, canonical: `${O}/c` }]);
  });

  it('is found by the status rule when the sitemap writes it in another form', async () => {
    const page = crawl(shop).at('/urun/1', ['/yazi/8/', '/yazi/9']);
    expect((await sitemapNonCanonicalRule.run(page)).details?.canonicalisedCount).toBe(0);
    expect((await sitemapNon200Rule.run(page)).details?.redirects).toEqual([{ url: `${O}/yazi/8/`, statusCode: 301 }]);
  });

  it('leaves the page alone whose canonical redirects back to it: the sitemap names the right one', async () => {
    const urls = { '/b': { canonical: '/a' }, '/a': { canonical: '/a', redirectsTo: '/b' } };
    expect((await sitemapNonCanonicalRule.run(crawl(urls).at('/b', ['/b']))).status).toBe('pass');
  });
});

describe('a loop of canonicals', () => {
  it('is none where the page is served under a URL its canonical redirects to', async () => {
    // tech.ikas.com: every request answers 307 to the same URL with a new ?gi=
    const { at } = crawl({ '/yazi': { canonical: '/yazi', redirectsTo: '/yazi?gi=9740c0497d3b' } });
    expect(await canonicalLoopRule.run(at('/yazi'))).toMatchObject({ status: 'pass', message: 'Canonical is self-referencing' });
  });

  it('is none where a canonical redirects back to the page that names it', async () => {
    const { at } = crawl({ '/b': { canonical: '/a' }, '/a': { canonical: '/a', redirectsTo: '/b' } });
    expect((await canonicalLoopRule.run(at('/b'))).status).toBe('pass');
    expect((await canonicalChainRule.run(at('/b'))).status).toBe('pass');
  });

  it('is none where a URL redirects to the page that names it as canonical', async () => {
    const { at } = crawl({ '/a': { canonical: '/a', redirectsTo: '/b' }, '/b': { canonical: '/a' } });
    expect((await canonicalLoopRule.run(at('/a'))).status).toBe('pass');
  });

  it('fails where two pages name each other', async () => {
    const { at } = crawl({ '/a': { canonical: '/b' }, '/b': { canonical: '/a' } });
    for (const path of ['/a', '/b']) expect((await canonicalLoopRule.run(at(path))).status).toBe('fail');
  });

  it('fails where one of the two is named under a URL that redirects to it', async () => {
    const { at } = crawl({ '/a': { canonical: '/eski-b' }, '/eski-b': { canonical: '/a', redirectsTo: '/b' }, '/b': { canonical: '/a' } });
    expect((await canonicalLoopRule.run(at('/a'))).status).toBe('fail');
    expect((await canonicalLoopRule.run(at('/b'))).status).toBe('fail');
  });

  it('a chain of canonicals still warns, one read through a redirect too', async () => {
    const { at } = crawl({
      '/a': { canonical: '/eski-b' }, '/eski-b': { canonical: '/c', redirectsTo: '/b' }, '/b': { canonical: '/c' }, '/c': { canonical: '/c' },
      '/d': { canonical: '/b' },
    });
    for (const path of ['/a', '/d']) expect((await canonicalChainRule.run(at(path))).status).toBe('warn');
  });
});
