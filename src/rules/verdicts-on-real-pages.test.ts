/**
 * Verdicts that were wrong on real pages. Each case is the smallest markup
 * that shows one of the patterns found while the rules were checked by hand
 * against four live sites; every "is" case was judged the other way before.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as cheerio from 'cheerio';
import type { AuditContext, RuleResult } from '../types.js';
import { createAuditContext } from '../crawler/fetcher.js';
import { createTestSite } from '../testing/test-context.js';
import { getRuleById } from './registry.js';
import './loader.js';

const ruleOf = (id: string) => getRuleById(id)!;

const HOME = 'https://example.com/';
const POST = 'https://example.com/blog/post';

function pageOf(html: string, url = HOME, headers: Record<string, string> = {}): AuditContext {
  return createAuditContext(url, { html, $: cheerio.load(html), headers, statusCode: 200, responseTime: 100 }, {});
}

async function run(ruleId: string, html: string, url = HOME, headers: Record<string, string> = {}): Promise<RuleResult> {
  return await ruleOf(ruleId).run(pageOf(html, url, headers));
}

const doc = (body: string, head = '') => `<!doctype html><html lang="en"><head><title>Example page</title>${head}</head><body>${body}</body></html>`;
const ld = (data: unknown) => doc('<p>Text</p>', `<script type="application/ld+json">${JSON.stringify(data)}</script>`);

type Case = [rule: string, what: string, html: string, status: RuleResult['status'], url?: string, headers?: Record<string, string>];

/** Two hundred and fifty different content words */
const WORDS = Array.from({ length: 250 }, (_, i) => `term${String.fromCharCode(97 + (i % 26), 97 + Math.floor(i / 26))}`).join(' ');

const MARKUP: Case[] = [
  // Focus, contrast, hidden text
  ['a11y-focus-visible', 'an outline moved from :focus to :focus-visible', doc('<a href="/">Home</a>', '<style>a:focus{outline:none}a:focus-visible{outline:2px solid blue}</style>'), 'pass'],
  ['a11y-focus-visible', 'a class that ends in a tag name', doc('<a href="/">Home</a>', '<style>.data{outline:none}</style>'), 'pass'],
  ['a11y-focus-visible', 'an outline removed on focus with nothing drawn', doc('<a class="link" href="/">Home</a>', '<style>.link:focus{outline:none;color:#000}</style>'), 'warn'],
  ['a11y-focus-visible', 'buttons without an outline or a focus style', doc('<button>Go</button>', '<style>@media screen{button{outline:0}}</style>'), 'warn'],
  ['a11y-color-contrast', 'white text, which sits on a dark block', doc('<div class="cta"><p style="color:#fff">Open article</p></div>'), 'not-measured'],
  ['a11y-color-contrast', 'light grey text', doc('<p style="color:#bbbbbb">Fine print</p>'), 'warn'],
  ['a11y-color-contrast', 'two close colours in one style', doc('<p style="color:#777777;background-color:#888888">Low</p>'), 'warn'],
  ['content-hidden-text', 'the panel of a tab that is not selected', doc(`<div class="w-tab-pane" style="display:none">${'Useful words here. '.repeat(10)}</div>`), 'pass'],
  ['content-hidden-text', 'a block a script fades in', doc(`<div data-w-id="1" style="opacity:0">${'Useful words here. '.repeat(10)}</div>`), 'pass'],
  ['content-hidden-text', 'a block nothing shows', doc(`<div style="display:none">${'Useful words here. '.repeat(10)}</div>`), 'warn'],
  ['content-unrendered-markup', 'a Python name in a sentence', doc('<p>Print the __version__ first.</p>'), 'pass'],
  ['content-unrendered-markup', 'bold text left as underscores', doc('<p>It is __very important__ here.</p>'), 'warn'],
  ['content-keyword-stuffing', 'a comparison table full of ticks', doc(`<p>${WORDS}</p><table>${'<tr><td>Included</td></tr>'.repeat(100)}</table>`), 'pass'],
  ['content-keyword-stuffing', 'the dates of a post list', doc(`<p>${WORDS}</p>${'<p>Published <time>Oct 3, 2026</time></p><p>Updated Oct 9, 2026</p>'.repeat(30)}`), 'pass'],
  ['content-keyword-stuffing', 'one word over and over', doc(`<p>${WORDS} ${'sneakers '.repeat(60)}</p>`), 'warn'],
  // Structured data, URLs, delivery
  ['schema-rating-scope', 'a rating printed with a decimal comma', doc('<p>4,8 / 5</p>', '<script type="application/ld+json">{"@type":"AggregateRating","ratingValue":4.8}</script>'), 'pass'],
  ['schema-rating-scope', 'a rating nobody can see', doc('<p>Great</p>', '<script type="application/ld+json">{"@type":"AggregateRating","ratingValue":4.8}</script>'), 'warn'],
  ['schema-video', 'a video without a view count', ld({ '@type': 'VideoObject', name: 'V', description: 'D', thumbnailUrl: 'https://example.com/t.jpg', uploadDate: '2026-01-01', duration: 'PT1M', contentUrl: 'https://example.com/v.mp4', embedUrl: 'https://example.com/e' }), 'pass'],
  ['geo-schema-drift', 'a schema name that is the title', doc('<h1>Something else entirely</h1>', '<script type="application/ld+json">{"@type":"WebPage","name":"Example page"}</script>'), 'pass'],
  ['geo-schema-drift', 'a schema name found nowhere', doc('<h1>Something else entirely</h1>', '<script type="application/ld+json">{"@type":"WebPage","name":"Unrelated product name"}</script>'), 'fail'],
  ['eeat-author-expertise', 'the authors of the posts a homepage lists', doc('<a class="author" href="/author/ada">Ada</a><a class="author" href="/author/bo">Bo</a>'), 'not-measured'],
  ['eeat-author-expertise', 'an article by a name alone', doc('<span class="author">Ada Bell</span>', '<script type="application/ld+json">{"@type":"BlogPosting","headline":"Post"}</script>'), 'warn', POST],
  ['url-slug-keywords', 'the homepage of a language', doc(''), 'pass', 'https://example.com/pt-br'],
  ['url-slug-keywords', 'a page named by a number', doc(''), 'fail', 'https://example.com/12345'],
  ['url-stop-words', 'the about page', doc(''), 'pass', 'https://example.com/about'],
  ['url-stop-words', 'a slug made of stop words', doc(''), 'warn', 'https://example.com/this-is-all-about-you'],
  ['perf-cache-policy', 'a page kept by the CDN', doc(''), 'pass', HOME, { 'cache-control': 's-maxage=300, stale-while-revalidate=600' }],
  ['perf-cache-policy', 'a header that caches nothing', doc(''), 'warn', HOME, { 'cache-control': 'public' }],
  ['perf-minify-js', 'minified code with one licence line', doc(`<script>/* v1 */${'a=b+c;'.repeat(400)}</script>`), 'pass'],
  ['perf-minify-js', 'code with its comments', doc(`<script>${'/* adds two numbers */a=b+c;'.repeat(200)}</script>`), 'warn'],
  // Names
  ['a11y-aria-labels', 'a link named by the aria-label of its icon', doc('<a href="/"><svg role="img" aria-label="Example"></svg></a>'), 'pass'],
  ['a11y-aria-labels', 'a decorative copy of a link hidden from assistive technology', doc('<a href="/a" aria-hidden="true" tabindex="-1"><img src="/a.png" alt=""></a>'), 'pass'],
  ['a11y-aria-labels', 'a nameless button, which a11y-button-name scores', doc('<button><svg></svg></button>'), 'pass'],
  ['a11y-aria-labels', 'a nameless link', doc('<a href="/"><svg></svg></a>'), 'warn'],
  ['a11y-button-name', 'a button named by the aria-label of its icon', doc('<button><svg role="img" aria-label="Close"></svg></button>'), 'pass'],
  ['a11y-label-name-mismatch', 'a <noscript> fallback and a hidden icon beside the visible text', doc('<a href="/p" aria-label="Pricing plans"><noscript>fallback</noscript><span aria-hidden="true">arrow</span>Pricing plans</a>'), 'pass'],
  ['a11y-label-name-mismatch', 'a visible text the name leaves out', doc('<a href="/p" aria-label="Go">Pricing plans</a>'), 'warn'],
  ['a11y-aria-required', 'a list role on a list element', doc('<ul role="list"><li>One</li></ul>'), 'pass'],
  ['a11y-video-captions', 'a muted clip without controls', doc('<video src="/a.mp4" autoplay muted loop></video>'), 'pass'],
  ['a11y-video-captions', 'an embed, whose captions the platform sets', doc('<iframe src="https://www.youtube.com/embed/x" title="Demo"></iframe>'), 'not-measured'],
  ['a11y-video-captions', 'a video with sound and no captions', doc('<video src="/a.mp4" controls></video>'), 'fail'],
  ['a11y-link-text', 'a page number and one text for two pages', doc('<a href="/a?p=2">2</a><a href="/a">Read the story</a><a href="/b">Read the story</a>'), 'pass'],
  ['a11y-heading-order', 'a menu heading before the H1', doc('<nav><h2>Menu</h2></nav><h1>Page</h1><h2>Part</h2>'), 'pass'],
  ['a11y-empty-heading', 'an empty H1, which core-h1-present scores', doc('<h1></h1><h2>Part</h2>'), 'not-measured'],
  ['a11y-empty-heading', 'an empty H2 beside an empty H1', doc('<h1></h1><h2></h2>'), 'fail'],
  ['a11y-table-headers', 'a table with headers in the first row only', doc('<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>'), 'pass'],
  ['a11y-table-headers', 'row and column headers with no scope', doc('<table><tr><th>A</th><th>B</th></tr><tr><th>1</th><td>2</td></tr><tr><th>3</th><td>4</td></tr></table>'), 'warn'],
  // About, contact, affiliate
  ['eeat-about-page', 'an about page in Turkish', doc('<a href="/tr/hakkimizda">Hakkımızda</a>'), 'pass'],
  ['eeat-about-page', 'no about page', doc('<a href="/tr/fiyatlar">Fiyatlar</a>'), 'warn'],
  ['eeat-affiliate-disclosure', 'a ref parameter that names the source site', doc('<a href="https://partner.example/?ref=example.com">Partner</a>'), 'pass'],
  ['eeat-affiliate-disclosure', 'a ref parameter that may name a partner', doc('<a href="https://shop.example/?ref=jane42">Shop</a>'), 'not-measured'],
  ['a11y-aria-hidden-focusable', 'a closed panel that is inert', doc('<div aria-hidden="true" inert><a href="/a">A</a></div>'), 'pass'],
  ['a11y-aria-hidden-focusable', 'a closed panel that still takes focus', doc('<div aria-hidden="true"><a href="/a">A</a></div>'), 'fail'],
  ['a11y-form-labels', 'a hidden trap for spam bots', doc('<form><input hidden aria-hidden="true" name="website"><label>Name <input name="n"></label></form>'), 'pass'],
  // Images
  ['images-alt-quality', 'a short brand name', doc('<img src="/v.svg" alt="Visa">'), 'pass'],
  ['images-alt-quality', 'a long description that repeats "the"', doc('<img src="/v.webp" alt="The editor with the title, the text and the button of the banner, open on the settings page of a demo workspace">'), 'pass'],
  ['images-alt-quality', 'an alt that is the word "arrow"', doc('<img src="/v.svg" alt="arrow">'), 'warn'],
  ['images-alt-quality', 'a stuffed alt', doc('<img src="/v.webp" alt="popup builder popup maker popup tool popup app">'), 'warn'],
  ['images-filename-quality', 'a two-letter flag file', doc('<img src="/flags/de.svg" alt="German">'), 'pass'],
  ['images-picture-element', 'a <picture> with no <source>', doc('<picture><img src="/a.webp" alt="A"></picture>'), 'pass'],
  ['images-figure-captions', 'a figure around a quotation', doc('<figure><blockquote>Words</blockquote></figure>'), 'pass'],
  ['images-dimensions', 'an image its own style takes out of the flow', doc('<img src="/a.webp" alt="A" style="position:absolute;height:100%;width:100%">'), 'pass'],
  ['images-dimensions', 'an image nothing sizes', doc('<img src="/a.webp" alt="A">'), 'warn'],
  ['images-responsive', 'a srcset on an image with a relative src', doc('<img src="/a.webp" srcset="/a-2.webp 2x" width="800" height="400" alt="A">'), 'pass'],
  ['images-responsive', 'a large vector image', doc('<img src="/a.svg" width="800" height="400" alt="A">'), 'pass'],
  ['images-responsive', 'one size of a large photo', doc('<img src="/a.webp" width="800" height="400" alt="A">'), 'warn'],
  ['images-lazy-loading', 'a logo in the header after three lazy images', doc('<img src="/1.webp"><img src="/2.webp"><img src="/3.webp"><header><img src="/logo.svg"></header>'), 'pass'],
  // Links
  ['links-excessive', 'a menu and a footer of 250 links', doc(Array.from({ length: 250 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('')), 'pass'],
  ['links-anchor-text', 'a link named by its icon', doc('<a href="/a"><svg role="img" aria-label="Example"></svg></a>'), 'pass'],
  // One missing element, one charge
  ['core-h1-single', 'no H1, which core-h1-present scores', doc('<p>Text</p>'), 'not-measured'],
  ['core-canonical-valid', 'no canonical, which core-canonical-present scores', doc('<p>Text</p>'), 'not-measured'],
  ['core-canonical-present', 'a noindex page without a canonical', doc('<p>Text</p>', '<meta name="robots" content="noindex">'), 'not-measured'],
  ['core-description-present', 'a name attribute in capitals', doc('<p>Text</p>', '<meta name="Description" content="What the page is about">'), 'pass'],
  ['perf-brotli', 'no compression, which perf-text-compression scores', doc('<p>Text</p>'), 'not-measured'],
  ['perf-brotli', 'Zstandard', doc('<p>Text</p>'), 'pass', HOME, { 'content-encoding': 'zstd' }],
  // security-csp warns that the script directives are missing; a page with no policy is judged the same
  ['security-csp-xss', 'a policy that sets no script rules', doc(''), 'not-measured', HOME, { 'content-security-policy': "frame-ancestors 'self'" }],
  ['security-trusted-types', 'a policy that sets no script rules', doc(''), 'not-measured', HOME, { 'content-security-policy': "frame-ancestors 'self'" }],
  // Content
  ['content-heading-length', 'a two-word heading', doc('<h1>FAQ</h1><h2>Our team</h2>'), 'pass'],
  ['content-meta-in-body', 'an RDFa property in the body', doc('<meta property="mw:PageProp/notoc" content=""><meta name="robots" content="max-image-preview:large">'), 'pass'],
  ['htmlval-title-outside-head', 'a title after a head break, which htmlval-invalid-head reports', '<html><head><img src="/p.gif"><title>T</title></head><body></body></html>', 'pass'],
  ['content-date-agreement', 'a visible update date', doc('<time datetime="2026-03-01">Updated March 1, 2026</time>', `<script type="application/ld+json">{"@type":"Article","headline":"A","datePublished":"2023-02-01","dateModified":"2026-03-01"}</script>`), 'pass', POST],
  ['content-reading-level', 'a card grid with no full stops', doc(`<main>${'<div>Popup builder for online stores and small teams</div>'.repeat(20)}</main>`), 'not-measured'],
  // E-E-A-T, asked of articles only
  ['eeat-editorial-policy', 'a landing page with a "blog" class', doc('<main class="blog-teaser">Plans</main>'), 'not-measured', 'https://example.com/pricing'],
  ['eeat-editorial-policy', 'a page an SEO plugin marks og:type article', doc('<main>Plans</main>', '<meta property="og:type" content="article">'), 'not-measured', 'https://example.com/pricing'],
  ['eeat-citations', 'a landing page that links to app stores', doc('<main><a href="https://store.example.net/">Store</a></main>'), 'pass', 'https://example.com/pricing'],
  ['eeat-citations', 'an article with no authoritative source', doc('<main><a href="https://store.example.net/">Store</a></main>', '<script type="application/ld+json">{"@type":"BlogPosting","headline":"Post"}</script>'), 'warn', POST],
  ['social-share-buttons', 'a landing page', doc('<main>Plans</main>'), 'not-measured', 'https://example.com/pricing'],
  // Structured data
  ['schema-article', 'a headline, an author, dates and an image', ld({ '@type': 'Article', headline: 'A', author: { '@type': 'Person', name: 'B' }, datePublished: '2026-01-01', dateModified: '2026-01-02', image: 'https://example.com/a.png' }), 'pass', POST],
  ['schema-article', 'no headline', ld({ '@type': 'Article', author: 'B' }), 'warn', POST],
  ['schema-review', 'a review inside the product it reviews', ld({ '@type': 'Product', name: 'P', review: { '@type': 'Review', author: { '@type': 'Person', name: 'B' }, reviewRating: { '@type': 'Rating', ratingValue: 5 } } }), 'pass'],
  ['schema-product', 'a price range', ld({ '@type': 'Product', name: 'P', image: 'https://example.com/a.png', offers: { '@type': 'AggregateOffer', lowPrice: 0, priceCurrency: 'USD' } }), 'pass'],
  ['schema-product', 'an offer without a price', ld({ '@type': 'Product', name: 'P', image: 'https://example.com/a.png', offers: { '@type': 'Offer', priceCurrency: 'USD' } }), 'fail'],
  ['schema-website-search', 'a homepage WebSite with a name and no search action', ld({ '@type': 'WebSite', name: 'Example', url: HOME }), 'pass'],
  ['schema-website-search', 'a nameless WebSite reference on another page', ld({ '@type': 'WebPage', name: 'A', isPartOf: { '@type': 'WebSite', url: HOME } }), 'pass', 'https://example.com/features'],
  ['schema-organization', 'a publisher that is only named', ld({ '@type': 'Article', headline: 'A', publisher: { '@type': 'Organization', name: 'Example' } }), 'pass', POST],
  ['schema-organization', 'a parent company with a legal name', ld({ '@type': 'Organization', legalName: 'Example Holding' }), 'pass', 'https://example.com/about'],
  ['schema-organization', 'a homepage Organization with no logo', ld({ '@type': 'Organization', name: 'Example', url: HOME }), 'warn'],
  ['schema-breadcrumb', 'the front page of a language', doc('<p>Text</p>'), 'pass', 'https://example.com/de'],
  ['schema-breadcrumb', 'a page right under the homepage', doc('<p>Text</p>'), 'pass', 'https://example.com/pricing'],
  ['schema-breadcrumb', 'a page two levels down', doc('<p>Text</p>'), 'warn', 'https://example.com/help/billing'],
  ['schema-required-fields', 'a type with no requirement', ld({ '@type': 'WebPage', name: 'A' }), 'not-measured'],
  // New checks
  ['schema-article-missing', 'a blog post without Article markup', doc('<p>Text</p>', '<meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02"><script type="application/ld+json">{"@type":"BreadcrumbList"}</script>'), 'warn', POST],
  ['schema-article-missing', 'a customer story without Article markup', doc('<p>Text</p>', '<meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02">'), 'warn', 'https://example.com/customer-stories/acme'],
  ['schema-article-missing', 'a post with BlogPosting', ld({ '@type': 'BlogPosting', headline: 'A' }), 'pass', POST],
  ['schema-article-missing', 'a post with microdata', doc('<article itemscope itemtype="https://schema.org/NewsArticle">Text</article>'), 'pass', POST],
  ['schema-article-missing', 'an address in a blog alone', doc('<p>Text</p>'), 'not-measured', POST],
  ['schema-article-missing', 'a landing page', doc('<p>Text</p>'), 'not-measured', 'https://example.com/pricing'],
  ['schema-article-missing', 'the index of the blog', doc('<p>Text</p>'), 'not-measured', 'https://example.com/blog'],
];

describe('verdict by markup alone', () => {
  it.each(MARKUP)('%s: %s', async (ruleId, _what, html, status, url, headers) => {
    const result = await run(ruleId, html, url, headers);
    expect(`${result.status}`, result.message).toBe(status);
  });
});

describe('image weight is the size the server states', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (bytes: number | null) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200, headers: { 'content-type': 'image/webp', ...(bytes !== null && { 'content-length': String(bytes) }) } })));

  it('passes a 30 KB file called hero-banner-2x', async () => {
    answer(30 * 1024);
    expect((await run('images-size', doc('<img src="/hero-banner-2x.webp" width="2400" height="1200" alt="A">'))).status).toBe('pass');
  });

  it('warns on a 300 KB file with an ordinary name', async () => {
    answer(300 * 1024);
    expect((await run('images-size', doc('<img src="/team.webp" alt="A">'))).status).toBe('warn');
  });

  it('is not measured when no size is stated', async () => {
    answer(null);
    expect((await run('images-size', doc('<img src="/hero.webp" alt="A">'))).status).toBe('not-measured');
  });
});

describe('verdict by the crawl', () => {
  const titled = (title: string, body = '') => `<html><head><title>${title}</title></head><body>${body}</body></html>`;
  const judge = async (ruleId: string, contexts: Map<string, AuditContext>, url: string) => await ruleOf(ruleId).run(contexts.get(url)!);

  it('content-title-pattern allows a homepage and a title that names the site elsewhere', async () => {
    const { contexts } = await createTestSite([
      { url: HOME, html: titled('Popups that convert') },
      { url: 'https://example.com/blog', html: titled('Example Marketing Blog') },
      { url: 'https://example.com/odd', html: titled('Something else') },
      ...['a', 'b', 'c', 'd', 'e', 'f'].map((p) => ({ url: `https://example.com/${p}`, html: titled(`Page ${p} | Example`) })),
    ]);
    expect((await judge('content-title-pattern', contexts, HOME)).status).toBe('pass');
    expect((await judge('content-title-pattern', contexts, 'https://example.com/blog')).status).toBe('pass');
    expect((await judge('content-title-pattern', contexts, 'https://example.com/odd')).status).toBe('warn');
  });

  it('crawl-hreflang-to-noindex leaves a page\'s own noindex to i18n-hreflang-to-noindex', async () => {
    const own = '<html><head><meta name="robots" content="noindex"><link rel="alternate" hreflang="en" href="https://example.com/"></head></html>';
    const other = '<html><head><link rel="alternate" hreflang="en" href="https://example.com/"></head></html>';
    const { contexts } = await createTestSite([{ url: HOME, html: own }, { url: 'https://example.com/de', html: other }]);
    expect((await judge('crawl-hreflang-to-noindex', contexts, HOME)).status).toBe('not-measured');
    expect((await judge('crawl-hreflang-to-noindex', contexts, 'https://example.com/de')).status).toBe('fail');
  });

  it('schema-entity-conflict is reported on the pages that take part', async () => {
    const org = (logo: string) => `<html><head><script type="application/ld+json">${JSON.stringify({ '@type': 'Organization', '@id': 'https://example.com/#org', name: 'E', logo })}</script></head></html>`;
    const { contexts } = await createTestSite([
      { url: HOME, html: org('https://example.com/a.png') },
      { url: 'https://example.com/b', html: org('https://example.com/b.png') },
      { url: 'https://example.com/c', html: titled('Uninvolved') },
    ]);
    expect((await judge('schema-entity-conflict', contexts, HOME)).status).toBe('warn');
    expect((await judge('schema-entity-conflict', contexts, 'https://example.com/c')).status).toBe('pass');
  });

  it('schema-entity-dangling does not call an @id missing when its page was not read', async () => {
    const html = `<html><head><script type="application/ld+json">${JSON.stringify({ '@type': 'Article', headline: 'A', publisher: { '@id': 'https://example.com/company' } })}</script></head></html>`;
    const { site, contexts } = await createTestSite([{ url: HOME, html }, { url: 'https://example.com/other', html: titled('Other') }]);
    expect((await judge('schema-entity-dangling', contexts, HOME)).status).toBe('warn');
    site.inboundLinksByUrl.set('https://example.com/company', new Set([HOME]));
    expect((await judge('schema-entity-dangling', contexts, HOME)).status).toBe('not-measured');
  });

  it('crawl-sitemap-orphan-urls scores no orphan while linked pages are unread', async () => {
    const { site, contexts } = await createTestSite([{ url: HOME, html: titled('Home') }]);
    const context = contexts.get(HOME)!;
    context.sitemapUrls = [HOME, 'https://example.com/lonely'];
    context.sitemapContent = '<urlset></urlset>';
    const scored = await judge('crawl-sitemap-orphan-urls', contexts, HOME);
    expect(scored.status).toBe('warn');
    expect(scored.advisory).toBeUndefined();
    // Another crawl: what one crawl left unread is counted once for all its pages
    context.site = { ...site, inboundLinksByUrl: new Map([['https://example.com/unread', new Set([HOME])]]) };
    expect(await judge('crawl-sitemap-orphan-urls', contexts, HOME)).toMatchObject({ status: 'warn', advisory: true });
  });

  it('links-redirect-chains judges the link after the twentieth from what the crawl recorded', async () => {
    const urls = Array.from({ length: 30 }, (_, i) => `https://example.com/p${i}`);
    const { site, contexts } = await createTestSite([{ url: HOME, html: titled('Home') }]);
    const context = contexts.get(HOME)!;
    context.links = urls.map((href) => ({ href, text: 'Page', isInternal: true, isNoFollow: false }));
    site.formStatus = new Map(urls.map((url) => [url, { status: 200 }]));
    site.formStatus.set(urls[25], { status: 301, location: 'https://example.com/p1' });
    const result = await judge('links-redirect-chains', contexts, HOME);
    expect(result.status).not.toBe('pass');
    expect(JSON.stringify(result.details)).toContain(urls[25]);
  });

  it('content-thin-vs-site does not hold a homepage to the length of the other pages', async () => {
    const body = (words: number) => `<main>${'word '.repeat(words)}</main>`;
    const { contexts } = await createTestSite([
      { url: HOME, html: titled('Home', body(50)) },
      ...['a', 'b', 'c', 'd'].map((p) => ({ url: `https://example.com/${p}`, html: titled(p, body(800)) })),
      { url: 'https://example.com/short', html: titled('Short', body(50)) },
    ]);
    expect((await judge('content-thin-vs-site', contexts, HOME)).status).toBe('pass');
    expect((await judge('content-thin-vs-site', contexts, 'https://example.com/short')).status).toBe('warn');
  });

  it('content-thin-vs-site holds a page to its own section, and no index or form to the articles', async () => {
    const html = (title: string, words: number, type = 'Article') =>
      titled(title, `<script type="application/ld+json">{"@type":"${type}"}</script><main>${'word '.repeat(words)}</main>`);
    const at = (path: string, words: number, type?: string) => ({ url: HOME + path, html: html(path, words, type) });
    const { contexts } = await createTestSite([
      ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((p) => at(`blog/${p}`, 3000)),
      ...['a', 'b', 'c', 'd'].map((p) => at(`help/${p}`, 400)),
      at('help/stub', 60),
      at('help', 60),
      at('blog/stub', 400),
      at('contact', 60, 'WebPage'),
      at('blog-category/saas', 60, 'WebPage'),
    ]);
    const verdict = async (path: string) => (await judge('content-thin-vs-site', contexts, HOME + path)).status;
    for (const path of ['help/a', 'help', 'contact', 'blog-category/saas']) expect([path, await verdict(path)]).toEqual([path, 'pass']);
    for (const path of ['help/stub', 'blog/stub']) expect([path, await verdict(path)]).toEqual([path, 'warn']);
  });

  it('links-inbound-anchor-text reads an image alt, and not one that names nothing or everything', async () => {
    const paths = ['shop', 'more', 'x', 'y', 'z'];
    const { site, contexts } = await createTestSite([{ url: HOME, html: '' }, ...paths.map((p) => ({ url: HOME + p, html: '' }))]);
    const anchors = ['Visit the shop', 'arrow', 'testimonial', 'testimonial', 'testimonial'];
    site.inboundEdgesByUrl = new Map(paths.map((p, i) => [HOME + p, [{ from: HOME, anchor: anchors[i], nofollow: false }]]));
    const statuses = await Promise.all(paths.map(async (p) => (await judge('links-inbound-anchor-text', contexts, HOME + p)).status));
    expect(statuses).toEqual(['pass', 'warn', 'warn', 'warn', 'warn']);
  });

  it('content-duplicate-near says which version was not translated', async () => {
    const text = Array.from({ length: 300 }, (_, i) => `kelime${i}`).join(' ');
    const page = (lang: string) => `<html lang="${lang}"><head><title>${lang}</title></head><body><main>${text}</main></body></html>`;
    const { contexts } = await createTestSite([{ url: HOME, html: page('en') }, { url: HOME + 'de', html: page('de') }]);
    const result = await judge('content-duplicate-near', contexts, HOME + 'de');
    expect(result.status).toBe('fail');
    expect(result.details?.recommendation).toContain('in de and the other in en');
  });

  it('links-chrome-inbound expects a homepage to be linked from the header', async () => {
    const { site, contexts } = await createTestSite([{ url: HOME, html: '' }, { url: 'https://example.com/de', html: '' }, { url: 'https://example.com/a', html: '' }]);
    const edge = { from: HOME, anchorText: 'Go', nofollow: false, chrome: true };
    site.inboundEdgesByUrl = new Map(['https://example.com/de', 'https://example.com/a'].map((url) => [url, [edge]])) as never;
    expect((await judge('links-chrome-inbound', contexts, 'https://example.com/de')).status).toBe('pass');
    expect((await judge('links-chrome-inbound', contexts, 'https://example.com/a')).status).toBe('warn');
  });

  it('schema-entity-type-drift is reported on the pages that take part', async () => {
    const typed = (type: string) => `<html><head><script type="application/ld+json">${JSON.stringify({ '@type': type, '@id': 'https://example.com/#it', name: 'E' })}</script></head></html>`;
    const { contexts } = await createTestSite([
      { url: HOME, html: typed('BlogPosting') },
      { url: 'https://example.com/b', html: typed('AudioObject') },
      { url: 'https://example.com/c', html: titled('Uninvolved') },
    ]);
    expect((await judge('schema-entity-type-drift', contexts, HOME)).status).toBe('warn');
    expect((await judge('schema-entity-type-drift', contexts, 'https://example.com/c')).status).toBe('pass');
  });
});

describe('verdict by what a server answered', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('crawl-pdf-size leaves another site\'s file out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200, headers: { 'content-type': 'application/pdf', 'content-length': '50000000' } })));
    expect((await run('crawl-pdf-size', doc('<a href="https://files.example.net/report.pdf">Report</a>'))).status).toBe('pass');
    expect((await run('crawl-pdf-size', doc('<a href="/report.pdf">Report</a>'))).status).not.toBe('pass');
  });

  it('technical-robots-txt-valid leaves a missing robots.txt to technical-robots-txt-exists', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not found', { status: 404 })));
    expect((await run('technical-robots-txt-valid', doc(''))).status).toBe('not-measured');
  });
});

describe('answers read from the site', () => {
  afterEach(() => vi.unstubAllGlobals());
  const serve = (status: number, type: string, body: string) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status, headers: { 'content-type': type } })));

  it.each([
    ['a file at /llms.txt that no page links to', 200, 'text/plain', '# Example', 'pass'],
    ['an HTML page in its place', 200, 'text/html', '<!doctype html><p>Home</p>', 'warn'],
    ['no file', 404, 'text/html', 'Not found', 'warn'],
  ] as const)('geo-llms-txt: %s', async (_what, status, type, body, verdict) => {
    serve(status, type, body);
    expect((await run('geo-llms-txt', doc('<p>Text</p>'))).status).toBe(verdict);
  });

  it.each([
    ['2026-08-16', '2026-08-17T00:53:00+03:00', 'pass'],
    ['2026-08-10', '2026-08-17T00:53:00+03:00', 'warn'],
  ] as const)('crawl-sitemap-date-drift: lastmod %s and dateModified %s', async (lastmod, dateModified, verdict) => {
    const page = pageOf(ld({ '@context': 'https://schema.org', '@type': 'Article', dateModified }));
    page.sitemapEntries = [{ loc: HOME, lastmod }];
    expect((await getRuleById('crawl-sitemap-date-drift')!.run(page)).status).toBe(verdict);
  });

  it('eeat-contact-page: a contact page in Turkish', async () => {
    const result = await run('eeat-contact-page', doc('<a href="/tr/iletisim">İletişim</a>'));
    expect(result.details?.['hasContactPage']).toBe(true);
  });
});
