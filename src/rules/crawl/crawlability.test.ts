import { describe, it, expect, vi, afterEach } from 'vitest';
import * as cheerio from 'cheerio';
import type { AuditContext } from '../../types.js';
import { schemaNoindexConflictRule } from './schema-noindex-conflict.js';
import { paginationCanonicalRule } from './pagination-canonical.js';
import { canonicalRedirectRule } from './canonical-redirect.js';
import { createTestContext } from '../../testing/test-context.js';

/**
 * Helper to create an audit context from HTML
 */
function createContext(
  html: string,
  url = 'https://example.com',
  headers: Record<string, string> = {}
): AuditContext {
  const $ = cheerio.load(html);
  return {
    url,
    html,
    $,
    headers,
    statusCode: 200,
    responseTime: 100,
    cwv: {},
    links: [],
    images: [],
    invalidLinks: [],
    specialLinks: [],
    figures: [],
    inlineSvgs: [],
    pictureElements: [],
  };
}

describe('Crawlability Rules', () => {
  describe('crawl-schema-noindex-conflict', () => {
    it('should pass when page is indexable with rich schema', async () => {
      const context = createContext(`
        <html><head>
          <script type="application/ld+json">
            {"@context": "https://schema.org", "@type": "Article", "headline": "Test"}
          </script>
        </head></html>
      `);
      const result = await schemaNoindexConflictRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.isNoindexed).toBe(false);
    });

    it('should pass when page is noindexed but has no rich schema', async () => {
      const context = createContext(`
        <html><head>
          <meta name="robots" content="noindex">
        </head></html>
      `);
      const result = await schemaNoindexConflictRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should fail when page has Article schema but is noindexed', async () => {
      const context = createContext(`
        <html><head>
          <meta name="robots" content="noindex">
          <script type="application/ld+json">
            {"@context": "https://schema.org", "@type": "Article", "headline": "Test"}
          </script>
        </head></html>
      `);
      const result = await schemaNoindexConflictRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.richResultTypes).toContain('Article');
    });

    it('should fail when page has Product schema but is noindexed via X-Robots-Tag', async () => {
      const context = createContext(
        `<html><head>
          <script type="application/ld+json">
            {"@context": "https://schema.org", "@type": "Product", "name": "Widget"}
          </script>
        </head></html>`,
        'https://example.com',
        { 'x-robots-tag': 'noindex' }
      );
      const result = await schemaNoindexConflictRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.richResultTypes).toContain('Product');
    });

    it('should not count FAQPage, which Google shows no result for', async () => {
      const context = createContext(`
        <html><head>
          <meta name="googlebot" content="noindex">
          <script type="application/ld+json">
            {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": []}
          </script>
        </head></html>
      `);
      const result = await schemaNoindexConflictRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.schemaTypes).toContain('FAQPage');
    });

    it('should not call the Organization printed on every page a conflict', async () => {
      const result = await schemaNoindexConflictRule.run(createContext(`
        <html><head><meta name="robots" content="follow, noindex">
          <script type="application/ld+json">{"@type": "Organization", "name": "Shop"}</script>
          <script type="application/ld+json">{"@type": "Person", "name": "Ada"}</script>
        </head></html>`));
      expect(result.status).toBe('pass');
    });

    it('should count types, not items', async () => {
      const item = '{"@type": "Product", "name": "Widget"}';
      const result = await schemaNoindexConflictRule.run(createContext(`
        <html><head><meta name="robots" content="noindex">
          <script type="application/ld+json">{"@graph": [${item}, ${item}, ${item}]}</script>
        </head></html>`));
      expect(result.status).toBe('fail');
      expect(result.message).toBe('Page has 1 rich result schema type but is blocked from indexing');
      expect(result.details?.recommendation).toContain('First check whether the noindex is meant');
    });

    it('should handle @graph format schema', async () => {
      const context = createContext(`
        <html><head>
          <meta name="robots" content="noindex">
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@graph": [
                {"@type": "WebPage", "name": "Page"},
                {"@type": "Recipe", "name": "Cake"}
              ]
            }
          </script>
        </head></html>
      `);
      const result = await schemaNoindexConflictRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.richResultTypes).toContain('Recipe');
    });
  });

  describe('crawl-pagination-canonical', () => {
    it('should pass for non-paginated page', async () => {
      const context = createContext(
        '<html><head><link rel="canonical" href="https://example.com/page"></head></html>',
        'https://example.com/page'
      );
      const result = await paginationCanonicalRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.isPaginated).toBe(false);
    });

    it('should pass when paginated page has self-referencing canonical', async () => {
      const context = createContext(
        '<html><head><link rel="canonical" href="https://example.com/articles?page=2"></head></html>',
        'https://example.com/articles?page=2'
      );
      const result = await paginationCanonicalRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.isPaginated).toBe(true);
    });

    it('should fail when paginated page canonicalizes to page 1', async () => {
      const context = createContext(
        '<html><head><link rel="canonical" href="https://example.com/articles"></head></html>',
        'https://example.com/articles?page=3'
      );
      const result = await paginationCanonicalRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.message).toContain('canonicalizes to page 1');
    });

    it.each([
      ['a filter the canonical drops', '?category=hr&page=2', '', 'warn'],
      ['a filter the canonical keeps', '?category=hr&page=2', '?category=hr', 'fail'],
      ['a tracking parameter', '?utm_source=x&page=2', '', 'fail'],
      ['a click id', '?msclkid=x&page=2', '', 'fail'],
    ])('tells a filtered list from page 1: %s', async (_what, query, canonicalQuery, status) => {
      const context = createContext(
        `<html><head><link rel="canonical" href="https://example.com/list${canonicalQuery}"></head></html>`,
        `https://example.com/list${query}`
      );
      const result = await paginationCanonicalRule.run(context);
      expect(result.status).toBe(status);
      if (status === 'warn') expect(result.details?.droppedParameters).toEqual(['category']);
    });

    it.each([
      ['another list', '/list?category=hr&page=2', '/sale', 'fail'],
      ['the home page', '/templates?category=hr&page=2', '/', 'fail'],
      ['the parent category', '/shop/shoes?color=red&page=2', '/shop', 'fail'],
      ['the parent of a list paged by its path', '/blog/news/page/3?tag=a', '/blog', 'fail'],
      ['the list, paged by its path', '/blog/page/3?tag=a', '/blog', 'warn'],
      ['the list, paged by a translated word', '/blog/sayfa/3?tag=a', '/blog/', 'warn'],
      ['its numbered first page', '/blog/page/3?tag=a', '/blog/page/1', 'warn'],
      ['the list, paged by a bare number', '/blog/3?tag=a', '/blog', 'warn'],
      ['the list in another order', '/shop?sort=price&page=2', '/shop', 'fail'],
      ['the list without a session', '/shop?PHPSESSID=x&page=2', '/shop', 'fail'],
    ])('reads a canonical that names %s', async (_what, path, canonical, status) => {
      const context = createContext(
        `<html><head><link rel="canonical" href="https://example.com${canonical}"></head></html>`,
        `https://example.com${path}`
      );
      expect((await paginationCanonicalRule.run(context)).status).toBe(status);
    });

    it('should detect pagination via path pattern /page/2/', async () => {
      const context = createContext(
        '<html><head><link rel="canonical" href="https://example.com/blog/page/2/"></head></html>',
        'https://example.com/blog/page/2/'
      );
      const result = await paginationCanonicalRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.isPaginated).toBe(true);
    });

    it('leaves a missing canonical to core-canonical-present', async () => {
      const context = createContext(
        '<html><head></head></html>',
        'https://example.com/articles?page=2'
      );
      const result = await paginationCanonicalRule.run(context);
      expect(result.status).toBe('not-measured');
      expect(result.message).toContain('no canonical');
    });

    it('should detect pagination via rel=prev/next links', async () => {
      const context = createContext(`
        <html><head>
          <link rel="canonical" href="https://example.com/articles">
          <link rel="prev" href="https://example.com/articles?page=1">
          <link rel="next" href="https://example.com/articles?page=3">
        </head></html>`,
        'https://example.com/articles'
      );
      const result = await paginationCanonicalRule.run(context);
      expect(result.details?.hasPrevLink).toBe(true);
      expect(result.details?.hasNextLink).toBe(true);
    });

    it('should handle various pagination query params', async () => {
      // Test ?p= param
      const context1 = createContext(
        '<html><head><link rel="canonical" href="https://example.com/list?p=5"></head></html>',
        'https://example.com/list?p=5'
      );
      const result1 = await paginationCanonicalRule.run(context1);
      expect(result1.details?.isPaginated).toBe(true);

      // Test ?offset= param
      const context2 = createContext(
        '<html><head><link rel="canonical" href="https://example.com/list?offset=20"></head></html>',
        'https://example.com/list?offset=20'
      );
      const result2 = await paginationCanonicalRule.run(context2);
      expect(result2.details?.isPaginated).toBe(true);
    });
  });
});

describe('crawl-canonical-redirect', () => {
  const PAGE = 'https://example.com/page';
  const withCanonical = (href: string) =>
    createTestContext(`<html><head><link rel="canonical" href="${href}"></head></html>`, { url: PAGE });

  /** A server that answers HEAD with `headStatus` and GET with `getStatus` */
  const serve = (headStatus: number, getStatus: number) => {
    const fetchSpy = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      new Response(null, { status: init?.method === 'HEAD' ? headStatus : getStatus })
    );
    vi.stubGlobal('fetch', fetchSpy);
    return fetchSpy;
  };
  afterEach(() => vi.unstubAllGlobals());

  it('is not measured on a page with no canonical: that is core-canonical-present’s finding', async () => {
    const fetchSpy = serve(200, 200);
    const result = await canonicalRedirectRule.run(createTestContext('<html><head></head></html>', { url: PAGE }));
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('not-applicable');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([405, 403, 501])('asks again with GET when HEAD answers %i, and passes a canonical GET serves', async (status) => {
    const fetchSpy = serve(status, 200);
    const result = await canonicalRedirectRule.run(withCanonical(PAGE));
    expect(result.status).toBe('pass');
    expect(fetchSpy.mock.calls.map(([, init]) => init?.method)).toEqual(['HEAD', 'GET']);
  });

  it('still fails a canonical that GET also refuses', async () => {
    serve(404, 404);
    const result = await canonicalRedirectRule.run(withCanonical(PAGE));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('404');
  });

  it('still warns on a canonical that redirects', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) =>
        String(url) === 'https://example.com/old'
          ? new Response(null, { status: 301, headers: { location: '/page' } })
          : new Response(null, { status: 200 })
      )
    );
    const result = await canonicalRedirectRule.run(withCanonical('https://example.com/old'));
    expect(result.status).toBe('warn');
    expect(result.details?.finalUrl).toBe(PAGE);
    expect(result.details?.recommendation).toBe(`Update canonical to point directly to ${PAGE}`);
  });

  /** `/old` redirects to `to`, which answers `status` with `type` */
  const redirecting = (to: string, status: number, type = 'text/html; charset=utf-8') =>
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) =>
      String(url) === 'https://example.com/old'
        ? new Response(null, { status: 302, headers: { location: to } })
        : new Response(null, { status, headers: { 'content-type': type } })
    ));

  it('fails a canonical that redirects to an error page, and does not name that page', async () => {
    redirecting('/en/old', 404);
    const result = await canonicalRedirectRule.run(withCanonical('https://example.com/old'));
    expect(result).toMatchObject({ status: 'fail', message: 'Canonical URL redirects to a page that answers HTTP 404' });
    expect(result.details?.recommendation).not.toContain('/en/old');
  });

  it.each([
    ['a file', '/photo.png', 'image/png', 'is a file (image/png)'],
    ['another site', 'https://shop.test/', 'text/html', 'is on another site'],
    ['another page', '/other', 'text/html', 'if this page repeats that one'],
  ])('advises this page\'s own address where the canonical leads to %s', async (_, to, type, said) => {
    redirecting(to, 200, type);
    const result = await canonicalRedirectRule.run(withCanonical('https://example.com/old'));
    expect(result.status).toBe('warn');
    expect(result.details?.recommendation).toContain(said);
    expect(result.details?.recommendation).toContain(`own address, ${PAGE}`);
  });

  it('advises the same where the canonical leads to a page robots.txt disallows', async () => {
    redirecting('/search?q=x', 200);
    const context = withCanonical('https://example.com/old');
    const robotsTxt = { url: 'https://example.com/robots.txt', origin: 'https://example.com', status: 200, outcome: 'ok', content: 'User-agent: *\nDisallow: /search' } as AuditContext['robotsTxt'];
    const result = await canonicalRedirectRule.run({ ...context, robotsTxt });
    expect(result.details?.recommendation).toContain('is disallowed by robots.txt');
  });

  it('calls no canonical broken that refuses the request, or gives no answer', async () => {
    serve(403, 403);
    expect(await canonicalRedirectRule.run(withCanonical('https://shop.test/'))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('fetch failed'))));
    expect(await canonicalRedirectRule.run(withCanonical('https://shop.test/none'))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });
});
