/**
 * Pages whose make several rules misread: each case has the page that is fine
 * beside one that still has the fault the rule is about.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { load } from 'cheerio';
import { createAuditContext } from '../crawler/fetcher.js';
import { createTestContext, createTestSite } from '../testing/test-context.js';
import type { AuditContext, ImageInfo, InboundEdge, RuleResult, UrlInfo } from '../types.js';
import { colorContrastRule } from './a11y/color-contrast.js';
import { labelNameMismatchRule } from './a11y/label-name-mismatch.js';
import { hiddenTextRule } from './content/hidden-text.js';
import { isArticlePage, readsAsArticle } from './content/page-kind.js';
import { wordCountRule } from './content/word-count.js';
import { sitemapDomainRule } from './crawl/sitemap-domain.js';
import { affiliateDisclosureRule } from './eeat/affiliate-disclosure.js';
import { authorExpertiseRule } from './eeat/author-expertise.js';
import { physicalAddressRule } from './eeat/physical-address.js';
import { contentStructureRule } from './geo/content-structure.js';
import { modernFormatRule } from './images/modern-format.js';
import { responsiveTechniques } from './images/markup.js';
import { inboundAnchorTextRule } from './links/inbound-anchor-text.js';
import { redirectChainsRule } from './links/redirect-chains.js';
import { pageWeightRule } from './perf/page-weight.js';
import { redirectTypeRule } from './redirect/type.js';
import { tagsInBodyRule } from './social/tags-in-body.js';
import { isSignInUrl } from './visitor-url.js';

type Rule = { run(context: AuditContext): RuleResult | Promise<RuleResult> };
const judge = async (rule: Rule, html: string, more: Partial<AuditContext> = {}) => rule.run(createTestContext(html, more));
const status = async (rule: Rule, html: string, more: Partial<AuditContext> = {}) => (await judge(rule, html, more)).status;
const words = (count: number) => Array.from({ length: count }, (_, i) => `word${i}`).join(' ');
const ld = (value: unknown) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;

describe('an address', () => {
  const shop = '<a class="cart" href="/cart">Cart</a>';
  it('is found with its postal code before "district/province", or whole in the street line', async () => {
    expect(await status(physicalAddressRule, `${shop}<address>Örnek Yolu 8. Km. 34000 Merkez/Örnek</address>`)).toBe('pass');
    const node = { '@type': 'Organization', address: { '@type': 'PostalAddress', streetAddress: 'Example Road 8 34000 Exampletown' } };
    expect(await status(physicalAddressRule, shop + ld(node))).toBe('pass');
  });
  it('is still missing where there is none, or only a street name', async () => {
    expect(await status(physicalAddressRule, `${shop}<footer>Order 34000 now</footer>`)).toBe('warn');
    const node = { '@type': 'Organization', address: { '@type': 'PostalAddress', streetAddress: 'Example Road' } };
    expect(await status(physicalAddressRule, shop + ld(node))).toBe('warn');
  });
});

describe('a paid link', () => {
  const link = (inside: string) => `<a href="https://partner.test/?ref=shop1" rel="sponsored">${inside}</a>`;
  it('that wears the badge "sponsor" is disclosed; one without still needs it', async () => {
    expect(await status(affiliateDisclosureRule, link('<span>sponsor</span><img src="/a.png" alt="Acme">'))).toBe('pass');
    expect(await status(affiliateDisclosureRule, link('<img src="/a.png" alt="Acme">'))).toBe('warn');
    expect(await status(affiliateDisclosureRule, link('<span>Become a sponsor</span>'))).toBe('warn');
  });
});

describe('a redirect to /auth with a return address', () => {
  const run = (to: string) => status(redirectTypeRule, '', { url: 'https://shop.test/users/orders/', finalUrl: to, redirectChain: [{ url: 'https://shop.test/users/orders/', statusCode: 302 }, { url: to, statusCode: 200 }] });
  it('is one to a sign-in form', async () => {
    expect(await run('https://shop.test/users/auth/?next=/users/orders/')).toBe('pass');
    expect(await run('https://shop.test/users/list/?next=/users/orders/')).toBe('warn');
    expect(isSignInUrl('https://shop.test/docs/auth/')).toBe(false);
  });
});

describe('a button that shows an "X"', () => {
  it('may be named for what the cross does, not for a site called X', async () => {
    expect(await status(labelNameMismatchRule, '<button aria-label="Kapat">X</button>')).toBe('pass');
    expect(await status(labelNameMismatchRule, '<a href="https://x.com/shop" aria-label="Twitter">X</a>')).toBe('warn');
    expect(await status(labelNameMismatchRule, '<button aria-label="Close">Leave</button>')).toBe('warn');
  });
});

describe('text behind a heading that opens it', () => {
  const page = (name: string, script: string) => `<span class="${name}">Program</span><div style="display:none">${words(30)}</div><script>${script}</script>`;
  const opens = "if (e.target.className == 'opener') { var n = e.target.nextElementSibling; n.style.display = \"block\"; }";
  it('is not hidden, unless no script opens that heading or it only closes', async () => {
    expect(await status(hiddenTextRule, page('opener', opens))).toBe('pass');
    expect(await status(hiddenTextRule, page('other', opens))).toBe('warn');
    expect(await status(hiddenTextRule, page('opener', opens.replace('block', 'none')))).toBe('warn');
  });
});

describe('an author without a name', () => {
  const article = (author: string) => `${ld({ '@type': 'NewsArticle' })}<h1>Title</h1>${author}<p>${words(40)}</p>`;
  const post = { url: 'https://shop.test/news/a-title' };
  it('is nobody whose expertise to judge', async () => {
    expect(await status(authorExpertiseRule, article('<p class="authors"> </p>'), post)).toBe('not-measured');
    expect(await status(authorExpertiseRule, article('<p class="authors">Jane Example</p>'), post)).toBe('warn');
  });
});

describe('a link of an A to Z index', () => {
  const linked = async (url: string, anchor: string) => {
    const { site, contexts } = await createTestSite([{ url: 'https://shop.test/', html: '<h1>Home</h1>' }, { url, html: '<h1>Page</h1>' }]);
    const edge: InboundEdge = { from: 'https://shop.test/', nofollow: false, anchor, chrome: false };
    site.inboundEdgesByUrl = new Map([[url, [edge]]]);
    return (await inboundAnchorTextRule.run(contexts.get(url)!)).status;
  };
  it('names its page by the letter, and no other page', async () => {
    expect(await linked('https://shop.test/index/K', 'K')).toBe('pass');
    expect(await linked('https://shop.test/lamps', 'K')).toBe('warn');
    expect(await linked('https://shop.test/product/2', '2')).toBe('warn');
  });
});

describe('text on a background image', () => {
  const box = (name: string) => `<link rel="stylesheet" href="/a.css"><div class="${name}" style="background-image:url(/a.webp)">Words</div>`;
  it('has a fallback colour from a Bootstrap class', async () => {
    expect(await status(colorContrastRule, box('p-4 bg-light'))).toBe('not-measured');
    expect(await status(colorContrastRule, box('p-4 bg-contain'))).toBe('warn');
  });
});

describe('content in boxes named for a sidebar', () => {
  const cardOf = (count: number) => `<li class="x_sidebar_item"><h3>Title of it</h3><p>${words(count)}</p></li>`;
  const card = cardOf(12);
  it('counts where they hold the page, and not beside its text', async () => {
    const whole = await judge(wordCountRule, `<div class="x_sidebar"><ol>${card.repeat(30)}</ol></div>`);
    expect((whole.details as { wordCount: number }).wordCount).toBeGreaterThan(400);
    const sentences = await judge(wordCountRule, `<div class="x_sidebar"><ol>${cardOf(20).repeat(30)}</ol></div>`);
    expect((sentences.details as { wordCount: number }).wordCount).toBeGreaterThan(600);
    const beside = await judge(wordCountRule, `<div><h1>Post</h1><p>${words(400)}</p></div><div class="x_sidebar"><ol>${card.repeat(3)}</ol></div>`);
    expect((beside.details as { wordCount: number }).wordCount).toBeLessThan(410);
  });
});

describe('a sign-in form', () => {
  it('is not judged for its content structure', async () => {
    expect(await status(contentStructureRule, '<form></form>', { url: 'https://shop.test/store/login' })).toBe('not-measured');
    expect(await status(contentStructureRule, '<form></form>', { url: 'https://shop.test/store/lamps' })).toBe('fail');
  });
});

describe('a page marked Article that is none', () => {
  const article = ld({ '@type': 'Article' });
  const url = 'https://shop.test/pages/stores';
  const asset = '<img src="https://shop.test/cdn/shop/files/a.png">';
  it('is the start page of a government service, or a short page of a shop', () => {
    expect(isArticlePage(createTestContext(article + ld({ '@type': 'GovernmentService' })).$, 'https://gov.test/pension-age')).toBe(false);
    expect(isArticlePage(createTestContext(article + asset).$, url)).toBe(false);
    // An address that does not parse says nothing, and stops nothing
    expect(isArticlePage(createTestContext(article + asset).$, 'not an address')).toBe(true);
  });
  it('is an article with a text of its own, in the blog, or on another system', () => {
    expect(isArticlePage(createTestContext(`${article}${asset}<p>${words(400)}</p>`).$, url)).toBe(true);
    expect(isArticlePage(createTestContext(article + asset).$, 'https://shop.test/blogs/journal/a-trip')).toBe(true);
    expect(isArticlePage(createTestContext(article).$, url)).toBe(true);
  });

  const long = `<h1>Coats</h1>${`<h2>Part</h2><p>${words(260)}</p>`.repeat(3)}`;
  const list = (entries: string[]) => ld({ '@type': 'ItemList', url: 'https://shop.test/womens-long-winter-coats', itemListElement: entries.map((entry) => ({ '@type': 'ListItem', url: entry })) });
  it('is a category whose ItemList is the page itself, not a "best of" that lists its own parts', () => {
    const page = 'https://shop.test/womens-long-winter-coats';
    expect(readsAsArticle(createTestContext(long + list(['/item/a', '/item/b'])).$, page)).toBe(false);
    expect(readsAsArticle(createTestContext(long + list([`${page}#a`, `${page}#b`])).$, page)).toBe(true);
    expect(readsAsArticle(createTestContext(long + list(['https://a.test/', 'https://b.test/'])).$, page)).toBe(true);
  });
});

describe('what the advice names', () => {
  it('a sitemap address without the slash after the domain, and not another domain', async () => {
    const run = (odd: string) => judge(sitemapDomainRule, '', { url: 'https://www.shop.test/', sitemapContent: '<urlset/>', sitemapUrls: ['https://www.shop.test/', odd] });
    expect((await run('https://www.shop.teststore-list')).message).toContain('lacks the slash');
    expect((await run('https://shop.testing/')).message).toContain('incorrect domain');
    expect((await run('https://shop.test-shop.example/')).message).toContain('incorrect domain');
  });

  it('share tags to delete where the head has them, and to move where it has not', async () => {
    const tag = (key: string) => `<meta property="${key}" content="a">`;
    const advice = async (head: string, body: string) => ((await judge(tagsInBodyRule, `<html><head><title>a</title>${head}</head><body><p>a</p>${body}</body></html>`)).details as { recommendation: string }).recommendation;
    expect(await advice(tag('og:title'), tag('og:title'))).toMatch(/^Delete these/);
    expect(await advice('', tag('og:title'))).toMatch(/^Move these/);
    expect(await advice(tag('og:title'), tag('og:title') + tag('og:type'))).toContain('(og:title), and move the others');
  });

  it('the form fields or embedded images that make a page heavy', async () => {
    const noise = randomBytes(150_000).toString('base64');
    expect((await judge(pageWeightRule, `<input type="hidden" name="state" value="${noise}"><p>Words</p>`)).message).toContain('hidden form fields');
    expect((await judge(pageWeightRule, `<img src="data:image/png;base64,${noise}"><p>Words</p>`)).message).toContain('embedded as data:');
    expect((await judge(pageWeightRule, `<p>${noise}</p>`)).message).toContain('split the page');
  });

  it('a section that moved to a host of its own name', async () => {
    const from = 'https://shop.test/explore/';
    const run = async (to: string) => {
      const info = (url: string) => ({ url, finalUrl: url === from ? to : url, status: 200, headers: {}, contentType: null, contentLength: null, verdict: 'ok' }) as UrlInfo;
      const urls = { firstHop: async (url: string) => (url === from ? { ...info(url), status: 301, location: to } : info(url)), status: async (url: string) => info(url) } as unknown as AuditContext['urls'];
      const html = `<a href="${from}">Explore</a>`;
      const page = createAuditContext('https://shop.test/', { html, $: load(html), headers: {}, statusCode: 200, responseTime: 1 } as Parameters<typeof createAuditContext>[1]);
      return ((await redirectChainsRule.run({ ...page, urls })).details as { recommendation?: string }).recommendation;
    };
    expect(await run('https://explore.shop.test/')).toBe('Update links to point directly to final destination URLs');
    expect(await run('https://shop.test/')).toContain('Find the page');
  });
});

describe('images', () => {
  it('that lazysizes picks by the screen are responsive', () => {
    const count = (attributes: string) => responsiveTechniques(createTestContext(`<img data-src="/a_{width}x.jpg" ${attributes}>`)).withSrcset;
    expect(count('data-widths="[180,360,540]"')).toBe(1);
    expect(count('data-widths="[180]"')).toBe(0);
  });

  it('not asked for are of a format not known where the host sent WebP for every one asked', async () => {
    const images = ['a', 'b'].map((name) => ({ src: `https://cdn.test/${name}.jpg`, alt: '' }) as ImageInfo);
    const run = (contentType: string) =>
      status(modernFormatRule, '', { images, imageCheck: { results: new Map([['https://cdn.test/a.jpg', { verdict: 'ok', contentType, contentLength: 90_000 } as UrlInfo]]), notChecked: new Set(['https://cdn.test/b.jpg']) } });
    expect(await run('image/webp')).toBe('not-measured');
    expect(await run('image/jpeg')).toBe('warn');
  });
});
