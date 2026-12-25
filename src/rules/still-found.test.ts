/**
 * What the rules must still catch. Correcting false alarms made these rules
 * pass, or say "not measured", on whole real sites; each case here is a page
 * broken on purpose, so a rule that stopped looking fails this file.
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import * as cheerio from 'cheerio';
import { createAuditContext } from '../crawler/fetcher.js';
import type { AuditContext, RuleResult } from '../types.js';
import { createTestSite } from './test-context.js';
import { getRuleById } from './registry.js';
import './loader.js';

const HOME = 'https://example.com/';
const POST = 'https://example.com/blog/post';
type Extra = { url?: string; headers?: Record<string, string>; context?: Partial<AuditContext> };

async function run(ruleId: string, html: string, { url = HOME, headers = {}, context = {} }: Extra = {}): Promise<RuleResult> {
  const page = createAuditContext(url, { html, $: cheerio.load(html), headers, statusCode: 200, responseTime: 100 }, {});
  return await getRuleById(ruleId)!.run(Object.assign(page, context));
}

const doc = (body: string, head = '') => `<!doctype html><html lang="en"><head><title>Example page</title>${head}</head><body>${body}</body></html>`;
const ld = (data: unknown) => doc('<p>Text</p>', `<script type="application/ld+json">${JSON.stringify(data)}</script>`);
const css = '<link rel="stylesheet" href="/a.css">';
const words = 'Text long enough to wrap on a phone. '.repeat(6);

type Case = [rule: string, what: string, html: string, status: RuleResult['status'], extra?: Extra];

const CASES: Case[] = [
  // Without a render: what the HTML alone proves
  ['mobile-interstitials', 'an overlay fixed over the screen by its style', doc('<div style="position:fixed;inset:0">Join our list</div>'), 'fail'],
  ['mobile-interstitials', 'an overlay fixed over the screen by utility classes', doc('<div class="fixed inset-0 z-50">Join our list</div>'), 'fail'],
  ['mobile-interstitials', 'the same overlay closed', doc('<div class="fixed inset-0 z-50 hidden">Join our list</div>'), 'pass'],
  ['mobile-interstitials', 'an open dialog', doc('<dialog open>Join our list</dialog>'), 'warn'],
  ['mobile-interstitials', 'a modal in its open state', doc('<div class="modal fade show">Join our list</div>'), 'warn'],
  ['mobile-interstitials', 'a script that opens a dialog on load', doc('<script>document.addEventListener("DOMContentLoaded", () => { box.showModal(); });</script>'), 'warn'],
  ['mobile-interstitials', 'a payload that quotes such a script', doc('<script>self.__next_f.push([1,"DOMContentLoaded showModal()"])</script>'), 'pass'],
  ['mobile-interstitials', 'a popup only the rendered page has', doc('<p>Text</p>'), 'fail', { context: { rendered$: cheerio.load(doc('<div class="popup" style="position:fixed;top:0;bottom:0">Join</div>')) } }],
  ['mobile-horizontal-scroll', 'a block fixed wider than a phone', doc('<div style="width:900px">Text</div>', css), 'warn'],
  ['mobile-horizontal-scroll', 'a block of 420px', doc('<div style="width:420px">Text</div>', css), 'warn'],
  ['mobile-horizontal-scroll', 'a table with a wide width attribute', doc('<table width="800"><tr><td>1</td></tr></table>', css), 'warn'],
  ['mobile-horizontal-scroll', 'a wide image and iframe with no stylesheet', doc('<img src="/a.png" width="1200"><iframe src="/v" width="800"></iframe>'), 'warn'],
  ['mobile-horizontal-scroll', 'the same image with a stylesheet', doc('<img src="/a.png" width="1200">', css), 'pass'],
  ['mobile-horizontal-scroll', 'a long <pre> line with no stylesheet', doc(`<pre>${'x'.repeat(200)}</pre>`), 'warn'],
  ['mobile-font-size', 'a base font size of 10px in the page CSS', doc('<p>Text</p>', '<style>body{font-size:10px}</style>'), 'fail'],
  ['mobile-font-size', 'the same size for print only', doc('<p>Text</p>', '<style>@media print{body{font-size:10px}}</style>'), 'not-measured'],
  ['mobile-font-size', 'most text under 12px', doc('<p style="font-size:9px">All of the text on this page</p>'), 'fail'],
  ['mobile-font-size', 'some text under 12px', doc(`<p>${words}</p><small style="font-size:10px">Terms apply</small>`), 'warn'],
  ['mobile-font-size', 'a paragraph with lines set at 1', doc(`<p style="line-height:1">${words}</p>`), 'warn'],
  ['a11y-touch-targets', 'a button sized 16px by its own style', doc('<button style="width:16px;height:16px">x</button>'), 'warn'],
  ['a11y-touch-targets', 'a button sized 16px in the page CSS', doc('<button>x</button>', '<style>button{height:16px}</style>'), 'warn'],
  ['a11y-touch-targets', 'a height that does nothing on an inline link', doc('<a href="/a">x</a>', '<style>a{height:16px}</style>'), 'not-measured'],
  ['perf-lcp-hints', 'an image preloaded at high priority and lazy', doc('<img src="/hero.webp" loading="lazy">', '<link rel="preload" as="image" href="/hero.webp" fetchpriority="high">'), 'fail'],
  ['perf-lcp-hints', 'a second, lazy copy of a preloaded image', doc('<img src="/hero.webp"><img src="/hero.webp" loading="lazy">', '<link rel="preload" as="image" href="/hero.webp" fetchpriority="high">'), 'not-measured'],
  ['perf-lazy-above-fold', 'an image both lazy and high priority', doc('<img src="/hero.webp" loading="lazy" fetchpriority="high">'), 'fail'],
  // Rules that pass on every page of the four sites
  ['htmlval-size-limit', 'a document of 1.6 MB', doc(`<p>${'a'.repeat(1.6 * 1024 * 1024)}</p>`), 'warn'],
  ['htmlval-size-limit', 'a document over 2 MB', doc(`<p>${'a'.repeat(2.1 * 1024 * 1024)}</p>`), 'fail'],
  ['perf-page-weight', 'a document of 260 KB, once htmlval-size-limit too', doc(`<p>${'a'.repeat(260 * 1024)}</p>`), 'warn'],
  ['perf-page-weight', 'a document of 520 KB, once htmlval-size-limit too', doc(`<p>${'a'.repeat(520 * 1024)}</p>`), 'fail'],
  ['eeat-disclaimers', 'medical advice with no disclaimer', doc(`<h1>Diabetes treatment</h1><p>${'Diabetes symptoms, medication and dosage for patients. '.repeat(4)}</p>`), 'warn'],
  ['eeat-disclaimers', 'a clinic page in everyday words', doc(`<h1>Our clinic</h1><p>${'The doctor and the nurse see patients for treatment. '.repeat(4)}</p>`), 'warn'],
  ['images-alt-quality', 'an alt that is a file name', doc('<img src="/a.jpg" alt="IMG_1234.jpg">'), 'warn'],
  ['images-alt-quality', 'an alt with no words', doc('<img src="/a.jpg" alt="-">'), 'warn'],
  ['images-alt-length', 'an alt of 200 characters, once images-alt-quality too', doc(`<img src="/a.jpg" alt="${'Long words here '.repeat(13)}">`), 'warn'],
  ['content-broken-html', 'a block inside a <span>', doc('<span><div>Text</div></span>'), 'warn'],
  ['content-broken-html', 'many structural errors', doc('<span><div>a</div></span><em><p>b</p></em><b><ul><li>c</li></ul></b><center>d</center><font>e</font>'), 'fail'],
  ['links-invalid', 'a link with an empty href, once content-broken-html too', doc('<a href="">Text</a>'), 'warn'],
  ['a11y-duplicate-id', 'a duplicate ID, once content-broken-html too', doc('<p id="a">1</p><p id="a">2</p>'), 'warn'],
  ['a11y-form-labels', 'an input with no label, once content-broken-html too', doc('<form><input type="text"></form>'), 'fail'],
  ['a11y-button-name', 'a button with no name, once content-broken-html too', doc('<button></button>'), 'warn'],
  ['a11y-empty-heading', 'an empty heading, once content-broken-html too', doc('<h1>Page</h1><h2></h2>'), 'fail'],
  ['images-picture-element', 'a <picture> with no fallback <img>', doc('<picture><source srcset="/a.webp" type="image/webp"></picture>'), 'fail'],
  ['images-filename-quality', 'a camera file name', doc('<img src="/IMG_1234.jpg" alt="A"><img src="/DSC00012.jpg" alt="B">'), 'warn'],
  ['links-excessive', 'a page of 1,100 links', doc(Array.from({ length: 1100 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('')), 'warn'],
  ['mobile-viewport-width', 'a viewport that fixes the width', doc('<p>Text</p>', '<meta name="viewport" content="width=1024">'), 'fail'],
  ['mobile-viewport-content', 'a viewport that starts zoomed out', doc('<p>Text</p>', '<meta name="viewport" content="width=device-width, initial-scale=0.5">'), 'warn'],
  ['schema-required-fields', 'a HowTo with no steps', ld({ '@context': 'https://schema.org', '@type': 'HowTo', name: 'Do it' }), 'fail'],
  ['schema-required-fields', 'a job with no date', ld({ '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Cook', description: 'Cook' }), 'fail'],
  ['schema-organization', 'an organization with no name', ld({ '@context': 'https://schema.org', '@type': 'Organization', url: HOME }), 'warn'],
  ['schema-product', 'a product with no name', ld({ '@context': 'https://schema.org', '@type': 'Product', offers: { '@type': 'Offer', price: 1, priceCurrency: 'EUR' } }), 'fail'],
  ['eeat-author-byline', 'an article with no author', doc('<h1>Post</h1><p>Text</p>'), 'warn', { url: POST }],
  ['eeat-content-dates', 'an article with no date', doc('<h1>Post</h1><p>Text</p>'), 'warn', { url: POST }],
  ['technical-form-get-method', 'a password sent in the URL', doc('<form method="get" action="/login"><input type="password" name="p"></form>'), 'warn'],
];

describe('a page broken on purpose is still found', () => {
  it.each(CASES)('%s: %s', async (rule, _what, html, status, extra) => {
    const result = await run(rule, html, extra);
    expect({ status: result.status, message: result.message }).toMatchObject({ status });
  });
});

/** Rules that never warned on the four sites and that no other test made warn */
const alt = (lang: string, href: string) => `<link rel="alternate" hreflang="${lang}" href="${href}">`;
const HEADED = doc('<h1>Page</h1>', '<meta name="description" content="About the page"><link rel="canonical" href="https://example.com/">');
const EMPTY = doc('<div id="root"></div>').replace('<title>Example page</title>', '');
/** What the browser made of a page the server sent empty, or the other way round */
const rendered = (html: string): Extra => ({ context: { renderedHtml: html, rendered$: cheerio.load(html) } });
const sitemap = (...urls: string[]): Extra => ({
  context: {
    sitemapContent: `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((loc) => `<url><loc>${loc}</loc></url>`).join('')}</urlset>`,
    sitemapUrls: urls,
  },
});
const robots = (robotsTxtContent: string): Extra => ({ context: { robotsTxtContent } });
const at = (path: string): Extra => ({ url: `https://example.com${path}` });

const SILENT: Array<[rule: string, what: string, html: string, extra?: Extra]> = [
  ['core-viewport-present', 'no viewport', doc('')],
  ['core-h1-present', 'no H1', doc('<p>Text</p>')],
  ['core-h1-single', 'two H1s', doc('<h1>One</h1><h1>Two</h1>')],
  ['core-canonical-to-homepage', 'an article canonical to the homepage', doc('', `<link rel="canonical" href="${HOME}">`), at('/blog/post')],
  ['core-canonical-http-mismatch', 'an http canonical on an https page', doc('', '<link rel="canonical" href="http://example.com/">')],
  ['technical-url-structure', 'underscores and capitals', doc(''), at('/My_Page_Name')],
  ['technical-server-error', 'a 503 answer', doc(''), { context: { statusCode: 503 } }],
  ['technical-4xx-non-404', 'a 403 answer', doc(''), { context: { statusCode: 403 } }],
  ['technical-timeout', 'an answer after 20 seconds', doc(''), { context: { responseTime: 20_000 } }],
  ['technical-bad-content-type', 'HTML sent as plain text', doc(''), { headers: { 'content-type': 'text/plain' } }],
  ['perf-font-loading', 'a font face without font-display', doc('', '<style>@font-face{font-family:A;src:url(/a.woff2)}</style>')],
  ['perf-text-compression', 'an uncompressed page', doc('<p>Text</p>'.repeat(500)), { headers: { 'content-type': 'text/html' } }],
  ['perf-brotli', 'a page sent with gzip', doc('<p>Text</p>'.repeat(500)), { headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' } }],
  ['links-internal-present', 'no internal link', doc('<a href="https://example.net/">Elsewhere</a>')],
  ['links-dead-end-pages', 'no link at all', doc('<p>Text</p>')],
  ['links-tel-mailto', 'a mailto without an address', doc('<a href="mailto:nobody">Write</a><a href="tel:abc">Call</a>')],
  ['links-local-file', 'a link to a local file', doc('<a href="file:///C:/a.doc">File</a>')],
  ['links-whitespace-href', 'spaces around an href', doc('<a href=" /a ">A</a>')],
  ['images-alt-present', 'an image without alt', doc('<img src="/a.jpg">')],
  ['images-background-seo', 'a photo as a background', doc('<div style="background-image:url(/product-photo.jpg)"></div><div style="background-image:url(/hero.jpg)"></div><div style="background-image:url(/team.jpg)"></div>')],
  ['security-form-https', 'a form sent over http', doc('<form action="http://example.com/send"></form>')],
  ['security-leaked-secrets', 'a key in a script', doc(`<script>const key = "${['AKIA', 'QWERTYUIOPASDFGH'].join('')}";</script>`)],
  ['security-password-http', 'a password field over http', doc('<input type="password">'), { url: 'http://example.com/login' }],
  ['security-protocol-relative', 'a script from //', doc('<script src="//cdn.example.net/a.js"></script>')],
  ['schema-valid', 'broken JSON-LD', doc('', '<script type="application/ld+json">{"@type":</script>')],
  ['schema-faq', 'an FAQ without questions', ld({ '@context': 'https://schema.org', '@type': 'FAQPage' })],
  ['schema-local-business', 'a restaurant without an address', ld({ '@context': 'https://schema.org', '@type': 'Restaurant', name: 'R' })],
  ['social-og-title', 'no og:title', doc('')],
  ['social-twitter-card', 'an unknown card type', doc('', '<meta name="twitter:card" content="huge">')],
  ['a11y-zoom-disabled', 'zoom switched off', doc('', '<meta name="viewport" content="width=device-width, user-scalable=no">')],
  ['i18n-lang-attribute', 'no lang', doc('').replace(' lang="en"', '')],
  ['i18n-hreflang-return-links', 'annotations that leave the page itself out', doc('', alt('de', `${HOME}de`) + alt('fr', `${HOME}fr`))],
  ['i18n-hreflang-to-non-canonical', 'annotations on a page canonical elsewhere', doc('', `<link rel="canonical" href="${HOME}other">${alt('en', HOME)}${alt('de', `${HOME}de`)}`)],
  ['i18n-hreflang-lang-mismatch', 'a page that calls itself French in hreflang', doc('', alt('fr', HOME) + alt('de', `${HOME}de`))],
  ['i18n-hreflang-multiple-methods', 'annotations in the HTML and the header', doc('', alt('en', HOME)), { headers: { link: `<${HOME}de>; rel="alternate"; hreflang="de"` } }],
  ['crawl-sitemap-domain', 'a sitemap entry on another host', doc(''), sitemap(HOME, 'https://example.net/a')],
  ['crawl-sitemap-size-limit', 'a sitemap over 50 MB', doc(''), { context: { sitemapContent: 'a'.repeat(51 * 1024 * 1024), sitemapUrls: [HOME] } }],
  ['crawl-sitemap-duplicate-urls', 'one URL twice', doc(''), sitemap(`${HOME}a`, `${HOME}a`)],
  ['crawl-blocked-resources', 'styles blocked by robots.txt', doc('', '<link rel="stylesheet" href="/css/a.css">'), robots('User-agent: *\nDisallow: /css/')],
  ['js-blocked-resources', 'scripts blocked by robots.txt', doc('<script src="/js/a.js"></script>'), robots('User-agent: *\nDisallow: /js/')],
  ['crawl-crawl-delay', 'a crawl delay of 30 seconds', doc(''), robots('User-agent: *\nCrawl-delay: 30')],
  ['crawl-sitemap-in-robotstxt', 'robots.txt without a sitemap', doc(''), robots('User-agent: *\nDisallow:')],
  ['crawl-pagination-broken', 'a next link that is no URL', doc('', '<link rel="next" href="http://">')],
  ['crawl-pagination-loop', 'a next link to the page itself', doc('', '<link rel="next" href="https://example.com/list?page=2">'), at('/list?page=2')],
  ['crawl-pagination-sequence', 'one URL as next and previous', doc('', '<link rel="next" href="/list?page=3"><link rel="prev" href="/list?page=3">'), at('/list?page=2')],
  ['crawl-pagination-noindex', 'a noindex page 2', doc('', '<meta name="robots" content="noindex"><link rel="prev" href="/list?page=1">'), at('/list?page=2')],
  ['crawl-pagination-orphaned', 'page 2 without next or previous', doc(''), at('/list?page=2')],
  ['crawl-sitemap-lastmod', 'a lastmod that is no date', doc(''), { context: { sitemapEntries: [{ loc: HOME, lastmod: 'yesterday' }] } }],
  ['url-uppercase', 'capitals', doc(''), at('/About')],
  ['url-underscores', 'underscores', doc(''), at('/my_page')],
  ['url-double-slash', 'two slashes', doc(''), at('/a//b')],
  ['url-spaces', 'an encoded space', doc(''), at('/my%20page')],
  ['url-non-ascii', 'letters outside ASCII', doc(''), at('/caf%C3%A9')],
  ['url-repetitive-path', 'one folder twice', doc(''), at('/blog/blog/post')],
  ['url-session-ids', 'a session in the URL', doc(''), at('/a?PHPSESSID=abcdef1234567890abcdef1234567890')],
  ['url-internal-search', 'a search results page', doc(''), at('/search?q=shoes')],
  ['redirect-javascript', 'a redirect by script', doc('<script>window.location.href = "https://example.com/new";</script>')],
  ['htmlval-missing-doctype', 'no doctype', '<html><head><title>T</title></head><body></body></html>'],
  ['htmlval-missing-charset', 'no charset', doc('')],
  ['htmlval-lorem-ipsum', 'filler text', doc('<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>')],
  ['htmlval-multiple-titles', 'two titles', doc('', '<title>Second</title>')],
  ['htmlval-multiple-descriptions', 'two descriptions', doc('', '<meta name="description" content="A"><meta name="description" content="B">')],
  ['js-rendered-title', 'no title after the scripts ran', HEADED, rendered(EMPTY)],
  ['js-rendered-description', 'no description after the scripts ran', HEADED, rendered(EMPTY)],
  ['js-rendered-h1', 'no H1 after the scripts ran', HEADED, rendered(EMPTY)],
  ['js-rendered-canonical', 'no canonical after the scripts ran', HEADED, rendered(EMPTY)],
  ['js-canonical-mismatch', 'a canonical a script changed', HEADED, rendered(HEADED.replace('href="https://example.com/"', 'href="https://example.com/b"'))],
  ['js-title-modified', 'a title a script changed', HEADED, rendered(HEADED.replace('Example page', 'Another name entirely'))],
  ['js-description-modified', 'a description a script changed', HEADED, rendered(HEADED.replace('About the page', 'Something else entirely'))],
  ['js-h1-modified', 'an H1 a script changed', HEADED, rendered(HEADED.replace('<h1>Page', '<h1>Another heading'))],
  ['js-rendered-content', 'text only a script writes', EMPTY, rendered(doc(`<p>${words.repeat(20)}</p>`))],
  ['js-rendered-links', 'links only a script writes', EMPTY, rendered(doc(Array.from({ length: 30 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('')))],
  ['js-ssr-check', 'an empty application shell', EMPTY.replace('</body>', '<script src="/app.js"></script></body>'), rendered(doc(`<p>${words.repeat(20)}</p>`))],
];

describe('a rule that stayed silent on real sites still speaks', () => {
  it.each(SILENT)('%s: %s', async (rule, _what, html, extra) => {
    const result = await run(rule, html, extra);
    expect(['warn', 'fail'], `${result.status}: ${result.message}`).toContain(result.status);
  });
});

describe('a site that answers wrongly is still found', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['technical-robots-txt-exists', 'no robots.txt', 404, 'Not found', {}],
    ['technical-robots-txt-valid', 'a robots.txt with no directive', 200, 'hello there', {}],
    ['technical-sitemap-exists', 'no sitemap', 404, 'Not found', {}],
    ['technical-sitemap-valid', 'a sitemap that is not XML', 200, 'hello there', {}],
    ['technical-404-page', 'a missing page answered 200', 200, '<html><body>Welcome</body></html>', {}],
    ['security-https-redirect', 'http that stays http', 200, 'ok', {}],
    ['geo-rsl-license', 'a license that is missing', 404, 'Not found', robots('License: https://example.com/license.xml\nUser-agent: *').context],
  ] as Array<[string, string, number, string, Partial<AuditContext>]>)('%s: %s', async (rule, _what, status, body, context) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status, headers: { 'content-type': 'text/plain' } })));
    const result = await run(rule, doc(''), { context });
    expect(['warn', 'fail'], `${result.status}: ${result.message}`).toContain(result.status);
  });
});

describe('whole-crawl rules answer on a crawl that read the site', () => {
  const orphans = async (linked: string[], extra: Partial<AuditContext> = {}) => {
    const { site, contexts } = await createTestSite([
      { url: HOME, html: doc('') },
      { url: `${HOME}a`, html: doc('') },
    ]);
    site.inboundLinksByUrl = new Map(linked.map((path) => [`${HOME}${path}`, new Set([HOME])]));
    const context = Object.assign(contexts.get(HOME)!, { site, sitemapUrls: [HOME, `${HOME}a`, `${HOME}orphan`] }, extra);
    return await getRuleById('crawl-sitemap-orphan-urls')!.run(context);
  };

  it('names a sitemap URL that no page links to', async () => {
    const result = await orphans(['a']);
    expect(result.status).toBe('warn');
    expect(result.details?.['orphanUrls']).toEqual([`${HOME}orphan`]);
  });

  it('is not stopped by links to files or to pages robots.txt blocks', async () => {
    const result = await orphans(['a', 'guide.pdf', 'private/x'], { robotsTxtContent: 'User-agent: *\nDisallow: /private/' });
    expect(result.status).toBe('warn');
  });

  it('is not measured when linked pages were left unread', async () => {
    expect((await orphans(['a', 'b', 'c'])).status).toBe('not-measured');
  });

  it('finds an hreflang target of another language that is noindex', async () => {
    const { site, contexts } = await createTestSite([
      { url: HOME, html: doc('', `<link rel="alternate" hreflang="en" href="${HOME}"><link rel="alternate" hreflang="de" href="${HOME}de">`) },
      { url: `${HOME}de`, html: doc('', '<meta name="robots" content="noindex">') },
    ]);
    const result = await getRuleById('crawl-hreflang-to-noindex')!.run(Object.assign(contexts.get(HOME)!, { site }));
    expect(['warn', 'fail']).toContain(result.status);
  });
});

describe('links-redirect-chains reads every link', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('finds a redirect after the first 20 links', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.endsWith('/old')) return new Response('ok', { status: 200 });
      // A request that follows redirects sees only where it ended
      if (init?.redirect !== 'manual') return Object.defineProperty(new Response('ok', { status: 200 }), 'url', { value: 'https://example.com/new' });
      return new Response(null, { status: 301, headers: { location: 'https://example.com/new' } });
    }));
    const links = Array.from({ length: 25 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('') + '<a href="/old">Old</a>';
    const result = await run('links-redirect-chains', doc(links));
    expect({ status: result.status, message: result.message }).toMatchObject({ status: 'warn' });
    expect(JSON.stringify(result.details)).toContain('https://example.com/old');
  });
});

describe('images-size reads what the server states', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('warns about a file over 200 KB', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200, headers: { 'content-length': '400000', 'content-type': 'image/png' } })));
    const result = await run('images-size', doc('<img src="/a.png" alt="A">'));
    expect({ status: result.status, message: result.message }).toMatchObject({ status: 'warn' });
  });
});
