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
import { iframeTitleRule } from './a11y/iframe-title.js';
import { skipLinkRule } from './a11y/skip-link.js';
import { titleLengthRule } from './core/title-length.js';
import { nonHttpProtocolRule } from './links/non-http-protocol.js';
import { altLengthRule } from './images/alt-length.js';
import { buttonNameRule } from './a11y/button-name.js';
import { headingOrderRule } from './a11y/heading-order.js';
import { colorContrastRule } from './a11y/color-contrast.js';
import { labelNameMismatchRule } from './a11y/label-name-mismatch.js';
import { descriptionPixelWidthRule } from './content/description-pixel-width.js';
import { contentUniqueRule } from './content/heading-unique.js';
import { hiddenTextRule } from './content/hidden-text.js';
import { keywordStuffingRule } from './content/keyword-stuffing.js';
import { isArticlePage, readsAsArticle } from './content/page-kind.js';
import { wordCountRule } from './content/word-count.js';
import { sitemapDomainRule } from './crawl/sitemap-domain.js';
import { estimatePixelWidth, TITLE_FONT_PX } from './content/utils/pixel-width.js';
import { extractMainContent } from './content/utils/text-extractor.js';
import { editorialPolicyRule } from './eeat/editorial-policy.js';
import { aboutPageRule } from './eeat/about-page.js';
import { contactPageRule } from './eeat/contact-page.js';
import { affiliateDisclosureRule } from './eeat/affiliate-disclosure.js';
import { authorExpertiseRule } from './eeat/author-expertise.js';
import { physicalAddressRule } from './eeat/physical-address.js';
import { contentStructureRule } from './geo/content-structure.js';
import { semanticHtmlRule } from './geo/semantic-html.js';
import { modernFormatRule } from './images/modern-format.js';
import { responsiveTechniques } from './images/markup.js';
import { altQualityRule } from './images/alt-quality.js';
import { articleLinksRule } from './content/article-links.js';
import { disclaimersRule } from './eeat/disclaimers.js';
import { anchorTextRule } from './links/anchor-text.js';
import { inboundAnchorTextRule } from './links/inbound-anchor-text.js';
import { redirectChainsRule } from './links/redirect-chains.js';
import { pageWeightRule } from './perf/page-weight.js';
import { responseTimeRule } from './perf/response-time.js';
import { redirectTypeRule } from './redirect/type.js';
import { structuredDataBreadcrumbRule } from './schema/breadcrumb.js';
import { structuredDataPresentRule } from './schema/present.js';
import { socialProfilesRule } from './social/social-profiles.js';
import { tagsInBodyRule } from './social/tags-in-body.js';
import { isLegalUrl, isSignInUrl } from './visitor-url.js';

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

describe('content in boxes named for a header', () => {
  const PAGE = `<p>${words(200)}</p>`;
  const count = async (body: string) => (await judge(wordCountRule, body)).details?.wordCount;

  it('counts the title and the first lines of a part of the page', async () => {
    for (const box of ['class="header"', 'id="header"', 'class="intro header"']) {
      const part = `<div ${box}><h2>Read</h2><p>${words(40)}</p></div>`;
      expect(await count(`<main><h1>Post</h1>${part}${PAGE}</main>`), box).toBe(242);
      expect(await count(`<h1>Post</h1><article>${part}${PAGE}</article>`), box).toBe(242);
      // Beside the page's own content it is the site's
      expect(await count(`<div ${box}><p>${words(40)}</p></div><main><h1>Post</h1>${PAGE}</main>`), box).toBe(201);
    }
  });

  it('still leaves out the menu, the header of the site, the footer and the label of a code box', async () => {
    const menu = '<a href="/a">One</a> <a href="/b">Two</a> <a href="/c">Three</a>';
    for (const box of [`<div class="header">${menu}</div>`, `<div class="site-header"><p>${words(40)}</p></div>`, `<div class="header nav"><p>${words(40)}</p></div>`, `<div class="header navigation-scroll"><p>${words(40)}</p></div>`, `<div class="header" aria-hidden="true"><p>${words(40)}</p></div>`, `<div class="footer"><p>${words(40)}</p></div>`, `<figure><figcaption class="header">${words(40)}</figcaption><pre></pre></figure>`]) {
      expect(await count(`<main><h1>Post</h1>${box}${PAGE}</main>`), box).toBe(201);
    }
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
    expect(await advice(tag('og:title'), tag('og:title') + tag('og:type'))).toBe('Delete those that <head> already has, and move the others into <head>, next to the page title.');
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

describe('an empty button', () => {
  it('that holds a name for each of its states is named by a script, which the source cannot show', async () => {
    const result = await judge(buttonNameRule, '<button class="toggle" data-collapse="Collapse sidebar" data-expand="Expand sidebar"></button>');
    expect(result.message).toContain('needs a rendered check');
  });
  it('has no name when its data- attributes say something else, or the page was rendered', async () => {
    const html = '<button data-added="Added to cart" data-label="Add to cart"></button>';
    expect((await judge(buttonNameRule, html)).message).toContain('no accessible name');
    const states = '<button data-collapse="Collapse sidebar" data-expand="Expand sidebar"></button>';
    expect((await judge(buttonNameRule, states, { rendered$: load(states) })).message).toContain('no accessible name');
  });
});

describe('the words of a page', () => {
  it('leave out the hidden explanation of a term, and keep other hidden text', () => {
    const term = `<span aria-describedby="t1">API</span><span id="t1" hidden>${words(30)}</span><span role="tooltip" hidden>tip</span>`;
    const read = extractMainContent(load(`<body><main><p>Own text ${term} here.</p><div id="more" hidden>closed example</div></main></body>`));
    expect(read).toContain('Own text');
    expect(read).toContain('closed example');
    expect(read).not.toContain('word7');
    expect(read).not.toContain('tip');
  });
});

describe('the width of a title', () => {
  it('counts the pairs a browser draws closer together', () => {
    expect(estimatePixelWidth('Yo', TITLE_FONT_PX)).toBe(23);
    expect(estimatePixelWidth('AV AV', TITLE_FONT_PX)).toBeLessThan(estimatePixelWidth('VV AA', TITLE_FONT_PX));
    expect(estimatePixelWidth('nothing', TITLE_FONT_PX)).toBe(Math.round((556 * 5 + 278 + 222) * 0.02));
  });
});

describe('an editorial signal', () => {
  const article = (inside: string) => `<html><head><meta property="og:type" content="article"></head><body><article><h1>How to write a brief</h1>${inside}<p>${words(400)}</p></article></body></html>`;
  const run = (inside: string) => judge(editorialPolicyRule, article(inside), { url: 'https://example.com/blog/brief' });
  it('is not what an example shown as code says', async () => {
    expect((await run('<pre><code>The plan is reviewed by an agent.</code></pre>')).details?.signals).toEqual([]);
    expect((await run('<p>Reviewed by <a href="/team/ada">Ada</a></p>')).details?.signals).toEqual(['factCheck']);
  });
});

describe('a page that asks to stay out of search', () => {
  const page = (robots: string) => `<html><head>${robots}<meta name="description" content="${'A long description of this page. '.repeat(9)}"></head><body><main><p>${words(150)}</p></main></body></html>`;
  const at = { url: 'https://example.com/help/forms/embed' };
  const rules: Rule[] = [descriptionPixelWidthRule, wordCountRule, structuredDataPresentRule, structuredDataBreadcrumbRule];
  it('is not judged by how it would look or rank there, unless it is a staging site', async () => {
    for (const rule of rules) {
      expect(await status(rule, page('<meta name="robots" content="noindex">'), at)).toBe('not-measured');
      expect(await status(rule, page('<meta name="robots" content="noindex">'), { ...at, staging: true })).toMatch(/warn|fail/);
      expect(await status(rule, page(''), at)).toMatch(/warn|fail/);
    }
  });
});

describe('a sign-in page', () => {
  it('is not asked for an about page, a contact page or an article\'s markup; another page is', async () => {
    const html = '<body><form><input type="password"></form><a href="/lost-password">Lost password</a></body>';
    for (const rule of [aboutPageRule, contactPageRule, semanticHtmlRule]) {
      expect(await status(rule, html, { url: 'https://example.com/login?next=%2Fpay' })).toBe('not-measured');
      expect(await status(rule, html, { url: 'https://example.com/tools' })).toMatch(/warn|fail/);
    }
  });
});

describe('a page of a help section', () => {
  const guide = `<main><h1>How to embed a form</h1>${'<h2>Step</h2>'.repeat(4)}${`<p>${words(120)}</p>`.repeat(7)}</main>`;
  it('is no article for its length; the same text elsewhere is', () => {
    expect(readsAsArticle(load(guide), 'https://example.com/help/how-to-embed-a-form')).toBe(false);
    expect(readsAsArticle(load(guide), 'https://example.com/how-to-embed-a-form')).toBe(true);
    expect(readsAsArticle(load(guide), 'https://example.com/blog/help-a-friend-embed')).toBe(true);
  });
});

describe('the words a page is about', () => {
  const text = (often: string[], times: number) => `<p>${words(260)} ${often.map((word) => `${word} `.repeat(times)).join(' ')}</p>`;
  const run = (h1: string, times = 16, head = '') => status(keywordStuffingRule, `<html lang="en"><head>${head}</head><body><main><h1>${h1}</h1><p>This is the text that you read when you want to know about it.</p>${text(['error', 'correction', 'code', 'level'], times)}</main></body></html>`);
  it('may be said as often as its first word, and no more', async () => {
    expect(await run('Error correction code level')).toBe('pass');
    expect(await run('A guide')).toBe('warn');
    expect(await run('Error correction code level', 60)).toBe('warn');
  });
  it('may stand there in the plural', async () => {
    expect(await run('Errors corrections codes levels')).toBe('pass');
  });
  it('are not weighed on a page kept out of search', async () => {
    expect(await run('A guide', 16, '<meta name="robots" content="noindex">')).toBe('not-measured');
  });
});

describe('the anchor sign of a heading', () => {
  const heading = (text: string) => `<h2>${text}<a class="heading-anchor" href="#x"><span aria-hidden="true">#</span></a></h2>`;
  it('is no part of its text', async () => {
    const twice = await judge(contentUniqueRule, `<main><h1>One</h1>${heading('Examples')}${heading('Examples')}</main>`);
    expect(JSON.stringify(twice.details)).toContain('"examples"');
    const skips = await judge(headingOrderRule, `<main><h1>One</h1>${heading('Two').replaceAll('h2', 'h4')}</main>`);
    expect(JSON.stringify(skips.details)).not.toContain('Two#');
  });
});

describe('the accounts on the page of an author', () => {
  it('are the author\'s, not the site\'s', async () => {
    const links = '<main><a href="https://x.com/jane">X</a><a href="https://www.linkedin.com/in/jane">LinkedIn</a></main>';
    expect((await judge(socialProfilesRule, links, { url: 'https://example.com/author/jane' })).details?.hasProfiles).toBe(false);
    expect((await judge(socialProfilesRule, links, { url: 'https://example.com/team' })).details?.profileCount).toBe(2);
  });
});

describe('a page a little slow', () => {
  it('is judged by its second timing too', async () => {
    const at = (responseTime: number, responseTimeAgain?: number) => status(responseTimeRule, '', { responseTime, ...(responseTimeAgain !== undefined && { responseTimeAgain }) });
    expect(await at(1200, 300)).toBe('not-measured');
    expect(await at(1200, 2400)).toBe('warn');
    expect(await at(1200)).toBe('warn');
    expect(await at(2400, 2500)).toBe('fail');
  });
});

describe('an address that runs on into the markup', () => {
  it('is a malformed link, not a page to ask for', () => {
    const $ = load('<a href="http </div></main><script type=">Reader</a><a href="/a?b=1<2">Fine</a>');
    const { links, invalidLinks } = createAuditContext('https://example.com/', { html: '', $, headers: {}, statusCode: 200, responseTime: 1 });
    expect(invalidLinks).toMatchObject([{ reason: 'malformed' }]);
    expect(links).toHaveLength(1);
  });
});

describe('a field of an API and its link', () => {
  const link = '<a href="#param-page">page</a>';
  const anchors = async (html: string) => (await anchorTextRule.run(createAuditContext('https://example.com/api', { html, $: load(html), headers: {}, statusCode: 200, responseTime: 1 }))).status;
  it('is named by its own name', async () => {
    expect(await anchors(`${link}<table><tr id="param-page"><td><code>page</code></td><td>Number of the page</td></tr></table>`)).toBe('pass');
  });
  it('is still generic where the entry there says something else', async () => {
    expect(await anchors(`${link}<section id="param-page"><p>Prices for teams</p></section>`)).toBe('warn');
  });
});

describe('a contact or demo page', () => {
  it('is as long as its form needs', async () => {
    for (const path of ['/contact', '/en/contact-us/', '/book-a-demo']) {
      expect(await judge(wordCountRule, `<main><p>${words(60)}</p></main>`, { url: `https://example.com${path}` })).toMatchObject({ status: 'not-measured' });
    }
  });
  it('is no article with such a word in its address', async () => {
    for (const path of ['/contact/our-offices', '/democracy', '/contactless-payments']) {
      expect(await status(wordCountRule, `<main><p>${words(60)}</p></main>`, { url: `https://example.com${path}` })).toBe('fail');
    }
  });
});

describe('an alt that names several products', () => {
  const alt = async (text: string) => (await altQualityRule.run(createAuditContext('https://example.com/', { html: '', $: load(`<img src="/a.png" alt="${text}">`), headers: {}, statusCode: 200, responseTime: 1 }))).status;
  it('repeats the word they start with', async () => {
    expect(await alt('A tile compilation showing Nova Media Nova Animate Nova Grab Nova Switch and Nova Design features')).toBe('pass');
  });
  it('is stuffed when it holds little else, or the same name again', async () => {
    expect(await alt('Nova Shoes Nova Boots Nova Sale Nova Shop')).toBe('warn');
    expect(await alt('cheap Nova Shoes online Nova Shoes store Nova Shoes order Nova Shoes')).toBe('warn');
  });
});

describe('a page on software for a field', () => {
  const text = '<p>Patients with depression ask about symptoms, treatment, medication, therapy, diagnosis and their doctor. </p>'.repeat(8);
  it('advises nobody on the field itself', async () => {
    const medical = '<script type="application/ld+json">{"@type":"MedicalWebPage"}</script>';
    expect(await status(disclaimersRule, `${medical}<h1>Building a Mental Health Chatbot</h1>${text}`)).toBe('pass');
    expect(await status(disclaimersRule, `${medical}<h1>Treatment of depression: symptoms and medication</h1>${text}`)).toBe('warn');
  });
});

describe('the number of a section before a label', () => {
  const control = (inside: string, name = 'Live chat, open the index') => `<a href="#i" aria-label="${name}">${inside}</a>`;
  it('is not said to open it', async () => {
    expect(await status(labelNameMismatchRule, control('<span>[ 01 ]</span> Live chat'))).toBe('pass');
  });
  it('leaves other words that the name omits', async () => {
    expect(await status(labelNameMismatchRule, control('<span>[ 01 ]</span> Book a demo'))).toBe('warn');
    expect(await status(labelNameMismatchRule, control('<span>12</span> Live chat'))).toBe('warn');
  });
});

describe('the links of an article', () => {
  it('are not its share buttons', async () => {
    const page = `<article><h1>Post</h1><p>${words(300)} <a href="https://example.org/study">study</a> <a href="https://twitter.com/intent/tweet?url=x">share</a> <a href="https://www.facebook.com/sharer/sharer.php?u=x">share</a></p></article>`;
    expect((await judge(articleLinksRule, page, { url: 'https://example.com/blog/post' })).details).toMatchObject({ externalLinks: 1 });
  });
});

describe('a legal page', () => {
  it('is known by its whole name', () => {
    for (const path of ['/terms-of-use', '/en/privacy-policy/', '/gdpr']) expect(isLegalUrl(`https://example.com${path}`), path).toBe(true);
    for (const path of ['/blog/privacy-in-schools', '/foreign-policy', '/legal-advice']) expect(isLegalUrl(`https://example.com${path}`), path).toBe(false);
  });
});

describe('what a page draws or saves by itself', () => {
  it('a gradient of named colours is no picture behind a text', async () => {
    const on = (image: string) => status(colorContrastRule, `<span style="background-image:${image};background-size:0% 100%">Text</span>`);
    expect(await on('linear-gradient(color-mix(in oklab, var(--a) 22%, transparent), var(--b))')).toBe('not-measured');
    expect(await on('linear-gradient(red, blue), url(/a.png)')).toBe('warn');
    expect(await on('var(--photo)')).toBe('warn');
  });
  it('a file in the address of a download opens no other program', async () => {
    expect(await status(nonHttpProtocolRule, '<a href="data:text/csv,a%2Cb" download="a.csv">Export</a>')).toBe('pass');
    expect(await status(nonHttpProtocolRule, '<a href="data:text/csv,a%2Cb">Export</a>')).toBe('warn');
    expect(await status(nonHttpProtocolRule, '<a href="ftp://example.com/a" download>Export</a>')).toBe('warn');
  });
});

describe('a title in a language that joins its words', () => {
  it('says as much in one word', async () => {
    const title = (lang: string, text: string) => status(titleLengthRule, `<html lang="${lang}"><head><title>${text}</title></head></html>`);
    expect(await title('de', 'Datenschutzbestimmungen - Beispiel')).toBe('pass');
    expect(await title('de', 'Kunden - Beispiel')).toBe('warn');
    expect(await title('en', 'Internationalization - Example')).toBe('warn');
  });
});

describe('a frame', () => {
  it('that is the word for one, unescaped, gets advice for that', async () => {
    const swallowed = await judge(iframeTitleRule, '<p>Shown inside a <iframe loading="lazy"> or even an object of another website.</iframe></p>');
    expect(swallowed.details?.recommendation).toContain('&lt;iframe&gt;');
    const real = await judge(iframeTitleRule, '<iframe src="https://example.org/video"></iframe>');
    expect(real).toMatchObject({ status: 'fail' });
    expect(real.details?.recommendation).toBeUndefined();
  });
});

describe('a skip link with words of its own', () => {
  it('is named as standing after the menu', async () => {
    const menu = Array.from({ length: 12 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('');
    const link = (text: string) => `<header><nav>${menu}</nav></header><main><a href="#body">${text}</a><div id="body"><h1>Handbook</h1><p>${words(200)}</p></div></main>`;
    expect((await judge(skipLinkRule, link('Skip to the handbook'))).message).toContain('comes after the menu');
    expect((await judge(skipLinkRule, link('Read the handbook'))).message).toContain('No skip link');
  });
});

describe('the longest alt', () => {
  it('is listed first', async () => {
    const page = `<img src="/a.png" alt="${'a word '.repeat(22)}"><img src="/b.png" alt="${'a word '.repeat(45)}">`;
    const result = await altLengthRule.run(createAuditContext('https://example.com/', { html: '', $: load(page), headers: {}, statusCode: 200, responseTime: 1 }));
    expect((result.details!.issues as Array<{ severity: string }>).map(({ severity }) => severity)).toEqual(['excessive', 'long']);
  });
});

describe('an entry of a table of contents', () => {
  it('repeats its heading, however generic', async () => {
    const anchors = async (html: string) => (await anchorTextRule.run(createAuditContext('https://example.com/', { html, $: load(html), headers: {}, statusCode: 200, responseTime: 1 }))).status;
    expect(await anchors('<a href="#more">Read more</a><h2 id="more">Read more</h2>')).toBe('pass');
    expect(await anchors('<a href="#more">Read more</a><h2 id="more">Prices</h2>')).not.toBe('pass');
  });
});

describe('a button whose two names hold an apostrophe', () => {
  it('is named by its script in any language', async () => {
    expect((await judge(buttonNameRule, `<button data-collapse="Menü'yü daralt" data-expand="Menü'yü genişlet"></button>`)).status).toBe('not-measured');
    expect((await judge(buttonNameRule, '<button data-collapse="#menu .a" data-expand="#menu .b"></button>')).message).toContain('no accessible name');
  });
});

describe("the accounts on an author's page without a main element", () => {
  it("are the author's, and those in the footer the site's", async () => {
    const page = '<div><a href="https://x.com/jane">X</a> <a href="https://www.linkedin.com/in/jane">LinkedIn</a></div>';
    const at = { url: 'https://example.com/author/jane' };
    expect((await judge(socialProfilesRule, page, at)).details?.hasProfiles).toBe(false);
    expect((await judge(socialProfilesRule, `${page}<footer><a href="https://x.com/shop">X</a></footer>`, at)).details?.profileCount).toBe(1);
  });
});

describe('a skip link past a long menu', () => {
  it('is named, however many stops come before it', async () => {
    const menu = Array.from({ length: 30 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('');
    const page = (text: string, href: string) => `<header><nav>${menu}</nav></header><main><a href="${href}">${text}</a><div id="body"><h1>Handbook</h1><p>${words(200)}</p></div></main>`;
    expect((await judge(skipLinkRule, page('Skip to the handbook', '#body'))).message).toContain('30 stops');
    expect((await judge(skipLinkRule, page('Skip to the handbook', '#nowhere'))).message).toContain('No skip link');
  });
});

describe('a section number in brackets', () => {
  it('is no part of the label, whatever its value', async () => {
    const link = (name: string) => `<a href="#faq" aria-label="${name}"><span>[ 12 ]</span> <span>Questions</span></a>`;
    expect((await judge(labelNameMismatchRule, link('Questions · Open section index'))).status).toBe('pass');
    expect((await judge(labelNameMismatchRule, link('Open section index'))).status).toBe('warn');
  });
});

describe('a link of an article to a subdomain', () => {
  it('leads to no other site', async () => {
    const page = `<article><p>${words(200)} <a href="https://app.example.com/a">app</a> <a href="https://shop.test/b">shop</a></p></article>`;
    expect((await judge(articleLinksRule, page)).details).toMatchObject({ totalLinks: 2, externalLinks: 1, ownSubdomainLinks: 1 });
  });
});
