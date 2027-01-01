/**
 * Markup of sites these rules were not written against, shortened: what is not
 * a problem there, and beside it the nearest thing that is.
 */
import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { aboutPageRule } from './about-page.js';
import { affiliateDisclosureRule } from './affiliate-disclosure.js';
import { authorBylineRule } from './author-byline.js';
import { authorExpertiseRule } from './author-expertise.js';
import { citationsRule } from './citations.js';
import { contactPageRule } from './contact-page.js';
import { contentDatesRule } from './content-dates.js';
import { disclaimersRule } from './disclaimers.js';
import { editorialPolicyRule } from './editorial-policy.js';
import { napConsistencyRule } from './nap-consistency.js';
import { physicalAddressRule } from './physical-address.js';
import { privacyPolicyRule } from './privacy-policy.js';
import { termsOfServiceRule } from './terms-of-service.js';
import { trustSignalsRule } from './trust-signals.js';

const SHOP = 'https://www.example.com/gb/en/';
const POST = 'https://example.com/blog/a-post';
const run = async (rule: AuditRule, body: string, extra: Partial<AuditContext> = {}, head = '') =>
  rule.run(createTestContext(`<html><head>${head}</head><body>${body}</body></html>`, { url: SHOP, ...extra }));
const ARTICLE = '<script type="application/ld+json">{"@type":"NewsArticle","headline":"Phones","description":"An app store for phones"}</script>';
const UNSIGNED = '<script type="application/ld+json">{"@type":"BlogPosting","headline":"Phones"}</script>';
const PUBLISHER = '<script type="application/ld+json">{"@type":"NewsMediaOrganization","name":"The Example"}</script>';
const MEDICAL = '<script type="application/ld+json">{"@type":"MedicalWebPage","name":"Diabetes"}</script>';
const WEB_PAGE = '<script type="application/ld+json">{"@type":"WebPage","name":"Strengthening"}</script>';
const PROGRAMME = 'https://example.org/countries/country-office-strengthening';
const LONG_PAGE = `<h1>Strengthening</h1><h2>A</h2><h2>B</h2><h2>C</h2>${`<p>${'offices plan their work with the ministries '.repeat(10)}</p>`.repeat(12)}`;
const NEWS = `<h1>Public health campaigns</h1><p>${'The government marks public health days. '.repeat(5)}</p>`;

const CASES: Array<[rule: AuditRule, what: string, body: string, status: string, extra?: Partial<AuditContext>, head?: string]> = [
  [aboutPageRule, 'the own about page with its full address', '<footer><a href="https://example.com/gb/en/this-is-ikea/about-us/">About us</a></footer>', 'pass'],
  [aboutPageRule, 'the about page of another site', '<footer><a href="https://other.org/about-us">About us</a></footer>', 'warn'],

  [affiliateDisclosureRule, 'a sponsored mark on the own newsletter', '<a rel="sponsored" href="https://example.com/newsletters/">Newsletter</a>', 'pass'],
  [affiliateDisclosureRule, 'a sponsored link to another site', '<a rel="sponsored" href="https://host.net/">Host</a>', 'warn'],
  [affiliateDisclosureRule, 'an affiliate link behind an own address', '<a rel="sponsored" href="/go/hosting">Host</a>', 'warn'],
  [affiliateDisclosureRule, 'a disclosure in Turkish', '<a rel="sponsored" href="https://link.amazon/B0">Kablo</a><p>Bu içerik marka iş birliği içeriyor.</p>', 'pass'],
  [affiliateDisclosureRule, 'a security disclosure policy', '<a rel="sponsored" href="https://host.net/">Host</a><footer><a href="/responsible-disclosure">Responsible Disclosure policy</a></footer>', 'warn'],

  [authorBylineRule, 'a theme credit and a comment form on a post', '<div id="respond"><p class="comment-form-author"><label>Name *</label></p></div><footer class="site-footer"><a rel="author" href="https://themes.test">Built with Theme</a></footer>', 'warn', { url: POST }, UNSIGNED],
  [authorBylineRule, 'an author in the footer of the article', '<article><footer>By <a rel="author" href="/ada">Ada Bell</a></footer></article>', 'pass', { url: POST }],
  [authorBylineRule, 'the people quoted on a list', '<small class="author">Albert Einstein</small><small class="author">Jane Austen</small>', 'not-measured'],

  [authorBylineRule, 'a long page that calls itself a WebPage', LONG_PAGE, 'not-measured', { url: PROGRAMME }, WEB_PAGE],
  [authorBylineRule, 'the same page that says nothing of itself', LONG_PAGE, 'not-measured', { url: PROGRAMME }],
  [authorBylineRule, 'a post beside the WebPage a plugin writes', LONG_PAGE, 'warn', { url: PROGRAMME }, WEB_PAGE + ARTICLE],

  [disclaimersRule, 'a calendar of public health days', NEWS, 'pass', {}, '<title>Public health campaigns</title>'],
  [editorialPolicyRule, 'an article with no policy but a department of ethics policy', '<a href="/products/fact-sheet">Facts</a>', 'warn', { url: POST }, UNSIGNED + PUBLISHER],
  [editorialPolicyRule, 'the ethics code a newspaper links beside an article', '<footer><a href="/ethics">Ethics</a></footer>', 'pass', { url: POST }],

  [authorExpertiseRule, 'a reference page signed by a team', '<h1>NgClass</h1>', 'not-measured', {}, '<meta name="author" content="Angular Team">'],
  [authorExpertiseRule, 'a post signed by a name alone', '<h1>Post</h1><p class="byline">Ada Bell</p>', 'warn', { url: POST }, UNSIGNED],

  [contactPageRule, 'a product review form', '<div id="review_form"><form id="commentform" class="comment-form"><textarea name="comment"></textarea></form></div>', 'warn'],
  [contactPageRule, 'a contact form and an address', '<form id="contact-form"><textarea name="message"></textarea></form><a href="mailto:a@example.com">Mail</a>', 'pass'],

  [contentDatesRule, 'the birthday of the person described', '<span class="author-born-date">March 14, 1879</span>', 'not-measured'],
  [contentDatesRule, 'a visible publication date', '<span class="post-date">March 14, 2026</span>', 'pass'],

  [disclaimersRule, 'window treatments', `<main><h1>Window treatments</h1><p>${'Window treatments keep the light out. '.repeat(8)}</p><script type="text/state">{"a":"${'treatments '.repeat(9)}"}</script></main>`, 'pass'],
  [disclaimersRule, 'treatments of a disease', `<main><h1>Diabetes treatments</h1><p>${'Treatments ease the symptoms. '.repeat(8)}</p></main>`, 'warn', {}, MEDICAL],

  [physicalAddressRule, 'a news article about a store', '<h1>Phones</h1>', 'pass', {}, ARTICLE],
  [physicalAddressRule, 'a list of reviews with product in its classes', '<article class="product-card"><h3>Phone</h3></article><a class="app-store-badge" href="https://apps.apple.com/">App</a>', 'pass'],
  [physicalAddressRule, 'a shop', '<a class="cart-contents" href="/cart">0 items</a>', 'warn'],
  [physicalAddressRule, 'a product with a price', '<div class="product"><span class="price">$5</span></div>', 'warn'],
  [physicalAddressRule, 'a restaurant in the schema', '<h1>Menu</h1>', 'warn', {}, '<script type="application/ld+json">{"@type": "Restaurant","name":"Ada"}</script>'],

  [termsOfServiceRule, 'a developer preview', '<span class="adev-dev-preview">preview</span>', 'not-measured'],
  [termsOfServiceRule, 'reviews by users', '<a href="/register">Register</a><div class="review-list">Great</div>', 'warn'],

  // A second set of sites
  [affiliateDisclosureRule, 'an offer of sponsored posts to companies', '<a rel="sponsored" href="https://host.net/">Host</a><h3>Sponsored Posts</h3><p>We do have sponsored post options for companies.</p>', 'warn'],
  [affiliateDisclosureRule, 'a post labelled as sponsored', '<a rel="sponsored" href="https://host.net/">Host</a><span class="label">Sponsored Post</span>', 'pass'],
  [affiliateDisclosureRule, 'a partner program in the menu', '<a rel="sponsored" href="https://host.net/">Host</a><nav><a href="/partners">Partner program</a></nav>', 'warn'],

  [authorBylineRule, 'the author of a product on a list', '<div class="product-list"><div class="author">Kolektif</div></div>', 'not-measured'],
  [authorBylineRule, 'an author named in a list of authors', '<h1>Post</h1>', 'pass', { url: POST }, '<script type="application/ld+json">[{"@type":"Article","author":[{"@type":"Person","name":"Ada"}]}]</script>'],
  [authorExpertiseRule, 'profiles of the leadership', '<div class="has-bio"><a href="https://www.linkedin.com/in/ada">Ada</a></div>', 'not-measured'],
  [authorExpertiseRule, 'a publication signed by its publisher', '<article><h1>Report</h1><div class="file--author"><div>Author(s)</div> <div>UNICEF</div></div></article>', 'not-measured', { url: 'https://www.unicef.org/news/report' }],
  [authorExpertiseRule, 'a publication signed by somebody else', '<article><h1>Report</h1><div class="file--author"><div>Author(s)</div> <div>Ada L.</div></div></article>', 'warn', { url: 'https://www.unicef.org/news/report' }],

  [citationsRule, 'an article that links to a .org nobody vouches for', '<article><h1>Kits</h1><p><a href="https://www.example.org/">30</a></p></article>', 'not-measured', { url: POST }, UNSIGNED],
  [citationsRule, 'an article that links to a standard', '<article><h1>Kits</h1><p><a href="https://www.w3.org/TR/">W3C</a></p></article>', 'pass', { url: POST }],

  [contentDatesRule, 'an article whose only date is the time of the answer', '<h1>Post</h1>', 'warn', { url: POST, headers: { date: 'Mon, 28 Dec 2026 09:10:00 GMT', 'last-modified': 'Mon, 28 Dec 2026 08:39:53 GMT' } }, UNSIGNED],
  [contentDatesRule, 'a file last changed in May', '<h1>Post</h1>', 'pass', { url: POST, headers: { date: 'Mon, 28 Dec 2026 09:10:00 GMT', 'last-modified': 'Mon, 04 May 2026 08:39:53 GMT' } }],

  [disclaimersRule, 'accessibility debt', `<main><h1>Accessibility debt</h1><p>${'Accessibility debt grows with each release. '.repeat(8)}</p></main>`, 'pass'],
  [disclaimersRule, 'credit card debt', `<main><h1>Credit card debt</h1><p>${'Pay off debt before you take out loans. '.repeat(8)}</p></main>`, 'warn', {}, '<script type="application/ld+json">{"@type":"CreditCard","name":"Card"}</script>'],
  [disclaimersRule, 'a disclaimer in the text, beside a small line about something else', `<main><h1>Diabetes treatments</h1><p>${'Treatments ease the symptoms. '.repeat(8)}</p><p>This is not medical advice.</p><small>© Clinic</small></main>`, 'pass'],

  [editorialPolicyRule, 'a topic named ethics', '<nav><a href="/category/ethics">Ethics</a></nav>', 'warn', { url: POST }, UNSIGNED + PUBLISHER],

  [physicalAddressRule, 'an address under a list of types', '<a class="cart" href="/cart">0</a>', 'pass', {}, '<script type="application/ld+json">{"@graph":[{"@type":["Organization","OnlineStore"],"address":{"@type":"PostalAddress","streetAddress":"Cemal Ulusoy Caddesi No:43","addressCountry":"TR"}}]}</script>'],
  [physicalAddressRule, 'the address of an event a shop lists', '<a class="cart" href="/cart">0</a>', 'warn', {}, '<script type="application/ld+json">{"@type":"Event","location":{"@type":"Place","address":{"streetAddress":"Main 1","addressLocality":"Bonn"}}}</script>'],
  [physicalAddressRule, 'a shop that links its imprint', '<a class="cart" href="/cart">0</a><footer><a href="/about/">About us (Impressum)</a></footer>', 'not-measured'],
  [physicalAddressRule, 'a contact page without an address', '<a class="cart" href="/cart">0</a><footer><a href="/contact/">Contact</a></footer>', 'warn', { url: 'https://example.com/contact' }],
  [physicalAddressRule, 'an imprint without an address', '<a class="cart" href="/cart">0</a><footer><a href="/contact/">Contact</a><a href="/impressum/">Impressum</a></footer>', 'warn', { url: 'https://example.com/impressum' }],

  [privacyPolicyRule, 'advice for parents and a page for legal texts', '<nav><a href="/es/cuidado-infantil/privacidad-en-linea">Privacidad en línea</a></nav><footer><a href="/es/aviso-legal">Aviso legal</a></footer>', 'not-measured'],
  [privacyPolicyRule, 'advice for parents alone', '<nav><a href="/es/cuidado-infantil/privacidad-en-linea">Privacidad en línea</a></nav>', 'warn'],
  [privacyPolicyRule, 'a policy named by its address', '<p><a href="/es/politica-de-privacidad">aquí</a></p>', 'pass'],
  [privacyPolicyRule, 'the legal page that names no policy', '<footer><a href="/legal">Legal</a></footer>', 'warn', { url: 'https://example.com/legal' }],

  [termsOfServiceRule, 'the form of a newsletter', '<form id="newsletter-form"><input type="email"><button class="newsletter-signup">Sign Up Now</button></form><form><input type="email"><button>Sign Up</button></form>', 'not-measured'],
  [termsOfServiceRule, 'the form for an account', '<form><input type="email"><input type="password"><button>Sign Up</button></form>', 'warn'],
  [termsOfServiceRule, 'an account and a page for legal texts', '<form><input type="password"><button>Sign Up</button></form><footer><a href="/legal/">Legal</a></footer>', 'not-measured'],
];

describe('eeat-trust-signals reads whole words', () => {
  it.each([
    ['a remark in a box named review-notice', '<div class="ky-landing-review-notice">Mobil uygulamada üye olamazsınız.</div>', []],
    ['random letters and a pressed button', '<div class="js-view-dom-id-29bbbd82"></div><a class="btn-white-pressed">Work</a><h3 class="heading--press-release">News</h3><p>Advisable in all associations.</p>', []],
    ['a review with stars, and the press', '<div class="review">★★★★★ Great</div><div class="press-logos"><img alt="Daily"></div>', ['reviews', 'media']],
  ])('%s', async (_, body, types) => {
    expect((await run(trustSignalsRule, body)).details).toMatchObject({ signalTypes: types });
  });
});

describe('eeat-nap-consistency', () => {
  const organization = (phone?: string) => `<html><head><script type="application/ld+json">{"@type":"Organization","name":"Acme"${phone ? `,"telephone":"${phone}"` : ''}}</script></head><body></body></html>`;
  const verdict = async (...phones: Array<string | undefined>) => {
    const { contexts } = await createTestSite(phones.map((phone, i) => ({ url: `https://example.com/${i}`, html: organization(phone) })));
    return (await napConsistencyRule.run([...contexts.values()][0]!)).status;
  };
  it('needs two statements to compare', async () => {
    expect(await verdict(undefined, undefined)).toBe('not-measured');
    expect(await verdict('0212 519 87 20', undefined)).toBe('not-measured');
    expect(await verdict('0212 519 87 20', '0212 519 87 20')).toBe('pass');
    expect(await verdict('0212 519 87 20', '0212 519 87 21')).toBe('warn');
  });
});

describe('sites the E-E-A-T rules were not tuned for', () => {
  it.each(CASES)('$0.id: %s', async (...args) => {
    const [rule, what, body, status, extra, head] = args;
    expect((await run(rule, body, extra, head)).status, what).toBe(status);
  });

  it('names no live chat for a Snapchat icon, and one for a chat widget', async () => {
    const methods = async (body: string) => ((await run(contactPageRule, body)).details as { contactMethods: string[] }).contactMethods;
    expect(await methods('<i class="icon-snapchat-ghost"></i>')).toEqual([]);
    expect(await methods('<div class="live-chat"></div>')).toEqual(['live chat']);
    expect(await methods('<div id="chat-widget"></div>')).toEqual(['live chat']);
  });

  it('counts the outside links of an article, not the social and share links around it', async () => {
    const chrome = '<div class="webtekno-footer"><a href="https://www.facebook.com/webtekno">f</a><a href="https://onedio.com/">o</a></div><a href="https://twitter.com/intent/tweet?url=x">Share</a>';
    const cited = await run(citationsRule, `<p>As <a href="https://maker.test/x">Maker</a> says</p>${chrome}`, { url: POST }, UNSIGNED);
    expect(cited).toMatchObject({ status: 'warn', message: expect.stringMatching(/^1 external link found, but none to a site on this check's list/) });
    expect((await run(citationsRule, `<p>Text</p>${chrome}`, { url: POST })).status).toBe('pass');
    // The theme's credit is no source
    const meta = await run(citationsRule, '<div class="widget-area"><a href="https://wordpress.org/">WordPress.org</a></div>');
    expect(meta.details).toMatchObject({ citationCount: 0 });
  });

  it('takes a trust signal from what vouches for the business', async () => {
    const types = async (body: string) => ((await run(trustSignalsRule, body)).details as { signalTypes: string[] }).signalTypes;
    expect(await types('<div class="media-object">Ideas</div><span class="badge">New</span><img src="https://secure.gravatar.com/a"><p>Code licensed under an MIT-style licence. Prices are for operating systems.</p>')).toEqual([]);
    expect(await types('<img src="/img/secure-checkout.png">')).toEqual(['security']);
    expect(await types('<div class="trust-badge"><img src="/a.png"></div>')).toEqual(['professional']);
    expect(await types('<p>A licensed contractor.</p>')).toEqual(['professional']);
  });
});

describe('links that name something else', () => {
  it('does not take a department called Ethics for an editorial policy', async () => {
    expect((await run(editorialPolicyRule, '<nav><a href="/about/ethics">Ethics</a></nav>')).details).toMatchObject({ hasEditorialPolicy: false });
    expect((await run(editorialPolicyRule, '<nav><a href="/about/editorial-policy">Editorial policy</a></nav>')).details).toMatchObject({ hasEditorialPolicy: true });
  });

  it('does not take the licence of campaign logos for the terms of the site', async () => {
    const url = 'https://example.org/campaigns';
    expect((await run(termsOfServiceRule, '<p>Terms for our logos <a href="/campaigns/terms-of-use">here</a>.</p>', { url })).details).toMatchObject({ hasTermsOfService: false });
    expect((await run(termsOfServiceRule, '<p>By joining you accept <a href="/terms-of-use">these</a>.</p>', { url })).details).toMatchObject({ hasTermsOfService: true });
  });
});
