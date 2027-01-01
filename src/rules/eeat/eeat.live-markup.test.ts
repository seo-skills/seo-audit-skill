/**
 * Markup met on live sites, shortened, that these rules once read as something
 * it is not; beside each the nearest markup that is.
 */
import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { aboutPageRule } from './about-page.js';
import { authorBylineRule } from './author-byline.js';
import { authorExpertiseRule } from './author-expertise.js';
import { citationsRule } from './citations.js';
import { contactPageRule } from './contact-page.js';
import { disclaimersRule } from './disclaimers.js';
import { editorialPolicyRule } from './editorial-policy.js';
import { physicalAddressRule } from './physical-address.js';
import { privacyPolicyRule } from './privacy-policy.js';
import { termsOfServiceRule } from './terms-of-service.js';

const POST = 'https://example.com/blog/a-post';
const DOCS = 'https://docs.example.com/docs/studio';
const article = (author: object = { '@type': 'Person', name: 'Ada Bell' }) =>
  `<script type="application/ld+json">${JSON.stringify({ '@type': 'BlogPosting', headline: 'A post', author })}</script>`;
const BIO = 'I work in growth marketing and spend my days on clear, useful content that helps shops reach the right audiences and improve.';
const UNSIGNED = '<script type="application/ld+json">{"@type":"BlogPosting","headline":"A post"}</script>';
const PUBLISHER = '<script type="application/ld+json">{"@type":"NewsMediaOrganization","name":"The Example"}</script>';
const SHELL = '<div id="root"></div><script src="/app.js"></script>';
const LOGIN = '<form><input type="email"><input type="password"></form><a href="/">Home</a><a href="/register">Register</a><script src="/app.js"></script>';
const SHARE_BUTTONS = [
  'https://chat.openai.com/?hints=search&q=https%3A%2F%2Fexample.com',
  'https://chatgpt.com/?q=Summarize',
  'https://claude.ai/new?q=Summarize',
  'https://www.perplexity.ai/search/new?q=Summarize',
  'https://grok.com/?q=Summarize',
  'https://x.com/i/grok?text=Summarize',
  'https://www.google.com/search?udm=50&aep=11&q=Summarize',
  'https://google.com/preferences/source?q=example.com',
  'https://www.linkedin.com/sharing/share-offsite/?url=x',
  'https://wa.me/?text=x',
].map((href) => `<a href="${href}">Send</a>`).join('');

const LEGAL_NAMES = ['politique-de-confidentialite', 'informativa-sulla-privacy', 'datenschutzerklaerung', 'kullanim-kosullari'];
const LONG_TEXT = `<h1>A text</h1><h2>A</h2><h2>B</h2><h2>C</h2>${`<p>${'words of a long text that runs on and on '.repeat(10)}</p>`.repeat(12)}`;

type Case = [rule: AuditRule, what: string, body: string, status: string, message: RegExp, extra?: Partial<AuditContext>, head?: string];

const CASES: Case[] = [
  [physicalAddressRule, 'an icon of a store', '<svg class="lucide lucide-store"></svg>', 'pass', /may not be required/],
  [physicalAddressRule, 'a colour named after the store', '<p class="font-medium text-store-text-secondary hover:bg-cart">Docs</p>', 'pass', /may not be required/],
  [physicalAddressRule, 'a button of a shop platform', '<button class="Button_shopify__x1">Log in</button>', 'pass', /may not be required/],
  [physicalAddressRule, 'the cart of a shop', '<div class="CartDrawer">0</div>', 'warn', /No physical address/],
  [physicalAddressRule, 'a section of a shop theme', '<div class="shopify-section">New in</div>', 'warn', /No physical address/],
  [physicalAddressRule, 'an address on a trail', '<address><strong>USA</strong> - 400 Juniper Trail Suite B12 Austin TX 78701</address>', 'pass', /^Physical address found/],
  [physicalAddressRule, 'an audit trail', '<div class="cart">0</div><footer>With a 30 day audit trail, roles and more</footer>', 'warn', /No physical address/],

  [termsOfServiceRule, 'an icon of a cart', '<svg class="lucide lucide-shopping-cart"></svg>', 'not-measured', /does not show two signs/, { url: DOCS }],
  [termsOfServiceRule, 'a chart', '<div class="recharts-cartesian-grid"></div><svg><g class="chart-cart"></g></svg>', 'not-measured', /does not show two signs/, { url: DOCS }],
  [termsOfServiceRule, 'a mini cart beside a price', '<div class="mini-cart"><a href="/cart">0</a></div><span class="product-price">$5</span>', 'warn', /the page shows cart and product price/],

  [authorExpertiseRule, 'a bio in the second author element', `<a class="blog-author-link" href="/x">Ada Bell Jones</a><section class="blog-author-card">${BIO}</section>`, 'pass', /expertise signals/, { url: POST }, article()],
  [authorExpertiseRule, "a list of the author's posts", `<a class="blog-author-link" href="/x">Ada Bell Jones</a><div class="author-posts"><a href="/blog/b">${BIO}</a></div>`, 'warn', /The page names Ada Bell as its author/, { url: POST }, article()],
  [authorExpertiseRule, 'an author with a page on this site', '<meta name="author" content="Ada Bell">', 'pass', /own page/, { url: POST }, article({ '@type': 'Person', name: 'Ada Bell', url: 'https://example.com/authors/ada' })],
  [authorExpertiseRule, 'an author whose address is the homepage', '<meta name="author" content="Ada Bell">', 'warn', /The page names Ada Bell as its author/, { url: POST }, article({ '@type': 'Person', name: 'Ada Bell', url: 'https://example.com/' })],
  [authorExpertiseRule, 'an author with a page elsewhere', '<meta name="author" content="Ada Bell">', 'warn', /The page names Ada Bell as its author/, { url: POST }, article({ '@type': 'Person', name: 'Ada Bell', url: 'https://other.org/ada' })],
  [authorExpertiseRule, 'an author page named on a page that is no article', '<meta name="author" content="Ada Bell"><a rel="author" href="/authors/ada">Ada</a>', 'not-measured', /Nothing says for certain that this page is an article/, { url: 'https://example.com/compare' }],

  [citationsRule, 'buttons that share the post', `<article>${SHARE_BUTTONS}</article>`, 'pass', /No external citations/, { url: POST }, article()],
  [citationsRule, 'buttons beside one link', `<article>${SHARE_BUTTONS}<a href="https://other.com/study">Study</a></article>`, 'warn', /^1 external link found/, { url: POST }, article()],
  [citationsRule, 'a law of the European Union', '<article><a href="https://eur-lex.europa.eu/eli/reg/2016/679">GDPR</a></article>', 'pass', /1 authoritative/, { url: POST }, article()],
  [citationsRule, 'the UN agency for trademarks', '<article><a href="https://www.wipo.int/madrid">Madrid</a></article>', 'pass', /1 authoritative/, { url: POST }, article()],
  [citationsRule, 'a name that ends like the EU', '<article><a href="https://noteuropa.eu/">Blog</a></article>', 'warn', /1 external link/, { url: POST }, article()],

  ...[aboutPageRule, contactPageRule, privacyPolicyRule].flatMap((rule): Case[] => [
    [rule, 'a shell a script fills', SHELL, 'not-measured', /was not rendered/],
    [rule, 'a login page the server wrote', LOGIN, 'warn', /has a name this check knows for/],
  ]),
  [termsOfServiceRule, 'a login shell', '<div id="root" class="login"></div><script src="/app.js"></script>', 'not-measured', /was not rendered/],

  [contactPageRule, "the contact page of an app's maker", '<a href="https://www.maker.net/contact">Contact</a>', 'warn', /has a name this check knows for a contact page/],
  [contactPageRule, 'the contact page on another host of the site', '<a href="https://support.example.com/contact">Contact</a>', 'pass', /Contact page found/],
  [contactPageRule, 'the contact page on a host the crawl covers', '<a href="https://example.net/contact">Contact</a>', 'pass', /Contact page found/, { isInternalHost: (host) => host === 'example.net' }],
  [contactPageRule, 'a contact link in Italian', '<a href="/it/scrivi">Contattaci</a>', 'pass', /Contact page found/],

  [editorialPolicyRule, 'the date of the last update', '<article><p>Letztes Update: </p><span>22.09.2026</span></article>', 'warn', /has a name this check knows for an editorial policy/, { url: POST }, article() + PUBLISHER],
  [editorialPolicyRule, 'a setting named error correction', '<article><p>Error correction: H (30%)</p></article>', 'warn', /has a name this check knows for an editorial policy/, { url: POST }, article() + PUBLISHER],
  [editorialPolicyRule, 'a correction', '<article><p>Correction: the first version gave a wrong date.</p></article>', 'pass', /corrections/, { url: POST }, article()],

  [privacyPolicyRule, 'an article on adding a policy', '<a href="/help/how-to-add-privacy-policy">Privacy Policy</a>', 'warn', /has a name this check knows for a privacy policy/],
  [privacyPolicyRule, 'a heading of that article', '<a href="#privacy-policy">Privacy Policy</a>', 'warn', /has a name this check knows for a privacy policy/, { url: 'https://example.com/help/how-to-add-privacy-policy' }],
  [privacyPolicyRule, 'a card that names a data law', '<a href="/docs/examples/pixel-app">Pixel app: asks for KVKK consent</a>', 'warn', /has a name this check knows for a privacy policy/, { url: DOCS }],
  [privacyPolicyRule, 'the policy of a captcha', '<p><a href="https://policies.captcha.net/privacy">Privacy Policy</a></p>', 'warn', /has a name this check knows for a privacy policy/],
  [privacyPolicyRule, 'a policy hosted elsewhere, in the footer', '<footer><a href="https://policies.host.net/privacy-policy/123">Privacy Policy</a></footer>', 'pass', /link found in footer/],
  [privacyPolicyRule, 'the policy on the main host', '<p><a href="https://www.example.com/privacy">Privacy Policy</a></p>', 'pass', /link found/, { url: 'https://app.example.com/login' }],

  [disclaimersRule, 'an API field named verdict', `<main><h1>Verdict</h1><p>${'The verdict is stored. '.repeat(6)}</p></main>`, 'pass', /Non-YMYL/],
  [disclaimersRule, 'a verdict in court', `<main><h1>Verdict</h1><p>${'The verdict is stored. '.repeat(6)} The jury left.</p></main>`, 'not-measured', /words of Legal/],
  [disclaimersRule, 'a delivery term with insurance in it', `<main><h1>CIP: Carriage and Insurance Paid To</h1><p>${'The seller pays insurance. '.repeat(6)}</p></main>`, 'pass', /Non-YMYL/],
  [disclaimersRule, 'insurance beside loans', `<main><h1>Insurance</h1><p>${'Insurance and loans. '.repeat(6)}</p></main>`, 'not-measured', /words of Financial/],

  ...LEGAL_NAMES.map((name): Case => [authorBylineRule, `a legal text at /${name}`, LONG_TEXT, 'not-measured', /Nothing says for certain that this page is an article/, { url: `https://example.com/xx/${name}` }]),
  [authorBylineRule, 'an article about privacy', LONG_TEXT, 'warn', /finds no author/, { url: 'https://example.com/xx/politique-de-confidentialite-pour-les-boutiques' }, UNSIGNED],
];

describe('markup of live sites', () => {
  for (const [rule, what, body, status, message, extra, head = ''] of CASES) {
    it(`${rule.id}: ${what}`, async () => {
      const result = await rule.run(createTestContext(`<html><head>${head}</head><body>${body}</body></html>`, { url: 'https://example.com/page', ...extra }));
      expect(result.status).toBe(status);
      expect(result.message).toMatch(message);
      if (/shell/.test(what)) expect(result.reason).toBe('needs-render');
    });
  }

  it('reads the links of a shell that was rendered', async () => {
    const context = createTestContext(SHELL);
    expect(aboutPageRule.run({ ...context, rendered$: context.$ })).toMatchObject({ status: 'warn' });
  });
});
