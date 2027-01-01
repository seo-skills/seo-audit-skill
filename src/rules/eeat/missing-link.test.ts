/** What the rules that look for a link by its name say when none has one they know */
import { describe, expect, it } from 'vitest';
import type { AuditRule, InboundEdge } from '../../types.js';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { aboutPageRule } from './about-page.js';
import { contactPageRule } from './contact-page.js';
import { privacyPolicyRule } from './privacy-policy.js';
import { termsOfServiceRule } from './terms-of-service.js';

const HOME = 'https://example.com/';
const judge = (rule: AuditRule, body: string, url = `${HOME}a`) => rule.run(createTestContext(`<html><body><main><p>Text</p></main>${body}</body></html>`, { url }));
const SHOP = '<a href="/cart">Cart</a><span class="product-price">$5</span>';

/** The verdict on the first of some pages that were crawled together */
async function inCrawl(rule: AuditRule, pages: Record<string, string>) {
  const { site, contexts } = await createTestSite(
    Object.entries(pages).map(([path, body]) => ({ url: `https://example.com${path}`, html: `<html><body><main><p>Text</p></main>${body}</body></html>`, ...(path === '/gone' && { statusCode: 404 }) }))
  );
  const edges = new Map<string, InboundEdge[]>();
  for (const { url, $ } of contexts.values()) {
    for (const el of $('a[href]').toArray()) {
      const to = new URL($(el).attr('href')!, url).href;
      if (to !== url) edges.set(to, [...(edges.get(to) ?? []), { from: url, nofollow: false, anchor: $(el).text() }]);
    }
  }
  site.inboundEdgesByUrl = edges;
  return rule.run([...contexts.values()][0]!);
}

describe('no link with a known name', () => {
  it.each([
    [aboutPageRule, '<footer><a href="/kurumsal/biz">Kurumsal yapımız</a></footer>', 'No link on this page has a name this check knows for an about page; the closest is "Kurumsal yapımız" (/kurumsal/biz)'],
    [privacyPolicyRule, '<footer><a href="/trust/x">Your privacy</a></footer>', 'No link on this page has a name this check knows for a privacy policy; the closest is "Your privacy" (/trust/x)'],
    [contactPageRule, '<footer><a href="/plans">Support plans</a></footer>', 'No link on this page has a name this check knows for a contact page; the closest is "Support plans" (/plans). No other way to reach you was found here'],
  ])('$id names the closest one', async (rule, body, message) => {
    const result = await judge(rule, body);
    expect(result).toMatchObject({ status: 'warn', message, details: { nearest: { href: expect.any(String), text: expect.any(String) } } });
    // What the site wrote is shown, and goes into no advice
    expect(result.details?.recommendation).not.toContain((result.details?.nearest as { text: string }).text);
  });

  it('takes the one in the footer before one in the text, and none of another site', async () => {
    const links = '<p><a href="https://other.test/x">Our values</a><a href="/principles">Our values</a></p>';
    expect((await judge(aboutPageRule, links)).details?.nearest).toEqual({ href: '/principles', text: 'Our values' });
    expect((await judge(aboutPageRule, `${links}<footer><a href="/k/2">Kurumsal kimlik</a></footer>`)).details?.nearest).toEqual({ href: '/k/2', text: 'Kurumsal kimlik' });
  });

  it('reads the last part of an address too, and shows no more than 200 characters of it', async () => {
    const href = `/company-profile?from=${'x'.repeat(300)}`;
    expect((await judge(aboutPageRule, `<a href="${href}">Discover more</a>`)).details?.nearest).toEqual({ href: href.slice(0, 200), text: 'Discover more' });
  });

  it.each([
    [aboutPageRule, 'an institution’s page', '<a href="/institute">Read more about what we do</a>'],
    [aboutPageRule, 'software for a company', '<a href="/x">Kurumsal Kaynak Planlama</a>'],
    [aboutPageRule, 'a post', '<a href="/2025/03/principles">Our values</a>'],
    [aboutPageRule, 'a product', '<a href="/products/principles">Our values</a>'],
    [privacyPolicyRule, 'a post about it', '<a href="/blog/17">A right to privacy</a>'],
    [privacyPolicyRule, 'the choice of cookies', '<footer><a href="/cookies">Cookie choices</a></footer>'],
    [contactPageRule, 'a faculty', '<a href="/f/3">İletişim Fakültesi</a>'],
    [contactPageRule, 'contact lenses', '<a href="/lenses">Contact lenses</a>'],
    [contactPageRule, 'donations', '<a href="/fund">Support our newsroom</a>'],
    [termsOfServiceRule, 'a flask', `${SHOP}<a href="/black-termos-mug">Termos Bardak</a>`],
    [termsOfServiceRule, 'delivery', `${SHOP}<footer><a href="/delivery">Teslimat Koşulları</a></footer>`],
  ])('$id does not call %s close', async (rule, _what, body) => {
    const result = await judge(rule, body);
    expect(result.status).toBe('warn');
    expect(result.message).toMatch(/^No link on this page has a name this check knows for an? [a-z ]+(?:[.;] (?:No other way|the page shows).*)?$/);
    expect(result.details).not.toHaveProperty('nearest');
  });

  it('says no more than that where nothing comes close', async () => {
    expect(await judge(aboutPageRule, '<a href="/shoes">Shoes</a>')).toMatchObject({ status: 'warn', message: 'No link on this page has a name this check knows for an about page' });
  });
});

describe('a crawl that found the link on other pages', () => {
  const FOOTER = '<footer><a href="/about-us">About us</a><a href="/privacy">Privacy policy</a><a href="/contact">Contact</a><a href="/terms">Terms</a></footer>';

  it.each([
    [aboutPageRule, 'about page', '/about-us'],
    [privacyPolicyRule, 'privacy policy', '/privacy'],
    [contactPageRule, 'contact page', '/contact'],
    [termsOfServiceRule, 'terms of service page', '/terms'],
  ])('$id names its address', async (rule, what, path) => {
    const result = await inCrawl(rule, { '/landing': SHOP, '/b': FOOTER, '/c': FOOTER, [path]: FOOTER });
    expect(result).toMatchObject({ status: 'warn', details: { linkedElsewhere: `https://example.com${path}` } });
    expect(result.message).toContain(`This page does not link the site's ${what}, which other pages link: https://example.com${path}`);
  });

  it('asks the page itself for no link to itself, whatever its address', async () => {
    const link = '<footer><a href="/p/17">About us</a><a href="/p/17">Contact</a></footer>';
    for (const rule of [aboutPageRule, contactPageRule]) {
      const result = await inCrawl(rule, { '/p/17': '', '/b': link, '/c': link });
      expect(result).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
      expect(result.message).toMatch(/^This is the page other pages of the site link as its /);
    }
  });

  it('knows that page by an address that only adds where the visitor came from', async () => {
    const link = '<a href="/p/17">About us</a>';
    const result = await inCrawl(aboutPageRule, { '/landing': '<a href="/p/17?ref=footer">The full tale</a>', '/b': link, '/c': link });
    expect(result.message).toContain('by another name: "The full tale"');
    const other = await inCrawl(aboutPageRule, { '/landing': '<a href="/p/18?ref=footer">The full tale</a>', '/b': link, '/c': link });
    expect(other.message).toMatch(/^This page does not link the site's about page/);
  });

  it('does not say a page lacks a link it has under another name', async () => {
    const link = '<a href="/p/17">About us</a>';
    expect(await inCrawl(aboutPageRule, { '/landing': '<a href="/p/17">The full tale</a>', '/b': link, '/c': link })).toMatchObject({
      status: 'not-measured',
      reason: 'not-applicable',
      message: 'This page links https://example.com/p/17, which other pages link as the site\'s about page, by another name: "The full tale"',
    });
  });

  it('takes the page most others link, and shows the closest link beside it', async () => {
    const few = '<a href="/a-team">About us</a>';
    const many = '<a href="/z-team">About us</a>';
    const pages = { '/landing': '<a href="/principles">Our values</a>', '/b': few + many, '/c': few + many, '/d': many };
    const result = await inCrawl(aboutPageRule, pages);
    expect(result.details).toMatchObject({ linkedElsewhere: 'https://example.com/z-team', nearest: { href: '/principles', text: 'Our values' } });
    expect(result.message).toContain('which other pages link: https://example.com/z-team; the closest is "Our values" (/principles)');
  });

  it.each([
    [aboutPageRule, 'one page alone links it', { '/b': '<a href="/about-us">About us</a>' }],
    [aboutPageRule, 'an institution, by a sentence', { '/b': '<a href="/institute/about">Read more about what we do</a>', '/c': '<a href="/institute/about">Read more about what we do</a>', '/institute/x': '' }],
    [aboutPageRule, 'the front page is called so', { '/b': '<a href="/en">About us</a>', '/c': '<a href="/en">About us</a>' }],
    [aboutPageRule, 'the front page is called so by its file', { '/b': '<a href="/index.html">About us</a>', '/c': '<a href="/index.html">About us</a>' }],
    [contactPageRule, 'only its own section links it', { '/jobs/a': '<a href="/jobs/contact-us">Contact us</a>', '/jobs/b': '<a href="/jobs/contact-us">Contact us</a>' }],
    [privacyPolicyRule, 'it is the notice for applicants', { '/b': '<a href="/applicants">Applicant privacy notice</a>', '/c': '<a href="/applicants">Applicant privacy notice</a>' }],
    [privacyPolicyRule, 'a post with the word in its title', { '/b': '<a href="/blog/a-right-to-privacy">A right to privacy</a>', '/c': '<a href="/blog/a-right-to-privacy">A right to privacy</a>' }],
    [termsOfServiceRule, 'a flask', { '/b': '<a href="/black-termos-mug">Termos Bardak</a>', '/c': '<a href="/black-termos-mug">Termos Bardak</a>' }],
  ])('$id names no address when %s', async (rule, _what, pages) => {
    const result = await inCrawl(rule, { '/landing': SHOP, ...pages });
    expect(result.status).toBe('warn');
    expect(result.details).not.toHaveProperty('linkedElsewhere');
  });

  it('leads to no page that is gone, and keeps its words for a single page', async () => {
    expect((await inCrawl(aboutPageRule, { '/landing': '', '/b': '<a href="/gone">About us</a>', '/c': '<a href="/gone">About us</a>', '/gone': '' })).message).toMatch(/^No link on this page/);
    expect((await judge(aboutPageRule, '')).message).toMatch(/^No link on this page/);
  });
});

describe('names sites give these pages', () => {
  it.each([
    [aboutPageRule, '<a href="/x">Vizyon ve Misyon</a>'],
    [aboutPageRule, '<a href="/x">Misyonumuz - Vizyonumuz</a>'],
    [aboutPageRule, '<a href="/x">Tarihçe</a>'],
    [aboutPageRule, '<a href="/x">Our mission &amp; vision</a>'],
    [privacyPolicyRule, '<a href="/x">Protectionof Personal Data</a>'],
    [privacyPolicyRule, '<a href="/en/protectionof-personal-data">KVKK</a>'],
    [privacyPolicyRule, '<footer><a href="/x">We Care About Your Personal Data</a></footer>'],
    [contactPageRule, '<a href="https://help.example.com/">Help center</a>'],
    [contactPageRule, '<a href="https://destek.example.com/">Destek Merkezi</a>'],
    [termsOfServiceRule, `${SHOP}<footer><a href="/x#y">Sözleşmeler</a></footer>`],
    [termsOfServiceRule, `${SHOP}<footer><a href="/x">Sözleşme ve Koşullar</a></footer>`],
    [termsOfServiceRule, `${SHOP}<footer><a href="/x">Condiciones del servicio</a></footer>`],
    [termsOfServiceRule, `${SHOP}<footer><a href="/x">Conditions générales</a></footer>`],
    [termsOfServiceRule, `${SHOP}<footer><a href="/x">AGB</a></footer>`],
    [termsOfServiceRule, `${SHOP}<footer><a href="/x">Condizioni generali</a></footer>`],
    [termsOfServiceRule, `${SHOP}<footer><a href="/x">Condições gerais</a></footer>`],
  ])('$id knows %s', async (rule, body) => {
    expect((await judge(rule, body)).status).toBe('pass');
  });

  it.each([
    [aboutPageRule, '<a href="/x">Tarihçemizden on öykü</a>'],
    [aboutPageRule, '<a href="/x">Vizyon filmleri</a>'],
    [privacyPolicyRule, '<a href="/blog/x">Ten ways firms lose your personal data</a>'],
    [contactPageRule, '<a href="https://help.other.test/">Help center</a>'],
    [contactPageRule, '<a href="https://help.example.com/">Get answers</a>'],
    [contactPageRule, '<a href="https://shop.example.com/">Shop</a>'],
  ])('$id does not take %s for one', async (rule, body) => {
    expect((await judge(rule, body)).status).toBe('warn');
  });
});
