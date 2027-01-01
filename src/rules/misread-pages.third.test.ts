/** Pages of the third set of sites that several rules misread: the page that is fine beside one that still has the fault */
import { describe, expect, it } from 'vitest';
import { load } from 'cheerio';
import { createAuditContext } from '../crawler/fetcher.js';
import type { AuditContext, RuleResult } from '../types.js';
import { colorContrastRule } from './a11y/color-contrast.js';
import { focusVisibleRule } from './a11y/focus-visible.js';
import { dateAgreementRule } from './content/date-agreement.js';
import { hiddenTextRule } from './content/hidden-text.js';
import { noindexInSitemapRule } from './crawl/noindex-in-sitemap.js';
import { sitemapDateDriftRule } from './crawl/sitemap-date-drift.js';
import { affiliateDisclosureRule } from './eeat/affiliate-disclosure.js';
import { contactPageRule } from './eeat/contact-page.js';
import { privacyPolicyRule } from './eeat/privacy-policy.js';
import { pictureElementRule } from './images/picture-element.js';
import { interstitialsRule } from './mobile/interstitials.js';
import { lazyAboveFoldRule } from './perf/lazy-above-fold.js';
import { videoForAnimationsRule } from './perf/video-for-animations.js';
import { shareButtonsRule } from './social/share-buttons.js';
import { isSignInUrl } from './visitor-url.js';

type Rule = { run: (context: AuditContext) => RuleResult | Promise<RuleResult> };
const judge = async (rule: Rule, html: string, more: Partial<AuditContext> = {}, url = 'https://example.org/page') =>
  rule.run({ ...createAuditContext(url, { html, $: load(html), headers: {}, statusCode: 200, responseTime: 1 }), ...more });
const status = async (...args: Parameters<typeof judge>) => (await judge(...args)).status;
const words = (count: number) => Array.from({ length: count }, (_, i) => `word${i}`).join(' ');

describe('a link to the contact page', () => {
  it.each(['Kapcsolat', 'Contáctanos', 'Kontak'])('is known as %s', async (text) => {
    expect(await status(contactPageRule, `<footer><a href="/x">${text}</a></footer>`)).toBe('pass');
  });
  it('is still missed where there is none', async () => {
    expect(await status(contactPageRule, '<footer><a href="/x">Kontakter</a></footer>')).toBe('warn');
  });
});

describe('a footer link to the legal policies', () => {
  it('may lead to the privacy policy', async () => {
    const missing = 'has a name this check knows for a privacy policy';
    expect((await judge(privacyPolicyRule, '<footer><a href="/legal">Legal policies</a></footer>')).message).not.toContain(missing);
    expect((await judge(privacyPolicyRule, '<footer><a href="/jobs">Jobs</a></footer>')).message).toContain(missing);
  });
});

describe('a closed panel around the menu', () => {
  const links = Array.from({ length: 20 }, (_, i) => `<a href="/p${i}">Product number ${i}</a>`).join('');
  it('is no hidden text, and hidden prose is', async () => {
    expect(await status(hiddenTextRule, `<div style="visibility:hidden"><button aria-label="Close navigation"></button><nav>${links}</nav></div>`)).toBe('pass');
    expect(await status(hiddenTextRule, `<div style="visibility:hidden"><button>x</button><nav><a href="/a">A</a></nav><p>${words(60)}</p></div>`)).toBe('warn');
    expect(await status(hiddenTextRule, `<div style="visibility:hidden">${links}</div>`)).toBe('warn');
  });
});

describe('dates of the entries of a list', () => {
  const schema = (value: unknown) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
  it('are not the date of the page', async () => {
    const page = (href: string) => `${schema({ '@type': 'WebPage', datePublished: '2018-05-01' })}<article><h2><a href="${href}">Chapter one</a></h2><time datetime="2019-07-15">July 15, 2019</time></article>`;
    expect(await status(dateAgreementRule, page('/chapter-one'))).toBe('pass');
    expect(await status(dateAgreementRule, page('/page'))).toBe('warn');
  });
  it('are not compared with the sitemap', async () => {
    const sitemapEntries = [{ loc: 'https://example.org/page', lastmod: '2026-08-10' }] as AuditContext['sitemapEntries'];
    const event = { '@type': 'Event', dateModified: '2026-11-18' };
    const list = { '@type': 'CollectionPage', mainEntity: { '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: event }] } };
    expect(await status(sitemapDateDriftRule, schema(list), { sitemapEntries })).toBe('pass');
    expect(await status(sitemapDateDriftRule, schema({ ...list, dateModified: '2026-11-18' }), { sitemapEntries })).toBe('warn');
  });
});

describe('a link of the site to its own address in another country', () => {
  it('is no affiliate link', async () => {
    expect(await status(affiliateDisclosureRule, '<a href="https://www.example.org.uk/give?ref=cta-join">Join</a>')).not.toBe('warn');
    expect((await judge(affiliateDisclosureRule, '<a href="https://shop.test/give?aff=cta-join">Join</a>')).message).toContain('without disclosure');
  });
});

describe('the focus', () => {
  it('is shown by a script, or by the box around the one control', async () => {
    const field = (more: string) => `<input style="outline:none" ${more}>`;
    expect(await status(focusVisibleRule, field(`onfocus="this.style.borderColor='#e4007d'"`))).toBe('pass');
    expect(await status(focusVisibleRule, field(`onfocus="this.style.border='none'"`))).toBe('warn');
    const card = (ring: string, inside: string) => `<style>.card:focus-within{${ring}} .card a:focus{outline:none}</style><div class="card">${inside}</div>`;
    expect(await status(focusVisibleRule, card('box-shadow:0 0 0 3px blue', '<a href="/a">A</a>'))).toBe('pass');
    expect(await status(focusVisibleRule, card('color:red', '<a href="/a">A</a>'))).toBe('warn');
    expect(await status(focusVisibleRule, card('box-shadow:0 0 0 3px blue', '<a href="/a">A</a><a href="/b">B</a>'))).toBe('warn');
  });
});

describe('a box with a background image', () => {
  it('falls back on the colour its class names', async () => {
    const box = (name: string) => `<div class="${name}" style="background-image:url(/a.png)">Some text here</div>`;
    expect(await status(colorContrastRule, box('bg-center bg-violet-800'))).toBe('not-measured');
    expect(await status(colorContrastRule, box('bg-center'))).toBe('warn');
  });
});

describe('an image', () => {
  it('that is preloaded is not late for being lazy', async () => {
    const page = (head: string) => `<head>${head}</head><body><h1>Offer</h1><img src="/hero.png" width="900" height="500" loading="lazy"></body>`;
    expect(await status(lazyAboveFoldRule, page(''))).toBe('warn');
    expect(await status(lazyAboveFoldRule, page('<link rel="preload" as="image" href="https://example.org/hero.png">'))).toBe('not-measured');
  });
  it('that stands in for another while it loads is no animation to replace', async () => {
    expect(await status(videoForAnimationsRule, '<img src="/loading.gif" data-original="/chair.jpg">')).toBe('pass');
    expect(await status(videoForAnimationsRule, '<img src="/dance.gif">')).toBe('warn');
    expect(await status(videoForAnimationsRule, '<img src="/loading.gif" data-original="/chair.jpg"><img src="/loading.gif">')).toBe('warn');
  });
  it('is not what a picture used as a box lacks', async () => {
    const suggestion = async (html: string) => String((await judge(pictureElementRule, html)).details?.suggestion);
    expect(await suggestion('<picture><div>Text</div></picture>')).toContain('<div> or <figure>');
    expect(await suggestion('<picture><source srcset="/a.webp"></picture>')).toContain('fallback');
  });
});

describe('an open window', () => {
  it('that asks for consent is accepted', async () => {
    const page = (mark: string) => `<div ${mark}><dialog open><h2>Hello</h2><button>OK</button></dialog></div>`;
    expect(await status(interstitialsRule, page('data-consent-banner="open"'))).toBe('pass');
    expect(await status(interstitialsRule, page('data-newsletter="open"'))).toBe('warn');
  });
});

describe('an address that forwards to itself with a slash', () => {
  const listed = (loc: string, head: string) => {
    const bytes = Buffer.from(`<urlset><url><loc>${loc}</loc></url></urlset>`);
    const get = async (url: string) => ({ url, finalUrl: url, status: 200, headers: {}, contentType: null, contentLength: null, bytes });
    const robotsTxt = { url: 'https://example.org/robots.txt', origin: 'https://example.org', status: 200, outcome: 'ok', content: '' } as AuditContext['robotsTxt'];
    return status(noindexInSitemapRule, `<head><meta name="robots" content="noindex">${head}</head>`, { robotsTxt, urls: { get } as unknown as AuditContext['urls'] }, 'https://example.org/install');
  };
  const forward = '<meta http-equiv="refresh" content="0; url=https://example.org/install/">';
  it('is not the address the sitemap lists', async () => {
    expect(await listed('https://example.org/install/', forward)).toBe('pass');
    expect(await listed('https://example.org/install', forward)).toBe('fail');
    expect(await listed('https://example.org/install/', '')).toBe('fail');
  });
});

describe('a page of the documentation', () => {
  it('needs no share buttons, and an article does', async () => {
    const html = `<head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Hello"}</script></head><body><article><h1>Hello</h1><p>${words(400)}</p></article></body>`;
    expect(await status(shareButtonsRule, html, {}, 'https://example.org/docs/hello')).toBe('not-measured');
    expect(await status(shareButtonsRule, html, {}, 'https://example.org/blog/hello')).toBe('warn');
  });
});

describe('a sign-in address', () => {
  it('is known in Turkish', () => {
    expect(isSignInUrl('https://example.org/kullanici-girisi')).toBe(true);
    expect(isSignInUrl('https://example.org/kullanici-rehberi')).toBe(false);
  });
});
