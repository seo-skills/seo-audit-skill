/**
 * What the rules must still catch. Correcting false alarms made these rules
 * pass, or say "not measured", on whole real sites; each case here is a page
 * broken on purpose, so a rule that stopped looking fails this file.
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import * as cheerio from 'cheerio';
import { createAuditContext } from '../crawler/fetcher.js';
import type { AuditContext, RuleResult } from '../types.js';
import { createTestSite } from '../testing/test-context.js';
import { countsTowardScore } from './define-rule.js';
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
/** This many KB of text that compresses to about three quarters */
const noise = (kb: number) => Array.from({ length: kb * 16 }, (_, i) => createHash('sha384').update(String(i)).digest('base64')).join('');
const css = '<link rel="stylesheet" href="/a.css">';
const phone = '<meta name="viewport" content="width=device-width, initial-scale=1">';
const words = 'Text long enough to wrap on a phone. '.repeat(6);

const letters = (i: number) => String.fromCharCode(97 + (i % 26), 97 + ((i * 7) % 26), 97 + ((i * 11) % 26));
const wordFor = letters;
/** English text of 240 words, no content word of which is common */
const englishProse = Array.from({ length: 40 }, (_, i) => `the ${letters(i)}ment of a ${letters(i + 3)}tion and ${letters(i + 40)}ness is in ${letters(i + 5)}ery for ${letters(i + 9)}ing`).join('. ');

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
  ['mobile-horizontal-scroll', 'a block fixed wider than a phone', doc('<div style="width:900px">Text</div>', phone + css), 'warn'],
  ['mobile-horizontal-scroll', 'a block of 420px', doc('<div style="width:420px">Text</div>', phone + css), 'warn'],
  ['mobile-horizontal-scroll', 'a table with a wide width attribute', doc('<table width="800"><tr><td>1</td></tr></table>', phone + css), 'warn'],
  ['mobile-horizontal-scroll', 'a wide image and iframe with no stylesheet', doc('<img src="/a.png" width="1200"><iframe src="/v" width="800"></iframe>', phone), 'warn'],
  ['mobile-horizontal-scroll', 'the same image with a stylesheet', doc('<img src="/a.png" width="1200">', phone + css), 'not-measured'],
  ['mobile-horizontal-scroll', 'a long <pre> line with no stylesheet', doc(`<pre>${'x'.repeat(200)}</pre>`, phone), 'warn'],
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
  ['core-canonical-external', 'a canonical on a sister brand', doc('', '<link rel="canonical" href="https://example.net/a">'), 'pass'],
  ['core-canonical-external', 'a preview of a site that names its own host', doc('', '<link rel="canonical" href="https://shop.vercel.app/">'), 'pass', { url: 'https://shop-git-main.vercel.app/' }],
  ['core-canonical-external', 'no canonical to compare', doc(''), 'not-measured'],
  // Rules that pass on every page of the four sites
  ['htmlval-size-limit', 'a document of 1.6 MB', doc(`<p>${'a'.repeat(1.6 * 1024 * 1024)}</p>`), 'warn'],
  ['htmlval-size-limit', 'a document over 2 MB', doc(`<p>${'a'.repeat(2.1 * 1024 * 1024)}</p>`), 'fail'],
  ['perf-page-weight', 'a document of 150 KB once compressed', doc(`<p>${noise(200)}</p>`), 'warn'],
  ['perf-page-weight', 'a document of 370 KB once compressed', doc(`<p>${noise(500)}</p>`), 'fail'],
  ['perf-page-weight', 'a document of 520 KB that downloads as a few', doc(`<p>${'Words of a page. '.repeat(31_000)}</p>`), 'pass'],
  ['eeat-disclaimers', 'medical advice with no disclaimer', doc(`<h1>Diabetes treatment</h1><p>${'Diabetes symptoms, medication and dosage for patients. '.repeat(4)}</p>`, '<script type="application/ld+json">{"@type":"MedicalWebPage"}</script>'), 'warn'],
  ['eeat-disclaimers', 'a clinic page in everyday words', doc(`<h1>Our clinic</h1><p>${'The doctor and the nurse see patients for treatment. '.repeat(4)}</p>`), 'not-measured'],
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
  ['core-canonical-present', 'no canonical', doc('<h1>Page</h1>'), 'fail'],
  ['core-canonical-valid', 'a canonical that is no URL', doc('', '<link rel="canonical" href="http://">'), 'fail'],
  ['url-stop-words', 'a path made of stop words', doc(''), 'warn', { url: 'https://example.com/how-to-get-the-most-out-of-the-app' }],
  ['links-nofollow-appropriate', 'a paid link without a rel', doc('<p>Sponsored: <a href="https://example.net/">Sponsored partner offer</a></p>'), 'warn'],
  ['perf-cache-policy', 'an answer with no caching header', doc('<p>Text</p>'), 'warn'],
  ['a11y-aria-required', 'a tab outside a tab list', doc('<div role="tab" tabindex="0">Prices</div>'), 'warn'],
  ['a11y-color-contrast', 'grey text on white', doc('<p style="color:#ccc;background-color:#fff">Text</p>'), 'warn'],
  ['crawl-pagination-canonical', 'page 2 canonical to page 1', doc('', '<link rel="canonical" href="https://example.com/list"><link rel="prev" href="/list">'), 'fail', { url: 'https://example.com/list?page=2' }],
  ['mobile-viewport-content', 'a viewport that starts zoomed out', doc('<p>Text</p>', '<meta name="viewport" content="width=device-width, initial-scale=0.5">'), 'warn'],
  ['schema-required-fields', 'a HowTo with no steps', ld({ '@context': 'https://schema.org', '@type': 'HowTo', name: 'Do it' }), 'fail'],
  ['schema-required-fields', 'a job with no date', ld({ '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Cook', description: 'Cook' }), 'fail'],
  ['schema-organization', 'an organization with no name', ld({ '@context': 'https://schema.org', '@type': 'Organization', url: HOME }), 'warn'],
  ['schema-product', 'a product with no name', ld({ '@context': 'https://schema.org', '@type': 'Product', offers: { '@type': 'Offer', price: 1, priceCurrency: 'EUR' } }), 'fail'],
  ['eeat-author-byline', 'an article with no author', doc('<h1>Post</h1><p>Text</p>', '<script type="application/ld+json">{"@type":"BlogPosting","headline":"Post"}</script>'), 'warn', { url: POST }],
  ['eeat-content-dates', 'an article with no date', doc('<h1>Post</h1><p>Text</p>', '<script type="application/ld+json">{"@type":"BlogPosting","headline":"Post"}</script>'), 'warn', { url: POST }],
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
  ['core-canonical-external', 'a canonical left on localhost', doc('', '<link rel="canonical" href="http://localhost:3000/">')],
  ['core-canonical-external', 'a canonical on a private address', doc('', '<link rel="canonical" href="http://192.168.1.20/">')],
  ['core-canonical-external', "a canonical on the platform's own address", doc('', '<link rel="canonical" href="https://example-shop.myshopify.com/">')],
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

describe('a rule that can only pass', () => {
  it.each(['geo-noai-signals', 'eeat-ymyl-detection', 'eeat-trust-signals', 'redirect-resource', 'i18n-hreflang-x-default'])('%s is reported and adds no points', (id) => {
    const rule = getRuleById(id)!;
    expect(rule).toMatchObject({ advisory: true, informational: true });
    expect(countsTowardScore({ status: 'pass', weight: rule.weight, advisory: rule.advisory })).toBe(false);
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

  it('still lists them when linked pages were left unread, without scoring them', async () => {
    const result = await orphans(['a', 'b', 'c']);
    expect(result).toMatchObject({ status: 'warn', advisory: true });
    expect(result.message).toContain('read so far');
    expect(countsTowardScore(result)).toBe(false);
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

/**
 * Real problems that a corrected false alarm had silenced. Each has the look-alike
 * beside it that must stay quiet, so neither can come back alone.
 */
const HERO = '<img src="/assets/better-answers.webp" alt="" loading="lazy" width="1152" height="864" class="h-auto w-full">';
const nextFill = (src: string, sizes: string) =>
  `<img alt="" src="${src}" loading="lazy" decoding="async" data-nimg="fill" sizes="${sizes}" style="position:absolute;height:100%;width:100%">`;
const para = (words: number) => `<p>${'Support teams answer the same questions every day and write each answer again by hand. '.repeat(Math.ceil(words / 15))}</p>`;
const LONG = `<h1>AI in customer support</h1>${para(30)}<h2>What it is</h2>${para(240)}<h2>How it works</h2>${para(240)}<h2>What it costs</h2>${para(240)}`;
const STORY = 'https://example.com/ai-in-customer-support';
const OUTLINE = (css: string, body = '<button class="base cta">Buy</button>') =>
  doc(body, `<style>.cta{color:#fff;border:none;outline:none;cursor:pointer}${css}</style>`);
const CUSTOMERS = (alt: (n: number) => string) =>
  doc([1, 2, 3].map((n) => `<a href="/customers/${n}"><div><img src="/${n}.webp" alt="${alt(n)}"></div></a>`).join(''));
const YMYL = (title: string, text: string) => doc(`<h1>${title}</h1><p>${text}</p>`).replace('Example page', title);

const PAIRS: Case[] = [
  // The first large image after the headline is lazy
  ['perf-lazy-above-fold', 'a lazy screenshot right after the H1', doc(`<header><img src="/logo.png" width="120" height="30"></header><main><h1>Features</h1>${HERO}</main>`), 'warn'],
  ['perf-lazy-above-fold', 'the same screenshot after an introduction', doc(`<h1>Features</h1><p>${'Short introduction. '.repeat(9)}</p>${HERO}`), 'warn'],
  ['perf-lazy-above-fold', 'the same screenshot after a customer logo', doc(`<h1>Features</h1><img src="/desi-logo.png" loading="lazy" width="4000" height="966">${HERO}`), 'warn'],
  ['perf-lazy-above-fold', 'a lazy cover that writes no size', doc('<h1>Customer story</h1><img src="/images/acme-cover-image.webp" loading="lazy" alt="Acme">'), 'warn'],
  ['perf-lazy-above-fold', 'a lazy background across the top of the page', doc(`<div><p>Two years for the price of one until Friday</p><a href="/trial">Try it free</a><div>${nextFill('/bar-bg.svg', '100vw')}</div></div><h1>Pricing</h1>`), 'not-measured'],
  ['perf-lazy-above-fold', 'a lazy full-width cover at the top', doc(`<div>${nextFill('/home-cover.webp', '100vw')}</div><h1>Pricing</h1>`), 'warn'],
  ['perf-lazy-above-fold', 'a lazy full-width image in a tall block at the top', doc(`<div style="min-height:70vh">${nextFill('/team.webp', '100vw')}</div><h1>Pricing</h1>`), 'warn'],
  ['a11y-aria-labels', 'a link that holds only a zero-width joiner', doc('<a href="https://example.net/x">&zwj;</a>'), 'warn'],
  ['images-alt-quality', 'alt text that is a number', doc('<img src="/a.png" alt="1">'), 'warn'],
  ['content-reading-level', 'paragraphs of forty-word sentences', doc(`<p>${'The organisational implementation of interdepartmental communication methodologies necessitates comprehensive administrative consideration and the systematic evaluation of institutional responsibilities that the participating representatives have traditionally considered to be fundamentally incompatible with contemporary operational requirements and with the established expectations of the international regulatory authorities. '.repeat(6)}</p>`), 'warn'],
  ['eeat-disclaimers', 'an article on credit cards', doc('<h1>Best credit cards</h1><p>Compare credit cards by annual percentage rate.</p>').replace('Example page', 'Best credit cards'), 'not-measured', { url: POST }],
  ['eeat-disclaimers', 'an article on buying stocks', doc('<h1>How to invest in stocks</h1><p>Buy stocks.</p>').replace('Example page', 'How to invest in stocks'), 'not-measured', { url: POST }],
  ['eeat-disclaimers', 'a mortgage calculator', doc('<h1>Mortgage calculator</h1><p>Work out your mortgage payment.</p><input type="number">').replace('Example page', 'Mortgage calculator'), 'warn', { url: HOME + 'mortgage-calculator' }],
  ['content-placeholder-text', 'a merge tag left in a greeting', doc('<p>Hello {{first_name}}, welcome back</p>'), 'fail'],
  ['content-placeholder-text', 'a leftover beside a documented tag', doc('<p>Merge tags such as {{first_name}} are filled in.</p><p>Only {{ price }} today</p>'), 'fail'],
  ['content-placeholder-text', 'merge tags a page explains', doc('<p>Merge tags with a fallback, such as {{first_name | "there"}}.</p>'), 'pass'],
  ['content-placeholder-text', 'a leftover in a testimonial after an example', doc('<div><p>For example, we send two emails.</p></div><div><p>“{{quote}}”</p></div>'), 'fail'],
  ['content-placeholder-text', 'an example that runs over two paragraphs', doc('<p><b>Craft the reply</b>, e.g. <span>Your order {{1.order_id}} is</span></p><p><span>“{{1.fulfillment_status}}”.</span></p>'), 'pass'],
  ['content-placeholder-text', 'a prompt shown as an example', doc('<p>Craft the reply, e.g. Your order {{1.order_id}} was created on {{1.created_at}}.</p>'), 'pass'],
  ['content-keyword-stuffing', 'three terms repeated from line to line of the text', doc(`<p>${'cheap running shoes store<br>'.repeat(30)}</p><p>${englishProse}</p>`), 'warn'],
  ['content-keyword-stuffing', 'a video list with the length under each title', doc(`<ul>${Array.from({ length: 26 }, (_, i) => `<li>Lesson${wordFor(i)} setup <span>${40 + i} min</span> Watch recording</li>`).join('')}</ul><p>${englishProse}</p>`), 'pass'],
  ['schema-required-fields', 'a nested application without offers', ld({ '@type': 'WebPage', name: 'Popup', about: { '@type': 'SoftwareApplication', name: 'Popup', operatingSystem: 'Web' } }), 'fail'],
  ['schema-required-fields', 'a nested application that is only named', ld({ '@type': 'WebPage', name: 'Popup', about: { '@type': 'SoftwareApplication', name: 'Popup', url: HOME } }), 'not-measured'],
  ['schema-required-fields', "somebody else's application a guide is about", ld({ '@type': 'WebPage', name: 'How to add a form to Acme CMS', about: { '@type': 'SoftwareApplication', name: 'Acme CMS', operatingSystem: 'Web' } }), 'not-measured'],
  ['schema-required-fields', 'an application the page is mainly about', ld({ '@type': 'WebPage', name: 'Forms for your site', mainEntity: { '@type': 'SoftwareApplication', name: 'Popup', operatingSystem: 'Web' } }), 'fail'],
  ['schema-required-fields', 'the application a review is about', ld({ '@type': 'Review', itemReviewed: { '@type': 'SoftwareApplication', name: 'Popup', operatingSystem: 'Web' } }), 'not-measured'],
  ['eeat-editorial-policy', 'a story of a newspaper with no policy', doc('<h1>Post</h1>', '<script type="application/ld+json">{"@type":"BlogPosting","publisher":{"@type":"NewsMediaOrganization","name":"The Example"}}</script>'), 'warn', { url: POST }],
  ['eeat-editorial-policy', 'an integration page marked up as an article', ld({ '@type': 'Article', headline: 'Popup for Wix' }), 'not-measured', { url: HOME + 'integrations/wix' }],
  ['perf-lazy-above-fold', 'a wide lazy logo in slots of 153 to 198px', doc('<h1>Home</h1><img src="/acme.jpg" alt="Acme" loading="lazy" width="1160" height="231" sizes="(max-width: 479px) 161px, (max-width: 991px) 198px, 153px">'), 'not-measured'],
  ['perf-lazy-above-fold', 'the screenshot far below the H1', doc(`<h1>Features</h1><p>${'A long introduction. '.repeat(30)}</p>${HERO}`), 'not-measured'],
  ['perf-lazy-above-fold', 'an eager hero before a lazy screenshot', doc(`<h1>Features</h1><img src="/hero.webp" width="1200" height="800">${HERO}`), 'not-measured'],
  ['perf-lazy-above-fold', 'a video before the screenshot', doc(`<h1>Features</h1><video src="/tour.mp4"></video>${HERO}`), 'not-measured'],
  ['perf-lazy-above-fold', 'lazy icons and logos after the H1', doc('<h1>Home</h1><img src="/i.svg" loading="lazy" width="800"><img src="/logo.png" loading="lazy" width="4000" height="966"><img src="/check.webp" loading="lazy" width="14" height="14">'), 'not-measured'],
  ['perf-lazy-above-fold', 'a lazy logo slot of 100px', doc(`<h1>Home</h1>${nextFill('/brand-1.png', '100px')}`), 'not-measured'],
  ['perf-lazy-above-fold', 'the screenshot in a closed menu', doc(`<div style="display:none">${nextFill('/menu.webp', '100vw')}</div><h1>Home</h1>`), 'not-measured'],

  // Links with one name and several destinations
  ['a11y-identical-links-purpose', 'image links that share one alt', CUSTOMERS(() => 'testimonial'), 'warn'],
  ['a11y-identical-links-purpose', 'image links that each name their customer', CUSTOMERS((n) => `Customer ${n}`), 'pass'],
  ['a11y-identical-links-purpose', 'one Greek text for two pages', doc('<a href="/a">Περισσότερα</a><a href="/b">Περισσότερα</a>'), 'warn'],
  ['a11y-identical-links-purpose', 'two Chinese texts for two pages', doc('<a href="/a">价格</a><a href="/b">联系</a>'), 'pass'],
  ['a11y-identical-links-purpose', 'an image and a text that lead to one page', doc('<a href="/a"><img src="/a.webp" alt="Acme"></a><a href="https://example.com/a/">Acme</a>'), 'pass'],

  // A link that holds only a character nobody sees
  ['a11y-link-text', 'the same link with a label', doc('<a href="https://example.net/x" aria-label="Acme on X">&zwj;</a>'), 'pass'],
  ['links-anchor-text', 'text with a joiner inside a word', doc('<a href="/a">می‌خواهم</a>'), 'pass'],
  ['a11y-button-name', 'a button that holds a zero-width space', doc('<button>&#8203;</button>'), 'warn'],

  // The focus outline taken away through a class
  ['a11y-focus-visible', 'a button whose class removes the outline', OUTLINE(''), 'warn'],
  ['a11y-focus-visible', 'forty such controls, still one finding', OUTLINE('', '<button class="cta">Buy</button>'.repeat(40)), 'warn'],
  ['a11y-focus-visible', 'a class with its own focus style', OUTLINE('.cta:focus-visible{outline:2px solid blue}'), 'pass'],
  ['a11y-focus-visible', 'another class of the button that draws the focus', OUTLINE('.base:focus{box-shadow:0 0 0 3px blue}'), 'pass'],
  ['a11y-focus-visible', 'a focus style for everything', OUTLINE(':focus-visible{outline:2px solid blue}'), 'pass'],
  ['a11y-focus-visible', 'the class on a box nobody can focus', OUTLINE('', '<div class="cta">Text</div>'), 'pass'],

  // An article that nowhere says it is one
  ['eeat-author-byline', 'a long article that says it is one', doc(LONG, '<script type="application/ld+json">{"@type":"BlogPosting","headline":"Post"}</script>'), 'warn', { url: STORY }],
  ['eeat-content-dates', 'a long article that says it is one', doc(LONG, '<script type="application/ld+json">{"@type":"BlogPosting","headline":"Post"}</script>'), 'warn', { url: STORY }],
  ['eeat-author-byline', 'an entry of a guides section', doc(`<h1>How to start</h1>${para(180)}`), 'not-measured', { url: 'https://example.com/guides/how-to-start' }],
  ['eeat-content-dates', 'an entry of a learn section', doc(`<h1>How to start</h1>${para(180)}`), 'not-measured', { url: 'https://example.com/learn/how-to-start' }],
  ['eeat-author-byline', 'the index of a guides section', doc(`<h1>Guides</h1>${para(180)}`), 'not-measured', { url: 'https://example.com/guides/' }],
  ['eeat-author-byline', 'a long legal text', doc(LONG), 'not-measured', { url: 'https://example.com/terms-of-use' }],
  ['eeat-author-byline', 'a long privacy policy', doc(LONG), 'not-measured', { url: 'https://example.com/our-privacy-policy' }],
  ['eeat-author-byline', 'a calculator with a long explanation', doc(`${LONG}<form><input type="number"></form>`), 'not-measured', { url: 'https://example.com/work-out-your-tax' }],
  ['eeat-author-byline', 'a homepage with long text', doc(LONG), 'not-measured'],
  ['eeat-author-byline', 'a landing page with folded questions', doc(`${LONG}${'<details><summary>Q</summary>A</details>'.repeat(14)}`), 'not-measured', { url: 'https://example.com/ai-agent-for-shops' }],

  // Alt text and money topics
  ['images-alt-quality', 'an alt that is a number', doc('<img src="/a.jpg" alt="1">'), 'warn'],
  ['images-alt-quality', 'alts that say something with digits', doc('<img src="/a.jpg" alt="24/7"><img src="/b.jpg" alt="50%"><img src="/c.jpg" alt="G2">'), 'pass'],
  ['eeat-disclaimers', 'a crypto trading article', YMYL('Bitcoin and crypto trading strategies', 'Bitcoin moves fast. Crypto trading needs a plan, and day trading needs a stop.'), 'not-measured'],
  ['eeat-disclaimers', 'a credit card comparison', YMYL('Best credit cards', 'Credit cards differ in their interest rate and in what they cost a year.'), 'not-measured'],
  ['eeat-disclaimers', 'an article on buying stocks', YMYL('How to invest in stocks', 'Open an account, choose stocks and keep them for years.'), 'not-measured'],
  ['eeat-disclaimers', 'a mortgage calculator', YMYL('Mortgage calculator', 'Enter the loan and the interest rate to see what the mortgage costs a month.').replace('</p>', '</p><input type="number">'), 'warn'],
  ['eeat-disclaimers', 'a customer story of an accounting firm', YMYL('How Acme trains its clients', 'Acme is an audit and tax firm. Its tax team trains clients with guides.').replace('</title>', '</title><meta name="description" content="Acme, a tax firm, trains its clients">'), 'pass'],
  ['eeat-disclaimers', 'software that needs no credit card', YMYL('Start free, no credit card required', 'Invest in your team. No credit card required. Pay by credit card later. Your credit card is safe.'), 'pass'],

  // Reading level: hard sentences are measured, a grid of cards is not
  ['content-reading-level', 'sentences of forty hard words', doc(`<h1>Study</h1><p>${`${'Organisational interoperability considerations necessitate comprehensive administrative coordination '.repeat(6).trim()}. `.repeat(3)}</p>`), 'warn'],
  ['content-reading-level', 'cards of short labels', doc(`<h1>Apps</h1><ul>${'<li>International marketplace integration availability</li>'.repeat(25)}</ul>`), 'not-measured'],
];

describe('a real problem beside the false alarm that hid it', () => {
  it.each(PAIRS)('%s: %s', async (rule, _what, html, status, extra) => {
    const result = await run(rule, html, extra);
    expect({ status: result.status, message: result.message }).toMatchObject({ status });
  });

  it('charges one lazy hero once: perf-lcp-hints points to perf-lazy-above-fold', async () => {
    const html = doc(`<h1>Features</h1>${HERO}`);
    const hints = await run('perf-lcp-hints', html);
    expect(hints).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    expect(hints.message).toContain('perf-lazy-above-fold');
    const preloaded = html.replace('</head>', '<link rel="preload" as="image" href="/assets/better-answers.webp" fetchpriority="high"></head>');
    expect((await run('perf-lcp-hints', preloaded)).status).toBe('fail');
    expect((await run('perf-lazy-above-fold', preloaded)).status).toBe('not-measured');
  });

  it('names Turkish and Greek links as they are written', async () => {
    const result = await run('a11y-identical-links-purpose', doc('<a href="/a">Başarı hikayesini görüntüle</a><a href="/b">Başarı hikayesini görüntüle</a>'));
    expect(result.message).toContain('Başarı hikayesini görüntüle');
  });
});

describe('rules whose trigger no test showed', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('crawl-pdf-size: a linked PDF of 12 MB', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200, headers: { 'content-type': 'application/pdf', 'content-length': String(12 * 1024 * 1024) } })));
    expect((await run('crawl-pdf-size', doc('<a href="/report.pdf">Report</a>'))).status).toBe('warn');
  });

  it('content-duplicate-description: two pages with one description', async () => {
    const html = (h1: string) => doc(`<h1>${h1}</h1>`, '<meta name="description" content="Plan every order and refund from one place.">');
    const { contexts } = await createTestSite([{ url: HOME, html: html('Home') }, { url: `${HOME}b`, html: html('B') }]);
    const result = await getRuleById('content-duplicate-description')!.run(contexts.get(HOME)!);
    expect(['warn', 'fail'], result.message).toContain(result.status);
  });
});

describe('images-responsive judges an image that writes no size by its file', () => {
  afterEach(() => vi.unstubAllGlobals());
  const judge = async (html: string, bytes: number | null) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200, headers: { 'content-type': 'image/png', ...(bytes !== null && { 'content-length': String(bytes) }) } })));
    return run('images-responsive', html);
  };
  const SHOT = doc('<main><img src="/publish-step.png" loading="lazy" alt="The last step"></main>');

  it.each([
    ['a screenshot of 248 KB', SHOT, 248 * 1024, 'warn'],
    ['an icon of 4 KB', SHOT, 4 * 1024, 'pass'],
    ['a file whose size is not stated', SHOT, null, 'not-measured'],
    ['the screenshot with a srcset', SHOT.replace('loading', 'srcset="/publish-step-800.png 800w" loading'), 248 * 1024, 'pass'],
    ['a large logo file in the header', doc('<header><img src="/logo.png" alt="Acme"></header>'), 248 * 1024, 'pass'],
    ['a vector image', doc('<img src="/map.svg" alt="Map">'), 248 * 1024, 'pass'],
    ['an image that writes only a height of 400', doc('<img src="/a.png" height="400" alt="A">'), 4 * 1024, 'warn'],
    ['an icon that writes 24 by 24', doc('<img src="/a.png" width="24" height="24" alt="A">'), 248 * 1024, 'pass'],
  ])('%s', async (_what, html, bytes, status) => {
    const result = await judge(html, bytes);
    expect({ status: result.status, message: result.message }).toMatchObject({ status });
  });
});

/** One defect, one charge: the page, the rule that scores it, and the rules that point there */
const ONCE: Array<[what: string, html: string, scored: string, others: string[], extra?: Extra]> = [
  ['a link that holds only a zero-width joiner', doc('<a href="https://example.net/x">&zwj;</a>'), 'a11y-aria-labels', ['a11y-link-text', 'links-anchor-text']],
  ['a link called "click here"', doc('<a href="/z">click here</a>'), 'a11y-link-text', ['links-anchor-text']],
  ['JSON-LD that does not parse', doc('', '<script type="application/ld+json">{bad}</script>'), 'schema-valid', ['schema-type']],
  ['no charset anywhere', doc('<p>Text</p>'), 'htmlval-missing-charset', ['content-mime-type'], { headers: { 'content-type': 'text/html' } }],
  ['an http canonical beside a right og:url', doc('', '<link rel="canonical" href="http://example.com/"><meta property="og:url" content="https://example.com/">'), 'core-canonical-http-mismatch', ['social-og-url-canonical']],
  ['no <main>', doc('<header><nav><a href="/">Home page</a></nav></header><p>Text</p><footer>Terms</footer>'), 'a11y-main-landmark', ['a11y-landmark-regions']],
  ['a link to a development server', doc('<a href="http://localhost:3000/">The site</a>'), 'links-localhost', ['links-https-downgrade']],
  ['the H1 twice', doc('<h1>Shoes</h1><h1>Shoes</h1>'), 'core-h1-single', ['content-heading-unique']],
];
describe('one defect costs once', () => {
  it.each(ONCE)('%s', async (_what, html, scored, others, extra) => {
    expect(['warn', 'fail']).toContain((await run(scored, html, extra)).status);
    for (const rule of others) {
      expect(await run(rule, html, extra)).toMatchObject({ status: 'not-measured', message: expect.stringContaining(`counted under ${scored}`) });
    }
  });

  // What the other rule sees beside the shared defect is still its own
  it.each([
    ['links-anchor-text', doc('<a href="/z">click here</a><a href="/y">Website</a>'), 'warn'],
    ['links-anchor-text', doc('<a href="/z" aria-label="Read more about shoes">read more</a>'), 'warn'],
    ['a11y-link-text', doc('<a href="/x">&zwj;</a><a href="/z">click here</a>'), 'warn'],
    ['schema-type', doc('', '<script type="application/ld+json">{bad}</script><script type="application/ld+json">{"name":"x"}</script>'), 'fail'],
    ['social-og-url-canonical', doc('', '<link rel="canonical" href="http://example.com/a"><meta property="og:url" content="https://example.com/b">'), 'fail'],
    ['a11y-landmark-regions', doc('<p>Text</p>'), 'warn'],
    ['links-https-downgrade', doc('<a href="http://localhost/">Dev</a><a href="http://example.net/">Other</a>'), 'warn'],
    ['content-heading-unique', doc('<h1>Shoes</h1><h2>Care</h2><h2>Care</h2>'), 'warn'],
  ] as const)('%s keeps its own finding', async (rule, html, status) => {
    expect((await run(rule, html)).status).toBe(status);
  });
});
