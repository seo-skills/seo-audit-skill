import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  parseSitemapEntries,
  parseSitemapIndex,
  parseSitemapDeclarations,
  isSitemapIndex,
  fetchSitemap,
  unansweredSitemaps,
} from './sitemap.js';

const URLSET = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://example.com/</loc>
    <lastmod>2026-08-01</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>https://example.com/about?a=1&amp;b=2</loc>
    <lastmod>2026-08-02T10:00:00+00:00</lastmod>
  </url>
</urlset>`;

const INDEX = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://example.com/sitemap-posts.xml</loc></sitemap>
  <sitemap><loc>https://example.com/sitemap-pages.xml.gz</loc></sitemap>
</sitemapindex>`;

describe('isSitemapIndex', () => {
  it('distinguishes an index from a urlset', () => {
    expect(isSitemapIndex(INDEX)).toBe(true);
    expect(isSitemapIndex(URLSET)).toBe(false);
  });

  it('is not fooled by a URL containing the word sitemap', () => {
    // The old code searched for <loc> anywhere and could not tell these apart.
    const tricky = `<urlset><url><loc>https://example.com/sitemap-guide/</loc></url></urlset>`;
    expect(isSitemapIndex(tricky)).toBe(false);
  });
});

describe('parseSitemapEntries', () => {
  it('reads loc, lastmod, changefreq and priority', () => {
    const entries = parseSitemapEntries(URLSET);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      loc: 'https://example.com/',
      lastmod: '2026-08-01',
      changefreq: 'daily',
      priority: 1,
    });
    expect(entries[1].lastmod).toBe('2026-08-02T10:00:00+00:00');
  });

  it('decodes XML entities in URLs', () => {
    expect(parseSitemapEntries(URLSET)[1].loc).toBe('https://example.com/about?a=1&b=2');
  });

  it('unwraps CDATA', () => {
    const xml = `<urlset><url><loc><![CDATA[https://example.com/x]]></loc></url></urlset>`;
    expect(parseSitemapEntries(xml)[0].loc).toBe('https://example.com/x');
  });

  it('falls back to bare loc extraction for a malformed urlset', () => {
    const xml = `<urlset><loc>https://example.com/a</loc><loc>https://example.com/b</loc></urlset>`;
    expect(parseSitemapEntries(xml).map((e) => e.loc)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ]);
  });
});

describe('parseSitemapEntries reads hreflang alternates', () => {
  const HREFLANG = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <url>
    <loc>https://example.com/en/</loc>
    <xhtml:link rel="alternate" hreflang="en" href="https://example.com/en/"/>
    <xhtml:link rel="alternate" hreflang="de" href="https://example.com/de/?a=1&amp;b=2" />
    <xhtml:link rel='alternate' hreflang='x-default' href='https://example.com/'/>
    <xhtml:link rel="canonical" href="https://example.com/ignored/"/>
  </url>
  <url>
    <loc>https://example.com/plain</loc>
  </url>
</urlset>`;

  it('keeps each alternate as written, entities resolved, in either quote style', () => {
    const [withAlternates] = parseSitemapEntries(HREFLANG);
    expect(withAlternates.alternates).toEqual([
      { hreflang: 'en', href: 'https://example.com/en/' },
      { hreflang: 'de', href: 'https://example.com/de/?a=1&b=2' },
      { hreflang: 'x-default', href: 'https://example.com/' },
    ]);
  });

  it('adds nothing to an entry without alternates', () => {
    expect(parseSitemapEntries(HREFLANG)[1]).toEqual({ loc: 'https://example.com/plain' });
  });

  it('reads a namespace prefix other than xhtml', () => {
    const xml = `<urlset><url><loc>https://example.com/a</loc><h:link rel="alternate" hreflang="fr" href="https://example.com/fr/a"/></url></urlset>`;
    expect(parseSitemapEntries(xml)[0].alternates).toEqual([{ hreflang: 'fr', href: 'https://example.com/fr/a' }]);
  });
});

describe('parseSitemapIndex', () => {
  it('returns the child sitemap URLs', () => {
    expect(parseSitemapIndex(INDEX)).toEqual([
      'https://example.com/sitemap-posts.xml',
      'https://example.com/sitemap-pages.xml.gz',
    ]);
  });
});

describe('parseSitemapDeclarations', () => {
  it('returns every Sitemap line, not just the first', () => {
    // Regression: a non-global match kept only the first declaration, so a
    // site splitting its sitemaps by section had all but one ignored.
    const robots = [
      'User-agent: *',
      'Disallow: /admin',
      'Sitemap: https://example.com/sitemap-posts.xml',
      'Sitemap: https://example.com/sitemap-pages.xml',
      'sitemap: https://example.com/sitemap-news.xml',
    ].join('\n');

    expect(parseSitemapDeclarations(robots, 'https://example.com/robots.txt')).toEqual([
      'https://example.com/sitemap-posts.xml',
      'https://example.com/sitemap-pages.xml',
      'https://example.com/sitemap-news.xml',
    ]);
  });

  it('reads a path against robots.txt, leaves out a comment, and names each once', () => {
    const robots = 'Sitemap: /a.xml # main\r\nSitemap: https://example.com/a.xml\r\nSitemap:\r\nSitemap: b.xml';
    expect(parseSitemapDeclarations(robots, 'https://example.com/robots.txt')).toEqual(['https://example.com/a.xml', 'https://example.com/b.xml']);
  });

  it('returns nothing when robots.txt declares no sitemap', () => {
    expect(parseSitemapDeclarations('User-agent: *\nDisallow:', 'https://example.com/robots.txt')).toEqual([]);
  });
});

/**
 * fetchSitemap records which sitemap document listed each URL, so the
 * "URL in multiple XML sitemaps" hint can be checked without re-fetching.
 */
describe('fetchSitemap urlSources', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Serve the given URL → XML body map; anything else 404s. */
  function stubSitemapFetch(documents: Record<string, string>): void {
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) => {
      const body = documents[String(url)];
      if (body === undefined) {
        return new Response('not found', { status: 404 });
      }
      return new Response(body, { status: 200 });
    }));
  }

  it('maps each URL to the sitemap document that listed it', async () => {
    stubSitemapFetch({ 'https://example.com/sitemap.xml': URLSET });

    const result = await fetchSitemap('https://example.com/');

    expect(result.urlSources!.get('https://example.com/')).toEqual([
      'https://example.com/sitemap.xml',
    ]);
  });

  it('records a URL listed by several sitemap documents under each of them', async () => {
    const posts = `<urlset><url><loc>https://example.com/shared</loc></url></urlset>`;
    const pages = `<urlset><url><loc>https://example.com/shared</loc></url></urlset>`;
    stubSitemapFetch({
      'https://example.com/sitemap.xml': INDEX,
      'https://example.com/sitemap-posts.xml': posts,
      'https://example.com/sitemap-pages.xml.gz': pages,
    });

    const result = await fetchSitemap('https://example.com/');

    expect(result.urlSources!.get('https://example.com/shared')).toEqual([
      'https://example.com/sitemap-posts.xml',
      'https://example.com/sitemap-pages.xml.gz',
    ]);
  });

  it('follows robots.txt declarations, each contributing its own source', async () => {
    stubSitemapFetch({
      'https://example.com/sm-a.xml': `<urlset><url><loc>https://example.com/a</loc></url></urlset>`,
      'https://example.com/sm-b.xml': `<urlset><url><loc>https://example.com/b</loc></url></urlset>`,
    });
    const robots = 'Sitemap: https://example.com/sm-a.xml\nSitemap: https://example.com/sm-b.xml';

    const result = await fetchSitemap('https://example.com/', robots);

    expect(result.urlSources!.get('https://example.com/a')).toEqual(['https://example.com/sm-a.xml']);
    expect(result.urlSources!.get('https://example.com/b')).toEqual(['https://example.com/sm-b.xml']);
  });

  it('omits urlSources when no sitemap could be fetched', async () => {
    stubSitemapFetch({});

    const result = await fetchSitemap('https://example.com/');

    expect(result.urlSources).toBeUndefined();
  });
});

describe('fetchSitemap says when its inventory is partial', () => {
  afterEach(() => vi.unstubAllGlobals());

  const urlset = (n: number, from = 0) =>
    `<urlset>${Array.from({ length: n }, (_, i) => `<url><loc>https://example.com/p${from + i}</loc></url>`).join('')}</urlset>`;
  const index = (children: string[]) =>
    `<sitemapindex>${children.map((c) => `<sitemap><loc>${c}</loc></sitemap>`).join('')}</sitemapindex>`;

  function serveMap(routes: Record<string, string | number>) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const answer = routes[String(input)] ?? 404;
        return typeof answer === 'number' ? new Response('', { status: answer }) : new Response(answer, { status: 200 });
      })
    );
  }

  it('is complete when every declared sitemap was read', async () => {
    serveMap({ 'https://example.com/sitemap.xml': urlset(3) });
    const result = await fetchSitemap('https://example.com/');
    expect(result).toMatchObject({ complete: true, gaps: [] });
  });

  it('names a root that could not be fetched', async () => {
    serveMap({ 'https://example.com/a.xml': urlset(2), 'https://example.com/b.xml': 503 });
    const result = await fetchSitemap('https://example.com/', 'Sitemap: https://example.com/a.xml\nSitemap: https://example.com/b.xml');
    expect(result.complete).toBe(false);
    expect(result.gaps).toEqual([{ kind: 'fetch-failed', url: 'https://example.com/b.xml', status: 503 }]);
    expect(result.urls).toHaveLength(2);
  });

  it('asks once more when no answer came, and not after an error answer', async () => {
    let asked = 0;
    const answers = (...given: Array<Response | null>) => {
      asked = 0;
      vi.stubGlobal('fetch', vi.fn(async () => {
        const answer = given[Math.min(asked++, given.length - 1)];
        if (answer === null) throw new TypeError('fetch failed');
        return answer;
      }));
    };
    answers(null, new Response(urlset(2)));
    expect(await fetchSitemap('https://example.com/')).toMatchObject({ complete: true, urls: { length: 2 } });
    answers(null);
    const silent = await fetchSitemap('https://example.com/');
    expect(asked).toBe(2);
    expect(unansweredSitemaps(silent.gaps)).toEqual([{ url: 'https://example.com/sitemap.xml', problem: 'no answer' }]);
    answers(new Response('', { status: 404 }));
    const none = await fetchSitemap('https://example.com/');
    expect([asked, unansweredSitemaps(none.gaps)]).toEqual([1, []]);
  });

  it('names a child sitemap that could not be fetched', async () => {
    serveMap({ 'https://example.com/sitemap.xml': index(['https://example.com/one.xml', 'https://example.com/two.xml']), 'https://example.com/one.xml': urlset(1) });
    const result = await fetchSitemap('https://example.com/');
    expect(result.gaps).toEqual([{ kind: 'fetch-failed', url: 'https://example.com/two.xml', status: 404, fromIndex: true }]);
  });

  it('names a document that is not a sitemap', async () => {
    serveMap({ 'https://example.com/sitemap.xml': '<!doctype html><html><body>Not here</body></html>' });
    const result = await fetchSitemap('https://example.com/');
    expect(result.gaps).toEqual([{ kind: 'invalid', url: 'https://example.com/sitemap.xml', html: true }]);
    expect(result.complete).toBe(false);
  });

  it('counts a single urlset past 50,000 URLs as truncated', async () => {
    serveMap({ 'https://example.com/sitemap.xml': urlset(50_001) });
    const result = await fetchSitemap('https://example.com/');
    expect(result.urls).toHaveLength(50_000);
    expect(result.gaps).toEqual([{ kind: 'truncated', limit: 50_000 }]);
  });

  it('names the roots the URL cap stopped it reading', async () => {
    serveMap({ 'https://example.com/a.xml': urlset(50_000), 'https://example.com/b.xml': urlset(1, 50_000) });
    const result = await fetchSitemap('https://example.com/', 'Sitemap: https://example.com/a.xml\nSitemap: https://example.com/b.xml');
    expect(result.gaps).toEqual([{ kind: 'unread', url: 'https://example.com/b.xml' }]);
  });

  it('names the child sitemaps past the child limit', async () => {
    const children = Array.from({ length: 12 }, (_, i) => `https://example.com/c${i}.xml`);
    serveMap({
      'https://example.com/sitemap.xml': index(children),
      ...Object.fromEntries(children.map((c, i) => [c, urlset(1, i)])),
    });
    const result = await fetchSitemap('https://example.com/');
    expect(result.gaps.filter((g) => g.kind === 'unread').map((g) => (g as { url: string }).url)).toEqual(children.slice(10));
    expect(result.skippedSitemaps).toBe(2);
  });
});
