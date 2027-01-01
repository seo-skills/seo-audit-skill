import { describe, expect, it } from 'vitest';
import type { AuditContext, UrlRequester } from '../../types.js';
import { UrlFilter } from '../../crawler/url-filter.js';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { canonicalLoopRule } from './canonical-loop.js';
import { canonicalPresentRule } from './canonical-present.js';
import { canonicalToHomepageRule } from './canonical-to-homepage.js';
import { canonicalToNoindexRule } from './canonical-to-noindex.js';
import { faviconPresentRule } from './favicon-present.js';
import { h1PresentRule } from './h1-present.js';
import { nosnippetRule } from './nosnippet.js';
import { titleUniqueRule } from './title-unique.js';

const WORDS = 'A page with enough words of its own to be read as a page, not as an empty shell. '.repeat(4);
const page = (head: string, body = `<h1>Page</h1><p>${WORDS}</p>`) => `<html><head>${head}</head><body>${body}</body></html>`;
const canonical = (href: string) => `<link rel="canonical" href="${href}">`;
const at = (url: string, html: string, overrides: Partial<AuditContext> = {}) => createTestContext(html, { url, ...overrides });

describe('core-canonical-to-homepage', () => {
  const check = async (url: string, href: string) => (await canonicalToHomepageRule.run(at(url, page(canonical(href))))).status;

  it('reads a homepage of another site, and an address with a query, as no homepage of this one', async () => {
    expect(await check('https://example.com/letters', 'https://www.letters.test/')).toBe('pass');
    expect(await check('https://example.com/letters', 'https://news.example.com/')).toBe('pass');
    expect(await check('https://example.com/letters', 'https://example.com/?p=12')).toBe('pass');
    expect(await check('https://example.com/page/2', 'https://www.example.com/')).toBe('fail');
    expect(await check('https://blog.example.com/post', 'https://example.com/')).toBe('fail');
  });

  it('knows the names a server gives its front page', async () => {
    for (const path of ['/index', '/index.php', '/Default.aspx']) expect(await check(`https://example.com${path}`, 'https://example.com/')).toBe('pass');
    expect(await check('https://example.com/index-of-terms', 'https://example.com/')).toBe('fail');
  });

  it('passes a copy of the homepage that the crawl read, and no empty shell', async () => {
    const shell = '<div id="root"></div><noscript>You need to enable JavaScript to run this app, on every address of it.</noscript><script src="/app.js"></script>';
    for (const [body, status] of [[undefined, 'pass'], [shell, 'fail']] as const) {
      const html = page(canonical('https://example.com/'), body);
      const { contexts } = await createTestSite([{ url: 'https://example.com/', html }, { url: 'https://example.com/homepage', html }]);
      expect((await canonicalToHomepageRule.run(contexts.get('https://example.com/homepage')!)).status).toBe(status);
    }
  });
});

describe('core-canonical-present', () => {
  it('accepts a canonical in the HTTP Link header', async () => {
    const headers = { link: '</guide>; rel="canonical"' };
    expect(await canonicalPresentRule.run(at('https://example.com/a', page(''), { headers }))).toMatchObject({
      status: 'pass',
      details: { canonicalUrl: 'https://example.com/guide', source: 'header' },
    });
    expect((await canonicalPresentRule.run(at('https://example.com/a', page(''), { headers: { link: '</a.css>; rel="preload"' } }))).status).toBe('fail');
    expect((await canonicalPresentRule.run(at('https://example.com/a', page(canonical('')), { headers }))).status).toBe('fail');
  });
});

describe('core-h1-present', () => {
  const run = async (body: string, overrides = {}) => h1PresentRule.run(at('https://example.com/a', page('', body), overrides));

  it('reads the first H1 that says something', async () => {
    expect(await run('<h1></h1><h1>Topic</h1><h1></h1>')).toMatchObject({ status: 'pass', details: { text: 'Topic', count: 3 } });
    expect((await run('<h1></h1><h1> </h1>')).status).toBe('fail');
  });

  it('does not call an H1 empty that a script writes, unless the page was rendered', async () => {
    const html = `<h1 v-html="style('Topic')"></h1>`;
    expect(await run(html)).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    const rendered$ = createTestContext(page('', html)).$;
    expect((await run(html, { rendered$ })).status).toBe('fail');
  });
});

describe('core-favicon-present', () => {
  it('says that only an apple-touch-icon is there', async () => {
    const result = await faviconPresentRule.run(at('https://example.com/', page('<link rel="apple-touch-icon" href="/t.png">')));
    expect(result).toMatchObject({ status: 'fail', message: 'No <link rel="icon"> in the document, only an apple-touch-icon' });
  });
});

describe('core-nosnippet', () => {
  it('has nothing to say about a page that is not in the results', async () => {
    const robots = (content: string) => at('https://example.com/a', page(`<meta name="robots" content="${content}">`));
    expect(await nosnippetRule.run(robots('noindex,nosnippet'))).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect((await nosnippetRule.run(robots('nosnippet'))).status).toBe('warn');
  });
});

describe('a canonical that lists the query parameters in another order', () => {
  it('names the page itself', async () => {
    const html = page(`<meta name="robots" content="noindex">${canonical('https://example.com/search?q=&type=product')}`);
    expect((await canonicalToNoindexRule.run(at('https://example.com/search?type=product&q=', html))).status).toBe('pass');
    expect((await canonicalLoopRule.run(at('https://example.com/search?type=product&q=', html))).status).toBe('pass');
    expect((await canonicalToNoindexRule.run(at('https://example.com/search?type=article&q=', html))).status).toBe('warn');
  });
});

describe('core-canonical-loop suggests no address that cannot be indexed', () => {
  const advice = async (final: string, answers: Record<string, { status: number; location?: string }>, robots = '') => {
    const info = async (url: string) => (answers[url] ? { url, finalUrl: url, headers: {}, ...answers[url] } : undefined);
    const urls = { firstHop: info, known: async (url: string) => ({ first: await info(url) }) } as unknown as UrlRequester;
    const html = page(`${robots}${canonical('https://example.com/shop')}`);
    return (await canonicalLoopRule.run(at(final, html, { urls }))).details?.recommendation;
  };

  it('says so when the address answers with an error or is noindex', async () => {
    const to = 'https://example.com/en/shop';
    const redirect = { 'https://example.com/shop': { status: 301, location: to } };
    expect(await advice('https://example.com/a', { ...redirect, [to]: { status: 404 } })).toBe(`Point the canonical at this page: ${to} answers with an error.`);
    expect(await advice('https://example.com/a', { ...redirect, [to]: { status: 200 } })).toContain(`Point the canonical at ${to}, or`);
    expect(await advice('https://example.com/a', redirect)).toContain(`Point the canonical at ${to}, or`);
    expect(await advice(to, redirect, '<meta name="robots" content="noindex">')).toContain('without redirecting');
    expect(await advice(to, redirect)).toBe(`Point the canonical at this page's own URL (${to}).`);
  });
});

describe('core-title-unique', () => {
  const html = (title: string, { lang = 'en', head = '', text = title } = {}) =>
    `<html lang="${lang}"><head><title>${title}</title>${head}</head><body><p>${text} ${WORDS}</p></body></html>`;
  const recommendation = async (pages: Parameters<typeof createTestSite>[0]) => {
    const { contexts } = await createTestSite(pages);
    const result = await titleUniqueRule.run(contexts.get(pages[0].url)!);
    return { status: result.status, message: result.message, fix: String(result.details?.recommendation ?? '') };
  };

  it('does not compare region versions that hreflang names by the address they redirect to', async () => {
    const alternates = '<link rel="alternate" hreflang="en-gb" href="https://example.com/uk/band-pro"><link rel="alternate" hreflang="en-au" href="https://example.com/au/band-pro">';
    const pages = ['uk', 'au'].map((region) => ({
      url: `https://example.com/${region}/band`,
      redirectsTo: `https://example.com/${region}/band-pro`,
      html: html('Band', { head: alternates }),
    }));
    expect((await recommendation(pages)).status).toBe('pass');
    expect((await recommendation(pages.map((one) => ({ ...one, html: html('Band') })))).status).toBe('warn');
  });

  it('asks a second address of the page for a redirect or a canonical, a translation for hreflang', async () => {
    const url = 'https://example.com/guide';
    const own = { url, html: html('Guide') };
    expect((await recommendation([own, { url: `${url}.html`, html: html('Guide') }])).fix).toContain('hold the same page');
    expect((await recommendation([own, { url: 'https://example.com/de/leitfaden', html: html('Guide', { lang: 'de-DE', text: 'Anders' }) }])).fix).toContain('hreflang');
    expect((await recommendation([own, { url: 'https://example.com/other', html: html('Guide', { lang: 'en-GB', text: 'Other' }) }])).fix).toContain('Create unique');
  });

  it('says that the served title was compared when a script writes another', async () => {
    const script = "<script>$(document).prop('title', 'Exhibition');</script>";
    const [a, b] = ['a', 'b'].map((path) => ({ url: `https://example.com/${path}`, html: html('Museum', { head: script, text: path }) }));
    expect((await recommendation([a, b])).message).toBe('Duplicate title found on 2 pages, in the HTML the server sends; a script on this page writes another title, which was not read');
  });
});

describe('the key of an address', () => {
  it('stays the same when it is normalized again', () => {
    const filter = new UrlFilter();
    for (const url of ['https://example.com/a', 'https://example.com/a/', 'https://example.com/a//']) {
      const key = filter.normalizeUrl(url);
      expect(filter.normalizeUrl(key)).toBe(key);
    }
    expect(filter.normalizeUrl('https://example.com/a/')).toBe('https://example.com/a');
  });
});
