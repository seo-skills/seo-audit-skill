import { describe, expect, it } from 'vitest';
import type { SiteContext, SitePageInfo } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { canonicalFormDriftRule } from './canonical-form-drift.js';
import { sitemapDateDriftRule } from './sitemap-date-drift.js';

function site(canonicals: Record<string, string>): SiteContext {
  const pages = new Map<string, SitePageInfo>();
  for (const [url, canonical] of Object.entries(canonicals)) {
    pages.set(url, {
      statusCode: 200,
      canonical,
      noindex: false,
      nofollow: false,
      disallowed: false,
      hreflangOut: {},
    });
  }
  return {
    entryUrl: 'https://example.com/',
    pageCount: pages.size,
    depthByUrl: new Map(),
    inboundLinksByUrl: new Map(),
    outboundLinksByUrl: new Map(),
    pages,
    normalize: (url) => url,
  };
}

describe('crawl-canonical-form-drift', () => {
  it('is not measured without a crawl', async () => {
    const result = await canonicalFormDriftRule.run(createTestContext('<html></html>'));
    expect(result.status).toBe('not-measured');
  });

  it('passes when every canonical uses the same form', async () => {
    const result = await canonicalFormDriftRule.run(
      createTestContext('<html></html>', {
        site: site({
          'https://example.com/': 'https://example.com/',
          'https://example.com/about': 'https://example.com/about',
        }),
      })
    );
    expect(result.status).toBe('pass');
  });

  const drift = (canonicals: Record<string, string>) =>
    canonicalFormDriftRule.run(createTestContext('<html></html>', { site: site(canonicals) }));

  it('lets each subdomain of a crawl name its own host, with www or without', async () => {
    const result = await drift({
      'https://www.example.com/': 'https://www.example.com/',
      'https://help.example.com/': 'https://help.example.com/',
      'https://apps.example.com/a': 'https://apps.example.com/a',
    });
    expect(result.status).toBe('pass');
  });

  const onPage = (url: string, canonicals: Record<string, string>) =>
    canonicalFormDriftRule.run(createTestContext('<html></html>', { url, site: site(canonicals) }));

  it('warns on the page that names another host of the site, and only there', async () => {
    const pages = {
      'https://example.com/': 'https://example.com/',
      'https://example.com/a': 'https://staging.example.com/a',
      'https://help.example.com/': 'https://help.example.com/',
    };
    const named = await onPage('https://example.com/a', pages);
    expect(named).toMatchObject({
      status: 'warn',
      message: 'The canonical of this page names staging.example.com, which 2 of 3 canonicals do not',
      details: { otherHostPages: [{ url: 'https://example.com/a', canonical: 'https://staging.example.com/a' }] },
    });
    expect(await onPage('https://example.com/', pages)).toMatchObject({ status: 'pass', details: { otherHostCount: 1 } });
  });

  describe('www and the bare name', () => {
    const numbered = (host: string, count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`https://${host}/p${i}`, `https://${host}/p${i}`]));

    it('warns on the one page that names the other form, and counts right', async () => {
      const pages = { ...numbered('www.example.com', 99), 'https://www.example.com/odd': 'https://example.com/odd' };
      expect(await onPage('https://www.example.com/odd', pages)).toMatchObject({
        status: 'warn',
        message: 'The canonical of this page names example.com, which 99 of 100 canonicals do not',
        details: { issues: [], otherHostCount: 1 },
      });
      expect(await onPage('https://www.example.com/p1', pages)).toMatchObject({ status: 'pass', details: { otherHostCount: 1 } });
    });

    it('warns on a home page that names the other form', async () => {
      const pages = { ...numbered('example.com', 5), 'https://example.com/': 'https://www.example.com/' };
      expect((await onPage('https://example.com/', pages)).status).toBe('warn');
    });

    it('passes a www address that redirects to the bare name its canonical gives', async () => {
      const crawl = site({ ...numbered('www.example.com', 3), 'https://www.example.com/pricing': 'https://example.com/pricing' });
      crawl.redirectTargetByUrl = new Map([['https://www.example.com/pricing', 'https://example.com/pricing']]);
      const judge = (url: string) => canonicalFormDriftRule.run(createTestContext('<html></html>', { url, site: crawl }));
      expect((await judge('https://www.example.com/pricing')).status).toBe('pass');
      expect(await judge('https://www.example.com/p1')).toMatchObject({ status: 'pass', message: 'Each canonical names the host that serves its page, with www or without, and one form of each address' });
    });

    it('still warns on every page of a site that both forms serve, each naming itself', async () => {
      const split = { ...numbered('www.example.com', 3), ...numbered('example.com', 3) };
      for (const url of Object.keys(split)) {
        expect(await onPage(url, split)).toMatchObject({ status: 'warn', message: 'Canonicals disagree on www and apex hosts', details: { issues: ['www and apex hosts'] } });
      }
      // Also when one page of it names the other form
      const odd = { ...split, 'https://www.example.com/odd': 'https://example.com/odd' };
      expect((await onPage('https://example.com/p1', odd)).status).toBe('warn');
      expect((await onPage('https://www.example.com/odd', odd)).message).toContain('names example.com, which 3 of 7 canonicals do not');
    });
  });

  it('takes a canonical on another site for a pointer to an original', async () => {
    const pages = {
      'https://example.com/': 'https://example.com/',
      'https://example.com/press/42': 'https://news.test/2024/the-story',
    };
    for (const url of Object.keys(pages)) expect((await onPage(url, pages)).status).toBe('pass');
  });

  it('warns when some pages name the same path on another domain', async () => {
    const pages = { 'https://example.com/a': 'https://example.com/a', 'https://example.com/b': 'https://example.net/b' };
    expect((await onPage('https://example.com/b', pages)).status).toBe('warn');
  });

  it('leaves out the canonical of an error page', async () => {
    const crawl = site({ 'https://example.com/': 'https://example.com/', 'https://example.com/gone': 'http://www.example.com/' });
    crawl.pages!.get('https://example.com/gone')!.statusCode = 404;
    expect((await canonicalFormDriftRule.run(createTestContext('<html></html>', { site: crawl }))).status).toBe('pass');
  });
});

describe('crawl-sitemap-date-drift', () => {
  it('is not measured without sitemap entries', async () => {
    const result = await sitemapDateDriftRule.run(createTestContext('<html></html>'));
    expect(result.status).toBe('not-measured');
  });

  it('warns when lastmod and dateModified name different days', async () => {
    const html = `<html><body>
      <script type="application/ld+json">{"@type":"Article","dateModified":"2024-01-02"}</script>
    </body></html>`;
    const result = await sitemapDateDriftRule.run(
      createTestContext(html, {
        sitemapEntries: [{ loc: 'https://example.com/', lastmod: '2020-05-01' }],
      })
    );
    expect(result.status).toBe('warn');
  });

  it('passes when the days match', async () => {
    const html = `<html><body>
      <script type="application/ld+json">{"@type":"Article","dateModified":"2024-01-02T10:00:00Z"}</script>
    </body></html>`;
    const result = await sitemapDateDriftRule.run(
      createTestContext(html, {
        sitemapEntries: [{ loc: 'https://example.com/', lastmod: '2024-01-02' }],
      })
    );
    expect(result.status).toBe('pass');
  });
});
