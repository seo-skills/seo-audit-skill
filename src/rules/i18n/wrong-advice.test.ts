/** What these rules tell the owner to write must be right for the page it is said about */
import { describe, expect, it } from 'vitest';
import type { AuditContext, SiteContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { hreflangLangMismatchRule } from './hreflang-lang-mismatch.js';
import { hreflangRegionRule } from './hreflang-region.js';
import { hreflangToNonCanonicalRule } from './hreflang-to-non-canonical.js';
import { hreflangToRedirectRule } from './hreflang-to-redirect.js';
import { langAttributeRule } from './lang-attribute.js';

const alternates = (set: Record<string, string>) => Object.entries(set).map(([code, href]) => `<link rel="alternate" hreflang="${code}" href="${href}">`).join('');
const page = (head: string, lang = '', overrides: Partial<AuditContext> = {}) => createTestContext(`<html${lang && ` lang="${lang}"`}><head>${head}</head><body></body></html>`, overrides);

describe('i18n-hreflang-lang-mismatch', () => {
  const at = 'https://example.com/about';
  it.each([
    ['another version under a parameter', 'en', { en: at, es: `${at}?language=es` }, at, 'pass'],
    ['the parameter that is this page', 'en', { en: at, es: `${at}?language=es` }, `${at}?language=es`, 'warn'],
    ['an underscore', 'pt_BR', { 'pt-BR': at }, at, 'pass'],
    ['a tracking parameter', 'en', { de: at }, `${at}?utm_source=x`, 'warn'],
    ['a parameter the set leaves out', 'en', { de: at }, `${at}?sort=price`, 'warn'],
    ['another language at one address', 'en', { de: at }, at, 'warn'],
  ])('%s', async (_name, lang, set, url, status) => {
    expect((await hreflangLangMismatchRule.run(page(alternates(set as Record<string, string>), lang, { url }))).status).toBe(status);
  });
});

describe('i18n-lang-attribute', () => {
  const advice = async (head: string, url = 'https://example.com/a') => (await langAttributeRule.run(page(head, '', { url }))).details?.recommendation;
  it('names the language the page states', async () => {
    expect(await advice('<meta property="og:locale" content="tr_TR">')).toContain('<html lang="tr">');
    expect(await advice(alternates({ de: 'https://example.com/a', en: 'https://example.com/en/a' }))).toContain('<html lang="de">');
    expect(await advice('', 'https://example.com/de/kontakt')).toContain('<html lang="de">');
  });
  it('gives no single one when nothing states it, or two disagree', async () => {
    expect(await advice('')).toContain('such as lang="en", lang="tr" or lang="de"');
    expect(await advice('<meta property="og:locale" content="en_US">', 'https://example.com/tr/iletisim')).toContain('such as lang="en"');
  });
});

describe('i18n-hreflang-region', () => {
  const fix = async (code: string, href: string) => ((await hreflangRegionRule.run(page(alternates({ [code]: href })))).details?.codes as Array<{ fix: string }>)[0].fix;
  it('turns a code round that has the country first, as the address has', async () => {
    expect(await fix('ba-el', 'https://example.com/ba/el/bedroom')).toBe('the country stands before the language, as in the address; write el-BA');
    expect(await fix('be-en', 'https://example.com/shop')).toContain('if the country was written first, write en-BE');
  });
  it('keeps the known mix-ups', async () => {
    expect(await fix('en-UK', 'https://example.com/uk/')).toContain('write en-GB');
    expect(await fix('de-EL', 'https://example.com/de-el/')).toContain('write de-GR');
    expect(await fix('en-EU', 'https://example.com/eu/')).toContain('write en');
  });
});

it('i18n-hreflang-to-non-canonical reads %ea and %EA as one address', async () => {
  const judge = async (canonical: string) =>
    (await hreflangToNonCanonicalRule.run(page(`<link rel="canonical" href="${canonical}">${alternates({ ko: 'https://example.com/ko/%ea%b3%a0/' })}`, 'ko', { url: 'https://example.com/ko/%ea%b3%a0/' }))).status;
  expect(await judge('https://example.com/ko/%EA%B3%A0/')).toBe('pass');
  expect(await judge('https://example.com/ko/other/')).toBe('warn');
});

describe('i18n-hreflang-to-redirect', () => {
  const [home, tr, en, moved] = ['https://example.com/', 'https://example.com/shop', 'https://example.com/en/shop', 'https://example.com/old'];
  const judge = (set: Record<string, string>, hops: Record<string, string>, robots = '') => {
    const formStatus = new Map(Object.entries(hops).map(([from, location]) => [from, { status: 302, location }]));
    const site = { entryUrl: home, pageCount: 1, normalize: (url: string) => url, pages: new Map(), formStatus } as unknown as SiteContext;
    const robotsTxt = { url: `${home}robots.txt`, origin: 'https://example.com', outcome: 'ok' as const, status: 200, content: robots };
    return hreflangToRedirectRule.run(page(alternates(set), 'en', { url: en, site, robotsTxt }));
  };

  it('does not ask for the final address where one version leads to another', async () => {
    const result = await judge({ tr, en }, { [tr]: en });
    expect(result.message).toBe('1 of the 1 hreflang URL this run has an answer from redirects');
    expect(result.details?.recommendation).toContain('Do not write the final address');
    expect(result.details?.recommendation).not.toContain('Update');
  });
  it('nor where robots.txt disallows it', async () => {
    const result = await judge({ tr }, { [tr]: `${tr}?query=all` }, 'User-agent: *\nDisallow: /*?query=');
    expect(result.details?.recommendation).toContain('is disallowed by robots.txt');
    expect(result.details?.recommendation).not.toContain('Update');
  });
  it('asks for it where the page moved, and for x-default', async () => {
    expect((await judge({ tr: moved, en }, { [moved]: tr })).details?.recommendation).toBe('Update hreflang URLs to point at the final HTTPS destination to avoid redirect chains');
    expect((await judge({ 'x-default': home, en }, { [home]: en })).details?.recommendation).toContain('Update hreflang URLs');
  });
});
