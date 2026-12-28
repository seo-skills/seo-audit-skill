/**
 * Markup of sites these rules were not written against, shortened: what is not
 * a problem there, and beside it the nearest thing that is.
 */
import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { aboutPageRule } from './about-page.js';
import { affiliateDisclosureRule } from './affiliate-disclosure.js';
import { authorBylineRule } from './author-byline.js';
import { authorExpertiseRule } from './author-expertise.js';
import { citationsRule } from './citations.js';
import { contactPageRule } from './contact-page.js';
import { contentDatesRule } from './content-dates.js';
import { disclaimersRule } from './disclaimers.js';
import { physicalAddressRule } from './physical-address.js';
import { termsOfServiceRule } from './terms-of-service.js';
import { trustSignalsRule } from './trust-signals.js';

const SHOP = 'https://www.example.com/gb/en/';
const POST = 'https://example.com/blog/a-post';
const run = async (rule: AuditRule, body: string, extra: Partial<AuditContext> = {}, head = '') =>
  rule.run(createTestContext(`<html><head>${head}</head><body>${body}</body></html>`, { url: SHOP, ...extra }));
const ARTICLE = '<script type="application/ld+json">{"@type":"NewsArticle","headline":"Phones","description":"An app store for phones"}</script>';

const CASES: Array<[rule: AuditRule, what: string, body: string, status: string, extra?: Partial<AuditContext>, head?: string]> = [
  [aboutPageRule, 'the own about page with its full address', '<footer><a href="https://example.com/gb/en/this-is-ikea/about-us/">About us</a></footer>', 'pass'],
  [aboutPageRule, 'the about page of another site', '<footer><a href="https://other.org/about-us">About us</a></footer>', 'warn'],

  [affiliateDisclosureRule, 'a sponsored mark on the own newsletter', '<a rel="sponsored" href="https://example.com/newsletters/">Newsletter</a>', 'pass'],
  [affiliateDisclosureRule, 'a sponsored link to another site', '<a rel="sponsored" href="https://host.net/">Host</a>', 'warn'],
  [affiliateDisclosureRule, 'an affiliate link behind an own address', '<a rel="sponsored" href="/go/hosting">Host</a>', 'warn'],
  [affiliateDisclosureRule, 'a disclosure in Turkish', '<a rel="sponsored" href="https://link.amazon/B0">Kablo</a><p>Bu içerik marka iş birliği içeriyor.</p>', 'pass'],
  [affiliateDisclosureRule, 'a security disclosure policy', '<a rel="sponsored" href="https://host.net/">Host</a><footer><a href="/responsible-disclosure">Responsible Disclosure policy</a></footer>', 'warn'],

  [authorBylineRule, 'a theme credit and a comment form on a post', '<div id="respond"><p class="comment-form-author"><label>Name *</label></p></div><footer class="site-footer"><a rel="author" href="https://woocommerce.com">Built with Storefront</a></footer>', 'warn', { url: POST }],
  [authorBylineRule, 'an author in the footer of the article', '<article><footer>By <a rel="author" href="/ada">Ada Lovelace</a></footer></article>', 'pass', { url: POST }],
  [authorBylineRule, 'the people quoted on a list', '<small class="author">Albert Einstein</small><small class="author">Jane Austen</small>', 'not-measured'],

  [authorExpertiseRule, 'a reference page signed by a team', '<h1>NgClass</h1>', 'not-measured', {}, '<meta name="author" content="Angular Team">'],
  [authorExpertiseRule, 'a post signed by a name alone', '<h1>Post</h1>', 'warn', { url: POST }, '<meta name="author" content="Ada">'],

  [contactPageRule, 'a product review form', '<div id="review_form"><form id="commentform" class="comment-form"><textarea name="comment"></textarea></form></div>', 'warn'],
  [contactPageRule, 'a contact form and an address', '<form id="contact-form"><textarea name="message"></textarea></form><a href="mailto:a@example.com">Mail</a>', 'pass'],

  [contentDatesRule, 'the birthday of the person described', '<span class="author-born-date">March 14, 1879</span>', 'not-measured'],
  [contentDatesRule, 'a visible publication date', '<span class="post-date">March 14, 2026</span>', 'pass'],

  [disclaimersRule, 'window treatments', `<main><h1>Window treatments</h1><p>${'Window treatments keep the light out. '.repeat(8)}</p><script type="text/state">{"a":"${'treatments '.repeat(9)}"}</script></main>`, 'pass'],
  [disclaimersRule, 'treatments of a disease', `<main><h1>Diabetes treatments</h1><p>${'Treatments ease the symptoms. '.repeat(8)}</p></main>`, 'warn'],

  [physicalAddressRule, 'a news article about a store', '<h1>Phones</h1>', 'pass', {}, ARTICLE],
  [physicalAddressRule, 'a list of reviews with product in its classes', '<article class="product-card"><h3>Phone</h3></article><a class="app-store-badge" href="https://apps.apple.com/">App</a>', 'pass'],
  [physicalAddressRule, 'a shop', '<a class="cart-contents" href="/cart">0 items</a>', 'warn'],
  [physicalAddressRule, 'a product with a price', '<div class="product"><span class="price">$5</span></div>', 'warn'],
  [physicalAddressRule, 'a restaurant in the schema', '<h1>Menu</h1>', 'warn', {}, '<script type="application/ld+json">{"@type": "Restaurant","name":"Ada"}</script>'],

  [termsOfServiceRule, 'a developer preview', '<span class="adev-dev-preview">preview</span>', 'pass'],
  [termsOfServiceRule, 'reviews by users', '<div class="review-list">Great</div>', 'warn'],
];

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
    const cited = await run(citationsRule, `<p>As <a href="https://siemens.com/x">Siemens</a> says</p>${chrome}`, { url: POST });
    expect(cited).toMatchObject({ status: 'warn', message: '1 external link found, but none to recognized authoritative sources' });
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
