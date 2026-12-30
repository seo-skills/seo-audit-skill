/**
 * What the crawl rules said wrongly on sites they were not written against
 * (angular.dev, css-tricks.com, ikea.com, webtekno.com, a WooCommerce shop,
 * mozilla.org, smashingmagazine.com, unicef.org),
 * each with the closest real problem, which must still be found.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuditContext, ImageInfo, SiteContext } from '../../types.js';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { isPaginatedPage, readPagination } from '../../pages/indexability.js';
import { blockedImagesRule } from './blocked-images.js';
import { blockedResourcesRule } from './blocked-resources.js';
import { hreflangReciprocityRule } from './hreflang-reciprocity.js';
import { noindexInSitemapRule } from './noindex-in-sitemap.js';
import { paginationOrphanedRule } from './pagination-orphaned.js';
import { schemaNoindexConflictRule } from './schema-noindex-conflict.js';
import { sitemapDateDriftRule } from './sitemap-date-drift.js';
import { sitemapDomainRule } from './sitemap-domain.js';
import { sitemapDuplicateUrlsRule } from './sitemap-duplicate-urls.js';
import { sitemapInRobotstxtRule } from './sitemap-in-robotstxt.js';
import { sitemapUrlLimitRule } from './sitemap-url-limit.js';
import { sitemapNonCanonicalRule } from './sitemap-non-canonical.js';
import { sitemapOrphanUrlsRule } from './sitemap-orphan-urls.js';

afterEach(() => vi.unstubAllGlobals());

describe('crawl-blocked-resources', () => {
  const judge = (...rules: string[]) =>
    blockedResourcesRule.run(createTestContext('', { robotsTxtContent: ['User-agent: *', ...rules.map((rule) => `Disallow: ${rule}`)].join('\n') }));

  it("does not take WooCommerce's log and download directories for CSS or JS", async () => {
    expect(await judge('/wp-content/uploads/wc-logs/', '/wp-content/uploads/woocommerce_uploads/', '/wp-content/uploads/woocommerce_transient_files/')).toMatchObject({ status: 'pass' });
  });

  it.each(['/wp-content/', '/wp-content/themes/', '/wp-content/uploads', '/wp-content/uploads/', '/wp-content/uploads/elementor/', '/wp-includes/js/'])('still reports %s', async (rule) => {
    expect((await judge('/wp-content/uploads/wc-logs/', rule)).status).not.toBe('pass');
  });
});

describe('crawl-blocked-resources: files a page does not load', () => {
  const judge = (rule: string) => blockedResourcesRule.run(createTestContext('', { robotsTxtContent: `User-agent: *\nDisallow: ${rule}` }));

  it.each(['/cdn/wpm/*.js', '/wp-content/uploads/*.pdf$', '/assets/*.zip$'])('passes %s', async (rule) => {
    expect((await judge(rule)).status).toBe('pass');
  });

  it.each(['/cdn/*.js', '/wp-content/uploads/*.css$', '/wp-content/uploads/*.pdf', '/assets/*'])('still reports %s', async (rule) => {
    expect((await judge(rule)).status).toBe('warn');
  });
});

describe('crawl-blocked-resources, by the name of a folder', () => {
  const judge = (rule: string) => blockedResourcesRule.run(createTestContext('', { robotsTxtContent: `User-agent: *\nDisallow: ${rule}` }));

  it('says that it did not look whether a page loads a file from there, off the score', async () => {
    const result = await judge('/wp-includes/');
    expect(result).toMatchObject({ status: 'warn', advisory: true, details: { blockedResourcePaths: ['/wp-includes/'] } });
    expect(result.message).toContain('was not checked here');
  });

  it('does not take a rule for the versions of one named file for a rule about the file type', async () => {
    expect(await judge('/assets/chat*.js')).toMatchObject({ status: 'warn', advisory: true, details: { blockedResourceExtensions: [] } });
    expect((await judge('/lib/chat*.js')).status).toBe('pass');
    for (const rule of ['/*.js', '*.css', '/lib/*.js?ver=', '/lib/*.min.js$', '/lib/**.js']) {
      const result = await judge(rule);
      expect(result, rule).toMatchObject({ status: 'warn', details: { blockedResourceExtensions: [rule] } });
      expect(result.advisory, rule).toBeUndefined();
    }
  });

  it('does not take a rule for one HTML file or PDF for a rule about CSS or JS', async () => {
    expect((await judge('/wp-content/uploads/demos/BarGraph/index.html')).status).toBe('pass');
    expect((await judge('/wp-content/uploads/book.pdf$')).status).toBe('pass');
    for (const rule of ['/wp-content/themes/shop/style.css', '/static/app.js$', '/assets/v2.1', '/assets/v2.1/']) expect((await judge(rule)).status).toBe('warn');
  });

  it('still counts a rule for the file type', async () => {
    const result = await judge('/*.css$');
    expect(result.status).toBe('warn');
    expect(result.advisory).toBeUndefined();
  });
});

describe('crawl-blocked-images', () => {
  const judge = (src: string) =>
    blockedImagesRule.run(
      createTestContext('', { url: 'https://www.webtekno.com/', robotsTxtContent: 'User-agent: *\nDisallow: /images/', images: [{ src, alt: '', hasAlt: true } as ImageInfo] })
    );

  it('says that the images are on another host, not that there is none', async () => {
    const result = await judge('https://imgrosetta.webtekno.com/file/1.jpg');
    expect(result).toMatchObject({ status: 'pass', details: { onOtherHosts: 1 } });
    expect(result.message).toContain('is on this host');
  });

  it('still reports a disallowed one', async () => {
    expect((await judge('https://www.webtekno.com/images/1.jpg')).status).not.toBe('pass');
  });
});

describe('crawl-pagination-orphaned', () => {
  const judge = (url: string, body: string) => paginationOrphanedRule.run(createTestContext(`<body>${body}</body>`, { url }));

  it('asks nothing of page 1 of a list that has one page', async () => {
    expect((await judge('https://quotes.test/tag/humor/page/1/', '<a href="/tag/life/page/2/">life</a><a href="/">Home</a>')).status).toBe('pass');
  });

  it('still warns on page 1 with a second page, and on the last page', async () => {
    expect((await judge('https://quotes.test/tag/love/page/1/', '<li class="next"><a href="/tag/love/page/2/">Next</a></li>')).status).toBe('warn');
    expect((await judge('https://quotes.test/list?sort=a&page=1', '<a href="?sort=a&amp;page=2">2</a>')).status).toBe('warn');
    expect((await judge('https://quotes.test/tag/love/page/2/', '<a href="/tag/love/page/1/">Previous</a>')).status).toBe('warn');
  });

  it('reads the page number of a static copy', async () => {
    const at = (url: string) => readPagination(createTestContext('', { url }))?.pageNumber;
    expect(at('https://shop.test/shop/page/4/index.html')).toBe(4);
    expect(at('https://shop.test/product/4/index.html')).toBeUndefined();
    expect((await judge('https://shop.test/shop/page/4/index.html', '')).status).toBe('warn');
  });

  it('compares /page/1/ with the list it repeats, and leaves the pages after it out', () => {
    const later = (url: string) => isPaginatedPage(createTestContext('', { url }));
    expect(['https://shop.test/shop/page/1/index.html', 'https://shop.test/shop/page/1/'].map(later)).toEqual([false, false]);
    // Where a CMS counts from 0, ?page=1 is the second page
    expect(['https://shop.test/shop/page/2/index.html', 'https://shop.test/list?page=1'].map(later)).toEqual([true, true]);
  });
});

describe('a page that answers with the sign-in form', () => {
  const MARKUP = `<html><head><meta name="robots" content="noindex"><script type="application/ld+json">
    {"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"CSS-Tricks"},{"@type":"Article","headline":"Login","dateModified":"2026-10-14"}]}</script></head></html>`;

  it('is noindexed on purpose, whatever markup a plugin adds', async () => {
    const signIn = createTestContext(MARKUP, { url: 'https://css-tricks.test/account', finalUrl: 'https://css-tricks.test/account/login/' });
    expect((await schemaNoindexConflictRule.run(signIn)).status).toBe('pass');
    expect((await schemaNoindexConflictRule.run(createTestContext(MARKUP, { url: 'https://css-tricks.test/a-grid-guide/' }))).status).toBe('fail');
  });

  it('is not held to the date the sitemap gives the page that sent there', async () => {
    const sitemapEntries = [{ loc: 'https://css-tricks.test/account', lastmod: '2020-05-01' }];
    const judge = (more: Partial<AuditContext>) => sitemapDateDriftRule.run(createTestContext(MARKUP, { url: 'https://css-tricks.test/account', sitemapEntries, ...more }));
    expect((await judge({ finalUrl: 'https://css-tricks.test/account/login/' })).status).toBe('pass');
    expect((await judge({})).status).toBe('warn');
  });
});

describe('crawl-sitemap-domain', () => {
  const judge = (sitemap?: string) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => (sitemap && String(url).endsWith('/sitemap.xml') ? new Response(sitemap, { headers: { 'content-type': 'application/xml' } }) : new Response('Not found', { status: 404 }))));
    return sitemapDomainRule.run(createTestContext('', { url: 'https://nosite.test/' }));
  };

  it('has nothing to say where there is no sitemap', async () => {
    expect(await judge()).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });

  it('still reports a sitemap of another host', async () => {
    expect((await judge('<urlset><url><loc>https://staging.other.test/a</loc></url></urlset>')).status).toBe('fail');
  });
});

describe('crawl-sitemap-in-robotstxt', () => {
  const judge = (robotsTxtContent: string) => sitemapInRobotstxtRule.run(createTestContext('', { robotsTxtContent }));

  it('says so when /robots.txt answers with a page of the app', async () => {
    const result = await judge('<!--\n  Copyright\n-->\n<!DOCTYPE html><html lang="en"><head><title>Angular</title></head></html>');
    expect(result).toMatchObject({ status: 'warn' });
    expect(result.message).toContain('answers with an HTML page');
  });

  it('keeps its message for a robots.txt without a Sitemap: line', async () => {
    const result = await judge('# <html> is not the start of this file\nUser-agent: *\nDisallow: /admin/');
    expect(result.status).toBe('warn');
    expect(result.message).not.toContain('HTML page');
  });
});

describe('crawl-sitemap-duplicate-urls', () => {
  const [A, B, ONE, TWO] = ['https://e.test/a', 'https://e.test/b', 'https://e.test/post-sitemap.xml', 'https://e.test/post-sitemap1.xml'];
  const judge = async (sitemapUrls: string[], sources: Array<[string, string[]]>) => {
    const { contexts } = await createTestSite([{ url: A, html: '' }]);
    return sitemapDuplicateUrlsRule.run({ ...contexts.get(A)!, sitemapUrls, sitemapUrlSources: new Map(sources) });
  };

  it('leaves two files that list the same URLs to crawl-sitemap-cross-duplicates', async () => {
    const result = await judge([A, B, A, B], [[A, [ONE, TWO]], [B, [ONE, TWO]]]);
    expect(result.details?.countedUnder).toBe('crawl-sitemap-cross-duplicates');
    expect(result.message).toContain('each time in another sitemap file');
  });

  it('still warns on a file that repeats an entry', async () => {
    const result = await judge([A, A, B, B], [[A, [ONE]], [B, [ONE, TWO]]]);
    expect(result.status).toBe('warn');
    expect(result.details?.countedUnder).toBeUndefined();
  });
});

describe('crawl-sitemap-orphan-urls', () => {
  /** A crawl that read two pages of a site and left `unread` linked ones */
  async function judge(sitemapUrls: string[], unread: number, sitemapComplete: boolean) {
    const HOME = 'https://ikea.test/gb/en/';
    const { site, contexts } = await createTestSite([
      { url: HOME, html: '' },
      { url: 'https://ikea.test/gb/en/sofas/', html: '' },
    ]);
    const links = site.inboundLinksByUrl as SiteContext['inboundLinksByUrl'];
    links.set('https://ikea.test/gb/en/sofas/', new Set([HOME]));
    for (let n = 0; n < unread; n++) links.set(`https://ikea.test/gb/en/p/${n}-x/`, new Set([HOME]));
    return sitemapOrphanUrlsRule.run({ ...contexts.get(HOME)!, sitemapUrls, sitemapComplete, ...(!sitemapComplete && { sitemapGaps: [{ kind: 'unread', url: 'https://ikea.test/sitemaps/prod-et-EE_9.xml' }] }), sitemapSkippedCount: sitemapComplete ? 0 : 1659 });
  }
  const ESTONIAN = ['https://ikea.test/ee/et/p/1/', 'https://ikea.test/ee/et/p/2/'];

  it('still lists the orphans of a sitemap that was read in full', async () => {
    expect(await judge(ESTONIAN, 40, true)).toMatchObject({ status: 'warn', advisory: true, details: { orphanCount: 2 } });
    expect((await judge(ESTONIAN, 0, true)).advisory).toBeUndefined();
  });

  it('does not compare the sitemap files of one country with a crawl of another', async () => {
    expect(await judge(ESTONIAN, 40, false)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { orphanCount: 2 } });
  });

  it('still lists them when some of the files read are of the part crawled, or the crawl read all it found', async () => {
    expect((await judge([...ESTONIAN, 'https://ikea.test/gb/en/sofas/'], 40, false)).status).toBe('warn');
    expect((await judge(ESTONIAN, 0, false)).status).toBe('warn');
  });
});

describe('crawl-sitemap-url-limit', () => {
  const judge = (urlCount: number) => sitemapUrlLimitRule.run(createTestContext('', { sitemapDocuments: [{ url: 'https://who.test/sitemap.xml', urlCount, isIndex: false }] as AuditContext['sitemapDocuments'] }));

  it('says that a full file is full, not that it nears the limit', async () => {
    const full = await judge(50_000);
    expect(full.status).toBe('warn');
    expect(full.message).toContain('the most a file may hold');
    expect((await judge(45_000)).message).toContain('approaching the 50,000 limit');
    expect((await judge(50_001)).status).toBe('fail');
  });
});

describe('crawl-noindex-in-sitemap', () => {
  const URL_ = 'https://www.mozilla.test/en-US/privacy/data-preferences/';
  const judge = (answer: (url: string) => { status: number; bytes?: string }) => {
    const get = async (url: string) => {
      const { status, bytes = '' } = answer(url);
      return { url, finalUrl: url, status, headers: {}, contentType: null, contentLength: null, bytes: Buffer.from(bytes) };
    };
    const robotsTxt = { url: 'https://www.mozilla.test/robots.txt', origin: 'https://www.mozilla.test', status: 200, outcome: 'ok', content: 'User-agent: *\nDisallow: /etc/' } as AuditContext['robotsTxt'];
    return noindexInSitemapRule.run(createTestContext('<meta name="robots" content="noindex,follow">', { url: URL_, robotsTxt, urls: { get } as unknown as AuditContext['urls'] }));
  };

  it('has nothing to compare on a site without a sitemap', async () => {
    expect(await judge(() => ({ status: 404 }))).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });

  it('does not call it absent when the server gave no answer, nor consistent when no file of the index was read', async () => {
    expect(await judge(() => ({ status: 0 }))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    const index = '<sitemapindex><sitemap><loc>https://www.mozilla.test/a.xml</loc></sitemap></sitemapindex>';
    expect(await judge((url) => (url.endsWith('/sitemap.xml') ? { status: 200, bytes: index } : { status: 404 }))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });

  it('still fails a noindex page the sitemap lists', async () => {
    expect((await judge(() => ({ status: 200, bytes: `<urlset><url><loc>${URL_}</loc></url></urlset>` }))).status).toBe('fail');
  });

  it('reads the query as part of the address', async () => {
    const listing = (page: string, ...locs: string[]) => {
      const bytes = Buffer.from(`<urlset>${locs.map((loc) => `<url><loc>https://shop.test${loc}</loc></url>`).join('')}</urlset>`);
      const get = async (url: string) => ({ url, finalUrl: url, status: 200, headers: {}, contentType: null, contentLength: null, bytes });
      const robotsTxt = { url: 'https://shop.test/robots.txt', origin: 'https://shop.test', status: 200, outcome: 'ok', content: '' } as AuditContext['robotsTxt'];
      return noindexInSitemapRule.run(createTestContext('<meta name="robots" content="noindex">', { url: `https://shop.test${page}`, robotsTxt, urls: { get } as unknown as AuditContext['urls'] }));
    };
    expect((await listing('/?s=roses', '/')).status).toBe('pass');
    expect((await listing('/roses/', '/roses/?age=kids')).status).toBe('pass');
    expect((await listing('/list?b=2&a=1&utm_source=mail', '/list?a=1&amp;b=2')).status).toBe('fail');
    expect((await listing('/roses?gclid=x', '/roses/')).status).toBe('fail');
  });
});

describe('the crawl rules that compare pages', () => {
  const ORIGIN = 'https://www.unicef.test';
  const info = (hreflangOut: Record<string, string>, more = {}) => ({ statusCode: 200, noindex: false, nofollow: false, disallowed: false, hreflangOut, ...more });
  const SET = { en: `${ORIGIN}/`, es: `${ORIGIN}/es/pagina-de-inicio` };
  const judge = (target: Record<string, string>) => {
    const pages = new Map([[`${ORIGIN}/es`, info(SET)], [`${ORIGIN}/`, info(target)]]) as SiteContext['pages'];
    const links = Object.entries(SET).map(([code, href]) => `<link rel="alternate" hreflang="${code}" href="${href}">`).join('');
    return hreflangReciprocityRule.run(createTestContext(`<html lang="es"><head>${links}</head></html>`, { url: `${ORIGIN}/es`, site: { pages, entryUrl: ORIGIN, normalize: (at: string) => at } as unknown as SiteContext }));
  };

  it('crawl-hreflang-reciprocity names the other address the whole set has for this page', async () => {
    const result = await judge(SET);
    expect(result).toMatchObject({ status: 'warn', details: { missingReturn: [{ code: 'en', namesInstead: SET.es }] } });
    expect(result.message).toContain(SET.es);
    expect(String(result.details?.recommendation)).not.toContain('Add reciprocal');
  });

  it('crawl-hreflang-reciprocity still asks a target without a return tag to add one', async () => {
    const result = await judge({ en: `${ORIGIN}/` });
    expect(result.status).toBe('warn');
    expect(String(result.details?.recommendation)).toContain('Add reciprocal');
    expect((await judge({ es: `${ORIGIN}/es` })).status).toBe('pass');
  });

  it('crawl-sitemap-non-canonical does not pass a sitemap of which it read no page', async () => {
    const listed = (pages: SiteContext['pages']) =>
      sitemapNonCanonicalRule.run(createTestContext('', { url: `${ORIGIN}/`, sitemapUrls: [`${ORIGIN}/a`, `${ORIGIN}/b`], site: { pages, entryUrl: ORIGIN, normalize: (at: string) => at } as unknown as SiteContext }));
    expect((await listed(new Map())).status).toBe('not-measured');
    expect((await listed(new Map([[`${ORIGIN}/a`, info({})]]) as SiteContext['pages'])).status).toBe('pass');
    expect((await listed(new Map([[`${ORIGIN}/a`, info({}, { canonical: `${ORIGIN}/c` })]]) as SiteContext['pages'])).status).toBe('fail');
  });
});
