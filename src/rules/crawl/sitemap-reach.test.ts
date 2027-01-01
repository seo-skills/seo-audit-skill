/**
 * What the sitemap rules may say of a sitemap: which files were read and as
 * what, which hosts and addresses the crawl knows about, and which it does not.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySitemapData } from '../../audit/page-context.js';
import { describeSitemapGaps, fetchSitemap, parseTextSitemap } from '../../crawler/sitemap.js';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditContext, SiteContext, SitemapEntry, SitePageInfo } from '../../types.js';
import { sitemapCrossDuplicatesRule } from './sitemap-cross-duplicates.js';
import { sitemapDateDriftRule } from './sitemap-date-drift.js';
import { sitemapDomainRule } from './sitemap-domain.js';
import { sitemapLastmodRule } from './sitemap-lastmod.js';
import { sitemapNonCanonicalRule } from './sitemap-non-canonical.js';
import { sitemapOrphanUrlsRule } from './sitemap-orphan-urls.js';

const O = 'https://www.example.com';
const urlset = (...entries: string[]) => `<urlset>${entries.map((entry) => `<url>${entry.startsWith('<') ? entry : `<loc>${entry}</loc>`}</url>`).join('')}</urlset>`;
const index = (...files: string[]) => `<sitemapindex>${files.map((file) => `<sitemap><loc>${file}</loc></sitemap>`).join('')}</sitemapindex>`;

afterEach(() => vi.unstubAllGlobals());

/** The sitemaps of a site as an audit reads them, on a page of it */
async function siteWith(files: Record<string, string>, declared: string[] = Object.keys(files)) {
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) => new Response(files[String(url)] ?? '', { status: String(url) in files ? 200 : 404 })));
  const sitemap = await fetchSitemap(`${O}/`, declared.map((url) => `Sitemap: ${url}`).join('\n'));
  const context = createTestContext('', { url: `${O}/` });
  applySitemapData(context, sitemap);
  return { sitemap, context };
}

const graph = (pages: Record<string, Partial<SitePageInfo>>, inbound: Record<string, string[]> = {}, over: Partial<SiteContext> = {}): SiteContext => ({
  entryUrl: `${O}/`,
  origin: O,
  pageCount: Object.keys(pages).length,
  depthByUrl: new Map(),
  inboundLinksByUrl: new Map(Object.entries(inbound).map(([to, from]) => [to, new Set(from)])),
  outboundLinksByUrl: new Map(),
  normalize: (url: string) => (url.length > 9 && url.endsWith('/') && new URL(url).pathname !== '/' ? url.slice(0, -1) : url),
  pages: new Map(Object.entries(pages).map(([url, info]) => [url, { statusCode: 200, noindex: false, nofollow: false, disallowed: false, hreflangOut: {}, ...info }])),
  ...over,
});

describe('reading the files of a sitemap', () => {
  it('reads a plain text sitemap, one address on each line', async () => {
    const { sitemap, context } = await siteWith({ [`${O}/sitemap.txt`]: `\uFEFF${O}/\r\n${O}/a\r\n\r\n` });
    expect(sitemap).toMatchObject({ urls: [`${O}/`, `${O}/a`], complete: true, gaps: [] });
    expect((await sitemapDomainRule.run(context)).status).toBe('pass');
    for (const text of ['', 'Not found', `${O}/\nand more`, '/a\n/b', `${O}/ 2026-01-01`]) expect(parseTextSitemap(text)).toBeNull();
  });

  it('reads an index robots.txt names also when another index lists it', async () => {
    const { sitemap } = await siteWith(
      { [`${O}/all.xml`]: index(`${O}/de.xml`, `${O}/en.xml`), [`${O}/de.xml`]: index(`${O}/de-1.xml`), [`${O}/en.xml`]: index(`${O}/en-1.xml`), [`${O}/de-1.xml`]: urlset(`${O}/de/a`), [`${O}/en-1.xml`]: urlset(`${O}/en/a`) },
      [`${O}/all.xml`, `${O}/de.xml`, `${O}/en.xml`]
    );
    expect(sitemap).toMatchObject({ urls: [`${O}/de/a`, `${O}/en/a`], complete: true, gaps: [] });
  });

  it('says that a feed was not read, and not that it is broken', async () => {
    const { sitemap, context } = await siteWith({ [`${O}/sitemap.rss`]: '<?xml version="1.0"?><rss version="2.0"><channel></channel></rss>' });
    expect(sitemap.gaps).toEqual([{ kind: 'feed', url: `${O}/sitemap.rss` }]);
    expect(describeSitemapGaps(sitemap.gaps)).toBe('1 RSS or Atom feed was not read');
    expect(await sitemapDomainRule.run(context)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });

  it('does not call a sitemap empty when no file of it could be read, and names the file', async () => {
    const { context } = await siteWith({ [`${O}/list.xml`]: index(`${O}/nested.xml`), [`${O}/nested.xml`]: index(`${O}/a.xml`) }, [`${O}/list.xml`]);
    expect(await sitemapDomainRule.run(context)).toMatchObject({
      status: 'warn',
      message: 'No page URL could be read from the sitemap: 1 sitemap could not be parsed',
      details: { sitemapUrl: `${O}/nested.xml` },
    });
    const { context: empty } = await siteWith({ [`${O}/list.xml`]: '<urlset></urlset>' });
    expect((await sitemapDomainRule.run(empty)).message).toBe('Sitemap contains no page URLs');
  });
});

describe('crawl-sitemap-domain: whose pages a file lists', () => {
  it('holds an address against the file that lists it', async () => {
    const files = { [`${O}/sitemap.xml`]: urlset(`${O}/`), 'https://music.example.com/sitemap.xml': urlset('https://music.example.com/', 'https://music.example.com/a') };
    expect(await sitemapDomainRule.run((await siteWith(files)).context)).toMatchObject({ status: 'pass', details: { invalidCount: 0, ownSitemapHostCount: 2 } });
  });

  it('still reports another host in the site\'s own file, and another site\'s file', async () => {
    const own = { [`${O}/sitemap.xml`]: urlset(`${O}/`, 'https://files.example.com/a.pdf') };
    expect(await sitemapDomainRule.run((await siteWith(own)).context)).toMatchObject({ status: 'fail', details: { invalidCount: 1 } });
    const other = { [`${O}/sitemap.xml`]: urlset(`${O}/`), 'https://shop.test/sitemap.xml': urlset('https://shop.test/') };
    expect(await sitemapDomainRule.run((await siteWith(other)).context)).toMatchObject({ status: 'fail', details: { invalidCount: 1 } });
  });

  it('takes an entry whose language versions name this site as one of its set', async () => {
    const entry = (host: string) =>
      `<loc>https://${host}/</loc><xhtml:link rel="alternate" hreflang="en" href="${O}/"/><xhtml:link rel="alternate" hreflang="en-au" href="https://au.example.com/"/>`;
    const { context } = await siteWith({ [`${O}/sitemap.xml`]: urlset(entry('www.example.com'), entry('au.example.com')) });
    expect((await sitemapDomainRule.run(context)).status).toBe('pass');
  });
});

describe('crawl-sitemap-cross-duplicates: kinds of sitemap', () => {
  const image = (url: string) => `<loc>${url}</loc><image:image><image:loc>${url}.jpg</image:loc></image:image>`;
  const judge = async (files: Record<string, string>) => {
    const { context } = await siteWith(files);
    return sitemapCrossDuplicatesRule.run({ ...context, site: graph({ [`${O}/`]: {} }) });
  };

  it('leaves the pages of an image sitemap to it', async () => {
    const files = { [`${O}/pages.xml`]: urlset(`${O}/a`, `${O}/b`), [`${O}/images.xml`]: urlset(image(`${O}/a`)) };
    expect(await judge(files)).toMatchObject({ status: 'pass', details: { duplicateCount: 0, alsoInMediaSitemapCount: 1 } });
  });

  it('still reports two plain sitemaps, one with a few images, and two image sitemaps', async () => {
    const plain = { [`${O}/pages.xml`]: urlset(`${O}/a`), [`${O}/posts.xml`]: urlset(image(`${O}/a`), `${O}/b`) };
    expect((await judge(plain)).status).toBe('warn');
    const images = { [`${O}/images.xml`]: urlset(image(`${O}/a`)), [`${O}/more.xml`]: urlset(image(`${O}/a`)) };
    expect((await judge(images)).status).toBe('warn');
  });
});

describe('crawl-sitemap-lastmod: a sitemap read in part', () => {
  const run = (entries: SitemapEntry[], complete: boolean) =>
    sitemapLastmodRule.run(createTestContext('', { sitemapEntries: entries, sitemapComplete: complete, sitemapGaps: complete ? [] : [{ kind: 'unread', url: `${O}/11.xml` }] }));
  const dated = (lastmod?: string) => Array.from({ length: 30 }, (_, i) => ({ loc: `${O}/${i}`, ...(lastmod && { lastmod }) }));

  it('does not speak for the files it did not read', async () => {
    for (const entries of [dated('2025-03-01'), dated()]) {
      expect((await run([...entries], true)).status).toBe('warn');
      expect(await run([...entries], false)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', message: expect.stringContaining('were not read (limit reached)') });
    }
  });

  it('still reports a date that is no date', async () => {
    expect((await run([...dated('2025-03-01'), { loc: `${O}/x`, lastmod: 'yesterday' }], false)).status).toBe('warn');
  });
});

describe('crawl-sitemap-date-drift: which entry is the page\'s', () => {
  const run = (url: string, ...locs: string[]) =>
    sitemapDateDriftRule.run(
      createTestContext('<script type="application/ld+json">{"@type":"ProfilePage","dateModified":"2025-12-05"}</script>', {
        url,
        sitemapEntries: locs.map((loc) => ({ loc, lastmod: '2026-12-01' })),
      })
    );

  it('reads the query, but for tracking parameters', async () => {
    expect((await run(`${O}/?profile=ada`, `${O}/`)).status).toBe('pass');
    expect((await run(`${O}/?profile=ada`, `${O}/`, `${O}/?profile=ada`)).status).toBe('warn');
    expect((await run(`${O}/news?utm_source=mail`, `${O}/news/`)).status).toBe('warn');
  });
});

describe('crawl-sitemap-non-canonical: what the crawl holds against an address', () => {
  const run = (sitemapUrls: string[], pages: Record<string, Partial<SitePageInfo>>) =>
    sitemapNonCanonicalRule.run(createTestContext('', { url: `${O}/`, sitemapUrls, site: graph(pages, {}, { origin: 'https://example.com', entryUrl: 'https://example.com/' }) }));

  it('passes an address whose page names that very address, crawled on the other form of the host', async () => {
    expect((await run([`${O}/a`], { 'https://example.com/a': { canonical: `${O}/a` } })).status).toBe('pass');
  });

  it('reads no canonical from an error page', async () => {
    const result = await run(['https://example.com/gone', 'https://example.com/a'], {
      'https://example.com/gone': { statusCode: 404, canonical: 'https://example.com/404' },
      'https://example.com/a': { canonical: 'https://example.com/a' },
    });
    expect(result).toMatchObject({ status: 'pass', details: { errorPageCount: 1, checkedCount: 1 } });
  });

  it('counts an address listed in two forms once, and still fails it', async () => {
    const result = await run(['https://example.com/a', 'https://example.com/a/', 'http://example.com/a'], { 'https://example.com/a': { canonical: 'https://example.com/b' } });
    expect(result).toMatchObject({ status: 'fail', details: { canonicalisedCount: 1 } });
  });
});

describe('crawl-sitemap-orphan-urls: what the crawl can know', () => {
  const run = (sitemapUrls: string[], site: SiteContext, over: Partial<AuditContext> = {}) => sitemapOrphanUrlsRule.run(createTestContext('', { url: `${O}/`, sitemapUrls, site, ...over }));

  it('leaves out hosts the crawl did not read, and says how many', async () => {
    const listed = [`${O}/`, `${O}/lost`, 'https://m.example.com/', 'https://m.example.com/lost'];
    const result = await run(listed, graph({ [`${O}/`]: {} }));
    expect(result).toMatchObject({ status: 'warn', details: { orphanUrls: [`${O}/lost`], sitemapUrlCount: 2, outsideCrawlCount: 2 } });
    expect(result.message).toBe('1 sitemap URL (50.0%) is not linked from any page the start page leads to, by links or by hreflang; 2 more are on hosts this crawl did not read');

    const wide = await run(listed, graph({ [`${O}/`]: {} }), { isInternalHost: (host) => host.endsWith('example.com') });
    expect(wide.details).toMatchObject({ orphanCount: 3 });
    expect(wide.details).not.toHaveProperty('outsideCrawlCount');

    expect(await run(['https://m.example.com/'], graph({ [`${O}/`]: {} }))).toMatchObject({ status: 'not-measured', reason: 'not-compared' });
  });

  it('counts an address that redirects to a linked page as linked', async () => {
    const site = graph({ [`${O}/`]: {}, [`${O}/en/a`]: {} }, { [`${O}/en/a`]: [`${O}/`] }, { sitemapStatusByUrl: new Map([[`${O}/a`, { status: 302, location: `${O}/en/a` }], [`${O}/b`, { status: 302, location: `${O}/en/b` }]]) });
    expect((await run([`${O}/a`, `${O}/b`], site)).details).toMatchObject({ orphanUrls: [`${O}/b`] });
  });
});

describe('other sitemap files listed as pages', () => {
  const site = () => graph({ [`${O}/`]: {}, [`${O}/a`]: {} }, { [`${O}/a`]: [`${O}/`] });

  it('are no pages without links', async () => {
    const { context } = await siteWith({ [`${O}/sitemap.xml`]: urlset(`${O}/a`, `${O}/lone`, `${O}/sitemap_products.xml`, `${O}/sitemap_pages.xml.gz`) });
    context.site = site();
    expect((await sitemapOrphanUrlsRule.run(context)).details).toMatchObject({ orphanUrls: [`${O}/lone`], sitemapUrlCount: 2, sitemapFilesListed: 2 });
  });

  it('leave nothing to judge where the sitemap lists only them', async () => {
    const { context } = await siteWith({ [`${O}/sitemap.xml`]: urlset(`${O}/sitemap_products.xml`, `${O}/sitemap_pages.xml`) });
    context.site = site();
    const result = await sitemapOrphanUrlsRule.run(context);
    expect(result.status).toBe('not-measured');
    expect(result.message).toContain('only 2 other sitemap files');
  });

  it('a page whose address only names a sitemap is a page', async () => {
    const { context } = await siteWith({ [`${O}/sitemap.xml`]: urlset(`${O}/what-is-sitemap-xml`, `${O}/sitemap.xml/guide`) });
    context.site = site();
    expect((await sitemapOrphanUrlsRule.run(context)).details).toMatchObject({ orphanCount: 2 });
  });
});
