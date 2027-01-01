/**
 * Markup of ten sites met for the first time, shortened: what these rules took
 * for a fault, marked FIXED, and beside it the nearest markup that is one.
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

const POST = 'https://example.com/blog/a-post';
const DOCS = { url: 'https://docs.example.com/howto/fields' };
const SITE = '<meta property="og:site_name" content="Kestrel Project">';
const ld = (...nodes: object[]) => `<script type="application/ld+json">${JSON.stringify({ '@graph': nodes })}</script>`;
const post = (author: object = { '@type': 'Person', name: 'Ada Bell' }, type = 'BlogPosting') => ({ '@type': type, headline: 'A post', author });
const ADA = { '@type': 'Person', '@id': '#ada', name: 'Ada Bell' };
const LONG = `<h2>A</h2><h2>B</h2><h2>C</h2>${`<p>${'words of a long text that runs on and on '.repeat(10)}</p>`.repeat(12)}`;
const REVIEWS = `<div class="jdgm-rev"><span class="jdgm-rev__author">Justin Walker</span></div><div class="jdgm-rev"><span class="jdgm-rev__author">Jane Grant</span></div>`;
const VERDICT = `<main><h1>Verdict</h1><p>${'The verdict was read. '.repeat(6)} The jury left.</p></main>`;
const HEALTH = `<main><h1>Symptoms and treatment of a disease</h1><p>${'The doctor names the symptoms, the diagnosis and the treatment of the disease. '.repeat(6)}</p></main>`;
/** An article that names no author */
const UNSIGNED = ld({ '@type': 'BlogPosting', headline: 'A post' });
const LOGIN = '<form action="/login"></form><a href="/register">Register</a>';
const LOAN = `<main><h1>Loans and insurance</h1><p>${'Compare loans, a mortgage and credit with their interest rates. '.repeat(6)}</p></main>`;
const ADDRESS = '1003 E 52nd St, Austin TX 78751';
const API_REFERENCE = { url: 'https://example.com/developers/api' };
const RELATED = `<div class="author-more-section"><div class="author-more-posts">${[1, 2, 3].map((n) => `<div class="author-more-item"><a href="/blog/p${n}"><h3>Post number ${n}</h3></a></div>`).join('')}</div></div>`;
const SPONSOR = '<a rel="sponsored noopener" href="https://host.net/"><img src="/host.svg" alt="Host"></a>';
const contents = (...titles: string[]) => `<div>${titles.map((title) => `<a href="#${title.toLowerCase().replace(' ', '-')}">${title}</a>`).join('')}</div>`;
const outside = (text: string) => `<main><article><p>Text</p>${text}</article></main><div class="feedback"><p>To help us improve this site, we would like to know more about your visit today. <a href="https://survey.net/s/1">Fill in this survey</a>. It opens in a new tab and takes two minutes of your time.</p></div>`;

type Case = [rule: AuditRule, what: string, body: string, status: string, message: RegExp, extra?: Partial<AuditContext>, head?: string];

const CASES: Case[] = [
  [aboutPageRule, 'FIXED the site by its name, on its main host', '<footer><a href="https://www.example.com/start/">About Kestrel</a></footer>', 'pass', /found/, DOCS, SITE],
  [aboutPageRule, 'FIXED the name in the address of the site', '<a href="/start/">About Example</a>', 'pass', /found/],
  [aboutPageRule, 'FIXED Kurdish', '<nav><a href="/x">Derbarê me de</a></nav>', 'pass', /found/],
  [aboutPageRule, 'FIXED Kurdish, by the address', '<a href="/derbare-me-de">Em kî ne</a>', 'pass', /found/],
  [aboutPageRule, 'a page about its subject', '<a href="/about-these-docs">About this documentation</a><a href="/k">About Kes</a><a href="/c">About cookies</a>', 'warn', /has a name this check knows for an about page/, DOCS, SITE],
  [aboutPageRule, "another site's about page by name", '<a href="https://about.other.net/">About Kestrel</a>', 'warn', /has a name this check knows for an about page/, DOCS, SITE],

  [contactPageRule, 'FIXED Kurdish', '<a href="/x#iletisim"><span>Peywendî</span></a>', 'pass', /Contact page found/],
  [contactPageRule, 'FIXED Kurdish, the other word', '<a href="/x">Têkilî</a>', 'pass', /Contact page found/],
  [contactPageRule, 'FIXED says what this page lacks', '<a href="/x">Têkilî bi xebatê re</a>', 'warn', /^No link on this page has a name this check knows for a contact page/],

  [contactPageRule, 'FIXED an example number in API documentation', '<p>Write the number like +905321234567.</p>', 'warn', /No other way to reach you was found here/, API_REFERENCE],
  [contactPageRule, 'a number on any other page', '<p>Call +905321234567.</p>', 'warn', /The one way found to reach you here is phone/],
  [contactPageRule, 'a number to call in the documentation', '<a href="tel:+905321234567">Call us</a>', 'warn', /The one way found to reach you here is phone/, API_REFERENCE],

  ...['Editöryal standartlarımızHer yazıyı nasıl araştırırız.', 'Yayın İlkeleri', 'Redaktionelle Richtlinien', 'Charte éditoriale', 'Política editorial', 'Redactiestatuut'].map((name): Case => [
    editorialPolicyRule, `FIXED "${name}"`, `<a href="/x">${name}</a>`, 'pass', /Editorial policy page found/, { url: POST }, ld(post())],
  ),
  [editorialPolicyRule, 'an article about such policies', '<a href="/x">Yayın ilkeleri nasıl yazılır</a>', 'warn', /has a name this check knows for an editorial policy/, { url: POST }, ld({ '@type': 'NewsMediaOrganization', name: 'The Example' }, post())],

  [privacyPolicyRule, 'FIXED Dutch', '<footer><a href="/nl/x">Privacybeleid</a></footer>', 'pass', /found in footer/],
  [privacyPolicyRule, 'FIXED Dutch, the other word', '<footer><a href="/nl/x">Privacyverklaring</a></footer>', 'pass', /found in footer/],
  [privacyPolicyRule, 'a Dutch article about policies', '<a href="/blog/nl-1">Een privacybeleid schrijven</a>', 'warn', /has a name this check knows for a privacy policy/],
  [privacyPolicyRule, 'FIXED one page for both texts', '<footer><a href="/legal/">Legal and Privacy</a></footer>', 'not-measured', /Legal and Privacy/],

  [termsOfServiceRule, 'FIXED Dutch', `${LOGIN}<footer><a href="/nl/x">Algemene voorwaarden</a></footer>`, 'pass', /found in footer/],
  [termsOfServiceRule, 'FIXED one page for both texts', `${LOGIN}<footer><a href="/legal/">Legal &amp; Privacy</a></footer>`, 'not-measured', /may hold them/],
  [termsOfServiceRule, 'FIXED a comment in code', '<pre><code><span class="token comment">/* old */</span></code></pre>', 'not-measured', /does not show two signs/],
  [termsOfServiceRule, 'FIXED an icon of comments', '<h1>Chat <i class="fas fa-comments"></i></h1>', 'not-measured', /does not show two signs/],
  [termsOfServiceRule, 'FIXED a post filed under a review journal', '<li class="post-1 type-post status-publish hentry desk_the-review-journal">A post</li>', 'not-measured', /does not show two signs/],
  [termsOfServiceRule, 'FIXED a tag about reviews', '<article class="card tag-peer-review">A post</article>', 'not-measured', /does not show two signs/],
  [termsOfServiceRule, 'FIXED "Sign Up" in a headline', '<a href="/a">Do You Live in Springfield? Sign Up for Free Testing</a>', 'not-measured', /does not show two signs/],
  [termsOfServiceRule, 'a button that says so', '<a href="/login">Log in</a><a href="/a">Sign Up for free</a>', 'warn', /has a name this check knows for a terms of service page/],
  [termsOfServiceRule, 'FIXED a step in the table of contents', `${contents('Check Inbox', 'Create Account')}<h2 id="create-account">Create Account</h2>`, 'not-measured', /does not show two signs/],
  [termsOfServiceRule, 'FIXED the same where a script writes the text', contents('Check Inbox', 'Troubleshooting', 'Create Account'), 'not-measured', /does not show two signs/],
  [termsOfServiceRule, 'a menu entry that leads to the form', `<a href="/login">Log in</a>${contents('Our Features', 'Our Pricing', 'Sign Up')}<section id="sign-up"><form></form></section>`, 'warn', /has a name this check knows for a terms of service page/],
  [termsOfServiceRule, 'a button a script answers', '<a href="/login">Log in</a><a href="#">Sign Up</a><a href="#modal">Create Account</a>', 'warn', /has a name this check knows for a terms of service page/],
  [termsOfServiceRule, 'comments of readers', '<a href="/register">Register</a><ol><li class="comment">Nice</li></ol>', 'warn', /has a name this check knows for a terms of service page/],
  [termsOfServiceRule, 'comments a script loads', '<a href="/register">Register</a><div class="comments"></div>', 'warn', /has a name this check knows for a terms of service page/],

  [citationsRule, 'FIXED a survey beside the text', outside(''), 'pass', /No external citations/, { url: POST }, ld(post())],
  [citationsRule, 'a link in the text beside the survey', outside('<a href="https://other.com/x">X</a>'), 'warn', /^1 external link found/, { url: POST }, ld(post())],
  [citationsRule, 'a page without a main', '<article><a href="https://other.com/x">X</a></article>', 'warn', /^1 external link found/, { url: POST }, ld(post())],
  [citationsRule, 'FIXED a medical journal', '<article><a href="https://jamanetwork.com/journals/jama/1">Study</a></article>', 'pass', /1 authoritative/, { url: POST }, ld(post())],
  [citationsRule, 'a name that ends like a journal', '<article><a href="https://notbmj.com/1">Blog</a></article>', 'warn', /1 external link/, { url: POST }, ld(post())],

  [citationsRule, "FIXED a product's own documentation", '<article><a href="https://docs.other.com/cli">The command</a></article>', 'not-measured', /documentation at docs\.other\.com; whether it is an authority/, { url: POST }, ld(post())],
  [citationsRule, 'FIXED documentation beside a .org site', '<article><a href="https://other.com/docs/a">A</a><a href="https://b.org/">B</a></article>', 'not-measured', /1 \.org site, such as b\.org and the documentation at other\.com; whether they are/, { url: POST }, ld(post())],
  [citationsRule, "FIXED the author's own profiles", '<article><a href="https://a.com/x">A</a><p><a rel="me noopener" href="https://social.net/in/ada">Ada</a></p></article>', 'warn', /^1 external link found, but none to a site on this check's list/, { url: POST }, ld(post())],

  [affiliateDisclosureRule, "FIXED the campaign of a sponsor's banner", '<a href="https://host.net/?utm_source=partnerships&amp;utm_medium=web">Host</a>', 'pass', /No affiliate/],
  ...['affiliate', 'affiliates', 'partner', 'partner_x', 'partner-42'].map((source): Case => [
    affiliateDisclosureRule, `utm_source=${source}`, `<a href="https://host.net/?utm_source=${source}">Host</a>`, 'warn', /1 affiliate link/,
  ]),

  [authorExpertiseRule, 'FIXED an author given by @id', '<span class="byline">By Ada Bell Jones</span>', 'pass', /own page/, { url: POST }, ld(post({ '@id': '#ada' }), { ...ADA, url: 'https://example.com/people/ada' })],
  [authorExpertiseRule, 'an @id whose node says nothing more', '<span class="byline">By Ada Bell Jones</span>', 'warn', /The page names Ada Bell(?: Jones)? as its author/, { url: POST }, ld(post({ '@id': '#ada' }), ADA)],
  [authorExpertiseRule, 'FIXED the humans.txt of the head', '<h1>Post</h1>', 'not-measured', /No author present/, { url: POST }, '<link rel="author" href="/humans.txt">'],
  [authorExpertiseRule, 'FIXED a list of posts in a box named after the author', RELATED, 'not-measured', /No author present/, { url: POST }],
  [authorExpertiseRule, 'the same list under the name of the author', `<div class="author-page"><a rel="author" href="https://other.com/ada">Ada Bell Jones</a>${RELATED}</div>`, 'warn', /The page names Ada Bell(?: Jones)? as its author/, { url: POST }, UNSIGNED],
  [authorExpertiseRule, 'FIXED customers who wrote reviews', `<h1>Soap</h1>${LONG}${REVIEWS}`, 'not-measured', /No author present/, { url: 'https://example.com/collections/utility-bar-soap' }],
  [authorExpertiseRule, 'the author of a published review', '<div class="review"><span class="author">Ada Bell Jones</span></div>', 'warn', /The page names Ada Bell(?: Jones)? as its author/, { url: POST }, UNSIGNED],
  [authorExpertiseRule, 'the author of the one review marked up', '<div itemprop="review"><span class="author">Ada Bell Jones</span></div>', 'warn', /The page names Ada Bell(?: Jones)? as its author/, { url: POST }, UNSIGNED],

  [authorBylineRule, 'FIXED an author given by @id', '<h1>Post</h1>', 'pass', /byline found/, { url: POST }, ld(post({ '@id': '#ada' }), ADA)],
  [authorBylineRule, 'an @id the page does not declare', '<h1>Post</h1>', 'warn', /this check finds no author named on it/, { url: POST }, ld(post({ '@id': '#ada' }))],
  [authorBylineRule, 'FIXED the line under the title', '<h1>Post</h1><div class="newsdate">Posted on <strong>2026-11-19</strong> by Example Group</div>', 'pass', /byline found/, { url: POST }],
  [authorBylineRule, 'the same words of a reply', `<h1>Post</h1><p>One</p><p>Two</p><p>Three</p><div>Posted by Ada</div>`, 'warn', /this check finds no author named on it/, { url: POST }, UNSIGNED],
  [authorBylineRule, 'FIXED customers who wrote reviews', `<h1>Soap</h1>${LONG}${REVIEWS}`, 'not-measured', /Nothing says for certain that this page is an article/, { url: 'https://example.com/collections/utility-bar-soap' }],
  [authorBylineRule, 'FIXED an article with reviews and no author', `<h1>Soap</h1>${REVIEWS}`, 'warn', /this check finds no author named on it/, { url: POST }, UNSIGNED],

  ...['31 May 2022', '31 Mayıs 2022', '31. Mai 2022', '31 de mayo de 2022', 'تحديث بتاريخ 31 مايو - أيار 2022', '2 févr. 2022', '31.05.2022', 'май 31, 2022'].map((date): Case => [
    contentDatesRule, `FIXED ${date}`, `<h1>Post</h1><span class="post-date">${date}</span>`, 'pass', /date signals found/, { url: POST },
  ]),
  ...['Updated every 2 weeks', 'Version 1.2.3', '31 posts'].map((text): Case => [
    contentDatesRule, `no date in "${text}"`, `<h1>Post</h1><span class="post-date">${text}</span>`, 'warn', /No content date/, { url: POST }, UNSIGNED,
  ]),
  [contentDatesRule, 'the day of an event', '<h1>Post</h1><span class="event-date">31 May 2022</span>', 'warn', /No content date/, { url: POST }, UNSIGNED],

  [disclaimersRule, 'FIXED a report on a trial', VERDICT, 'pass', /No disclaimer is customary/, {}, ld(post(undefined, 'NewsArticle'))],
  [disclaimersRule, 'FIXED the same text as an article', VERDICT, 'not-measured', /nothing says that it gives advice/, {}, ld(post(undefined, 'Article'))],
  [disclaimersRule, 'FIXED news on health', HEALTH, 'not-measured', /nothing says that it gives advice/, {}, ld(post(undefined, 'NewsArticle'))],
  ...['MedicalWebPage', 'MedicalCondition', 'Drug'].map((type): Case => [disclaimersRule, `a page that says it is a ${type}`, HEALTH, 'warn', /informs on Health.*finds no disclaimer/, {}, ld({ '@type': type, name: 'A disease' })]),
  [disclaimersRule, 'a medical page an article mentions', HEALTH, 'not-measured', /nothing says/, {}, ld({ ...post(), mentions: { '@type': 'MedicalCondition', name: 'A disease' } })],
  [disclaimersRule, 'a loan on offer', LOAN, 'warn', /informs on Financial/, {}, ld({ '@type': 'LoanOrCredit', name: 'Home loan' })],
  [disclaimersRule, 'a calculator', `${LOAN}<main><input type="number"><select><option>1</option></select></main>`, 'warn', /informs on Financial/, {}, '<title>Loan calculator</title>'],
  [disclaimersRule, 'a post about a calculator, beside a newsletter', `${LOAN}<form><input type="email"></form>`, 'not-measured', /nothing says/, {}, '<title>Loan calculator</title>'],

  [physicalAddressRule, 'FIXED a footer only its class names', `<main><div class="cart">0</div><div id="section-footer" class="site-footer">© 2026 ${ADDRESS}</div></main>`, 'pass', /^Physical address found/],
  [physicalAddressRule, 'the foot of a card', `<div class="cart">0</div><div class="card-footer">${ADDRESS}</div>`, 'warn', /No physical address/],
  [physicalAddressRule, 'the foot of a post', `<div class="cart">0</div><article><div class="site-footer">${ADDRESS}</div></article>`, 'warn', /No physical address/],
  [physicalAddressRule, 'a wrapper named after its footer', `<div class="cart">0</div><div class="has-footer"><main><p>${ADDRESS}</p></main></div>`, 'warn', /No physical address/],
  [physicalAddressRule, 'a footer without an address', '<div class="cart">0</div><div class="site-footer">© 2026 Example</div>', 'warn', /No physical address/],

  [physicalAddressRule, 'FIXED a menu entry with "shop" in its class', '<ul><li class="shop-meta"><a href="/community/">Community</a></li></ul>', 'pass', /not required|may not/i],
  [physicalAddressRule, 'a menu entry that leads to the shop', '<ul><li class="shop-meta"><a href="/shop/">Shop</a></li></ul>', 'warn', /No physical address/],
  [physicalAddressRule, 'a menu entry of the class "shop"', '<ul><li class="shop"><a href="/all">All</a></li></ul>', 'warn', /No physical address/],
  ...['Corporation', 'Restaurant', 'https://schema.org/Corporation'].map((type): Case => [
    physicalAddressRule, `FIXED the address of a ${type}`, '<div class="cart">0</div>', 'pass', /^Physical address found/, {}, ld({ '@type': type, name: 'Example', address: { '@type': 'PostalAddress', streetAddress: '1003 E 52nd St', addressLocality: 'Austin', postalCode: '78751', addressCountry: 'US' } }),
  ]),
  [physicalAddressRule, 'the address of an event', '<div class="cart">0</div>', 'warn', /No physical address/, {}, ld({ '@type': 'Event', name: 'Fair', address: { '@type': 'PostalAddress', streetAddress: '1003 E 52nd St' } })],

  [affiliateDisclosureRule, 'FIXED logos under a heading that says "Sponsors"', `<h2>Our Sponsors</h2><div>${SPONSOR}</div>`, 'pass', /No affiliate/],
  [affiliateDisclosureRule, 'the same link under another heading', `<h2>Sponsors</h2><p>Thanks</p><h2>Best hosts</h2><p>${SPONSOR}</p>`, 'warn', /1 sponsored link/],
  [affiliateDisclosureRule, 'the same link before the heading', `<p>${SPONSOR}</p><h2>Sponsors</h2>`, 'warn', /1 sponsored link/],
  [affiliateDisclosureRule, 'an affiliate address under the heading', '<h2>Sponsors</h2><a rel="sponsored" href="https://host.net/?aff=7">Host</a>', 'warn', /1 affiliate link/],
  [affiliateDisclosureRule, 'FIXED the source of a picture', '<figure><img src="/a.png" alt=""><figcaption>A chart. (Image source: <a href="https://gallery.net/shot?ref=footer">Gallery</a>)</figcaption></figure>', 'pass', /No affiliate/],
  [affiliateDisclosureRule, 'a shop under a picture', '<figure><img src="/a.png" alt=""><figcaption>Buy it at <a href="https://store.net/lamp?aff=ada">Store</a></figcaption></figure>', 'warn', /1 affiliate link/],
  [affiliateDisclosureRule, 'a source in the text', '<p>Source: <a href="https://store.net/lamp?aff=ada">Store</a></p>', 'warn', /1 affiliate link/],

  [editorialPolicyRule, 'FIXED "Publishing Policy"', '<footer><a href="/publishing-policy/">Publishing Policy</a></footer>', 'pass', /Editorial policy page found/, { url: POST }, ld(post())],
  [editorialPolicyRule, "another site's publishing policy", '<a href="https://store.net/publishing-policy/">Publishing Policy</a>', 'warn', /has a name this check knows for an editorial policy/, { url: POST }, ld({ '@type': 'NewsMediaOrganization', name: 'The Example' }, post())],

  [termsOfServiceRule, 'FIXED the Turkish page of all contracts', `${LOGIN}<footer><a href="/x">Sözleşmeler</a></footer>`, 'pass', /found in footer/],
  [termsOfServiceRule, 'an article about contracts', `${LOGIN}<a href="/x">Sözleşmeler nasıl okunur</a>`, 'warn', /has a name this check knows for a terms of service page/],
];

describe('sites met for the first time', () => {
  for (const [rule, what, body, status, message, extra, head = ''] of CASES) {
    it(`${rule.id}: ${what}`, async () => {
      const result = await rule.run(createTestContext(`<html><head>${head}</head><body>${body}</body></html>`, { url: 'https://example.com/page', ...extra }));
      expect(result.status).toBe(status);
      expect(result.message).toMatch(message);
    });
  }

  it('FIXED asks for a legal disclaimer only if the page gives advice, and asks it only of a page that says so', async () => {
    const result = await disclaimersRule.run(createTestContext(`<html><body>${VERDICT}</body></html>`));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect(result.details?.recommendation).toBeUndefined();
  });
});

describe('eeat-citations says what citation markup the page has', () => {
  const details = async (body: string, node: object = post()) =>
    (await citationsRule.run(createTestContext(`<html><head>${ld(node)}</head><body>${body}</body></html>`, { url: POST }))).details;

  it('FIXED reads the citation property of the JSON-LD', async () => {
    expect(await details('')).toMatchObject({ hasCitationMarkup: false });
    expect(await details('', { ...post(), citation: [{ '@type': 'CreativeWork', url: 'https://other.com/' }] })).toMatchObject({ hasCitationMarkup: true });
  });

  it('FIXED takes "Resources" in the footer for no list of sources', async () => {
    expect(await details('<footer><h3>Resources &amp; Legal</h3></footer>')).toMatchObject({ hasReferencesSection: false });
    expect(await details('<article><h2>Resources</h2></article>')).toMatchObject({ hasReferencesSection: false });
    expect(await details('<article><h2>Sources and notes</h2></article>')).toMatchObject({ hasReferencesSection: true });
  });
});

describe('eeat-nap-consistency reads names and addresses in any script', () => {
  const verdict = async (...firms: Array<[name: string, telephone: string, streetAddress?: string]>) => {
    const { contexts } = await createTestSite(
      firms.map(([name, telephone, streetAddress], i) => ({
        url: `https://example.com/${i}`,
        html: `<html><body>${ld({ '@type': 'Organization', name, telephone, ...(streetAddress && { address: { '@type': 'PostalAddress', streetAddress } }) })}</body></html>`,
      }))
    );
    return (await napConsistencyRule.run([...contexts.values()][0]!)).status;
  };

  it('FIXED keeps two names apart that differ in an accented letter', async () => {
    expect(await verdict(['Öz', '0212 111 11 11'], ['Üz', '0212 222 22 22'])).toBe('not-measured');
  });

  it('FIXED reads one address in capitals and in small letters', async () => {
    expect(await verdict(['Doğu', '0212 111 11 11', 'Çınar Sokağı 5, İstanbul'], ['DOĞU', '0212 111 11 11', 'ÇINAR SOKAĞI 5, İSTANBUL'])).toBe('pass');
  });

  it('FIXED compares a name in another script', async () => {
    expect(await verdict(['Мебель', '0212 111 11 11'], ['Мебель', '0212 222 22 22'])).toBe('warn');
    expect(await verdict(['कि', '0212 111 11 11'], ['कु', '0212 222 22 22'])).toBe('not-measured');
  });

  it('still finds two phones or two addresses of one name', async () => {
    expect(await verdict(['Kuzey', '0212 111 11 11'], ['Kuzey', '0212 222 22 22'])).toBe('warn');
    expect(await verdict(['Kuzey', '0212 111 11 11', 'Elm Street 1'], ['Kuzey', '0212 111 11 11', 'Oak Street 2'])).toBe('warn');
  });
});
