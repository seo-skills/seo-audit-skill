import { describe, expect, it } from 'vitest';
import type { AuditContext } from '../types.js';
import { markSitemapDiscoverySources } from '../audit/coverage-counts.js';
import { createTestSite, type TestPage } from '../testing/test-context.js';
import '../rules/loader.js';
import { getRuleById } from '../rules/registry.js';
import { atOrigin, ignoringScheme, listsPage } from './address-scheme.js';

/** An https site whose sitemap lists its pages under http:// */
const html = (head = '') => `<html><head><title>t</title>${head}</head><body></body></html>`;

async function site(origin: string, sitemapUrls: string[], extra: TestPage[] = []) {
  const pages: TestPage[] = ['/', '/a', '/b'].map((path) => ({ url: `${origin}${path}`, html: html() }));
  const built = await createTestSite([...pages, ...extra]);
  // Every page is linked from the home page
  for (const url of built.contexts.keys()) if (url !== `${origin}/`) built.site.inboundLinksByUrl.set(url, new Set([`${origin}/`]));
  for (const context of built.contexts.values()) Object.assign(context, { sitemapUrls, sitemapContent: '<urlset></urlset>', sitemapComplete: true });
  return { ...built, run: async (rule: string, path: string) => getRuleById(rule)!.run(built.contexts.get(`${origin}${path}`)!) };
}

describe('an address under http and https', () => {
  it('is one address on the default ports only', () => {
    expect(ignoringScheme('http://example.com/a?b=http://x')).toBe('https://example.com/a?b=http://x');
    expect(ignoringScheme('http://example.com:80/a')).not.toContain('http:');
    expect(ignoringScheme('http://example.com:8080/a')).toBe('http://example.com:8080/a');
    expect(ignoringScheme('no address')).toBe('no address');
    expect(listsPage(['http://example.com/a'], ['https://example.com/a'])).toBe(true);
    expect(listsPage(['http://example.com:8080/a'], ['https://example.com/a'])).toBe(false);
    expect(listsPage(['http://www.example.com/a'], ['https://example.com/a'])).toBe(false);
  });
});

describe('a sitemap of http:// addresses on an https site', () => {
  const HTTPS = 'https://example.com';
  const listed = ['/', '/a', '/lost'].map((path) => `http://example.com${path}`);

  it('is said once, by crawl-sitemap-domain', async () => {
    const { run } = await site(HTTPS, listed);
    expect(await run('crawl-sitemap-domain', '/')).toMatchObject({
      status: 'warn',
      message: 'The sitemap lists 3 http:// addresses; the site is served on https',
      details: { invalidCount: 0, httpCount: 3, httpUrls: listed },
    });
  });

  it('still lists its pages: only the page and the address that are really missing are named', async () => {
    const { run } = await site(HTTPS, listed);
    expect((await run('crawl-indexable-not-in-sitemap', '/a')).status).toBe('pass');
    expect((await run('crawl-indexable-not-in-sitemap', '/b')).status).toBe('warn');
    const orphans = await run('crawl-sitemap-orphan-urls', '/');
    expect(orphans.message).toBe('1 sitemap URL (33.3%) is not linked from any crawled page');
    expect(orphans.details?.orphanUrls).toEqual(['http://example.com/lost']);
  });

  it('is held against canonicals and noindex, and the scheme alone is no other canonical', async () => {
    const own = `<link rel="canonical" href="${HTTPS}/c">`;
    const elsewhere = `<link rel="canonical" href="${HTTPS}/a">`;
    const noindex = '<meta name="robots" content="noindex">';
    const { run, contexts } = await site(HTTPS, ['/c', '/d'].map((path) => `http://example.com${path}`), [
      { url: `${HTTPS}/c`, html: html(own) },
      { url: `${HTTPS}/d`, html: html(elsewhere + noindex) },
    ]);
    expect(await run('crawl-sitemap-non-canonical', '/')).toMatchObject({
      status: 'fail',
      details: { checkedCount: 2, canonicalisedUrls: [{ url: 'http://example.com/d', canonical: `${HTTPS}/a` }] },
    });
    const page: AuditContext = contexts.get(`${HTTPS}/d`)!;
    Object.assign(page, {
      sitemapContent: '<urlset><url><loc>http://example.com/d</loc></url></urlset>',
      sitemapContentUrl: `${HTTPS}/sitemap.xml`,
      // The run's own reading: without one the rule asks the real host
      robotsTxt: { url: `${HTTPS}/robots.txt`, origin: HTTPS, status: 404, outcome: 'absent' },
    });
    expect((await run('crawl-noindex-in-sitemap', '/d')).status).toBe('fail');
  });

  it('marks the crawled page as listed, and invents no second page', async () => {
    const { site: graph } = await site(HTTPS, listed);
    markSitemapDiscoverySources(graph, { urls: listed } as Parameters<typeof markSitemapDiscoverySources>[1]);
    expect([...graph.discoverySourceByUrl!.keys()]).toEqual([`${HTTPS}/`, `${HTTPS}/a`, 'http://example.com/lost']);
  });

  it('is named beside addresses of another host', async () => {
    const { run } = await site(HTTPS, [...listed, 'https://example.net/a']);
    expect(await run('crawl-sitemap-domain', '/')).toMatchObject({
      status: 'fail',
      message: '1 of 4 sitemap URLs (25.0%) have incorrect domain; the sitemap lists 3 http:// addresses; the site is served on https',
    });
  });
});

describe('what the scheme does not excuse', () => {
  it('says nothing of http:// addresses on a site served on http, nor on https alone', async () => {
    for (const origin of ['http://example.com', 'https://example.com']) {
      const { run } = await site(origin, ['/', '/a', '/b'].map((path) => `${origin}${path}`));
      expect((await run('crawl-sitemap-domain', '/')).status).toBe('pass');
      expect((await run('crawl-indexable-not-in-sitemap', '/a')).status).toBe('pass');
      expect((await run('crawl-sitemap-orphan-urls', '/')).status).toBe('pass');
    }
  });

  it('another port is another address', async () => {
    const { run } = await site('https://example.com', ['http://example.com:8080/a']);
    expect((await run('crawl-indexable-not-in-sitemap', '/a')).status).toBe('warn');
    expect((await run('crawl-sitemap-orphan-urls', '/')).status).toBe('warn');
  });

  it('an https sitemap entry whose page names its http:// form as canonical is still reported', async () => {
    const page = { url: 'https://example.com/c', html: html('<link rel="canonical" href="http://example.com/c">') };
    const { run } = await site('https://example.com', [page.url], [page]);
    expect((await run('crawl-sitemap-non-canonical', '/')).status).toBe('fail');
  });
});

describe('atOrigin', () => {
  it('writes a URL of the host under the scheme of the origin, and leaves every other URL alone', () => {
    expect(atOrigin('http://example.com/a?b=1', 'https://example.com')).toBe('https://example.com/a?b=1');
    expect(atOrigin('https://example.com/a', 'http://example.com')).toBe('http://example.com/a');
    for (const url of ['https://example.com/a', 'http://www.example.com/a', 'http://example.com:8080/a', 'no address']) {
      expect(atOrigin(url, 'https://example.com')).toBe(url);
    }
    expect(atOrigin('http://example.com/a', undefined)).toBe('http://example.com/a');
  });
});
