/** A page that does not list itself: what other pages call it is held against its lang */
import { expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { hreflangIncomingInvalidRule } from './hreflang-incoming-invalid.js';
import { hreflangLangMismatchRule } from './hreflang-lang-mismatch.js';

const HOST = 'https://example.com';
const page = (path: string, lang: string, to: Record<string, string> = {}, more = {}) => ({
  url: HOST + path,
  html: `<html lang="${lang}"><head>${Object.entries(to).map(([code, href]) => `<link rel="alternate" hreflang="${code}" href="${HOST}${href}">`).join('')}</head><body></body></html>`,
  ...more,
});
/** The answer for /p, the first page */
const run = async (...pages: ReturnType<typeof page>[]) => hreflangLangMismatchRule.run((await createTestSite(pages)).contexts.get(`${HOST}/p`)!);
const us = page('/us', 'en', { 'en-us': '/us', eu: '/p', 'x-default': '/p' });

it('warns when no code it is given is its language', async () => {
  for (const own of [{}, { 'en-us': '/us' }] as Record<string, string>[]) {
    const result = await run(page('/p', 'en', own), us);
    expect(result).toMatchObject({ status: 'warn', details: { hreflangLang: 'eu', source: `${HOST}/us` } });
    expect(result.message).toContain('Basque');
    expect(result.message).toContain(`${HOST}/us`);
    expect(result.details!.recommendation).toContain('never a region');
  }
});

it.each([
  ['the page is in that language', [page('/p', 'eu'), us]],
  ['another page gives the right code', [page('/p', 'en'), us, page('/ca', 'en', { 'en-ca': '/ca', en: '/p' })]],
  ['nb is what no stands for', [page('/p', 'nb'), page('/us', 'en', { no: '/p' })]],
  ['only x-default names it', [page('/p', 'en'), page('/us', 'de', { 'x-default': '/p' })]],
  ['the page that names it is an error', [page('/p', 'en'), { ...us, statusCode: 404 }]],
  ['the page itself is an error', [page('/p', 'en', {}, { statusCode: 404 }), us]],
  ['its own entry is right, whatever others say', [page('/p', 'en', { en: '/p' }), us]],
])('passes when %s', async (_what, pages) => {
  expect((await run(...pages)).status).toBe('pass');
});

it.each([
  ['cn', 'zh-CN'],
  ['jp', 'ja'],
  ['cz', 'cs'],
  ['us', 'en'],
])('leaves %s, which names no language, to the rule about invalid codes', async (code, lang) => {
  const { contexts } = await createTestSite([page('/p', lang), page('/us', 'de', { [code]: '/p' })]);
  const context = contexts.get(`${HOST}/p`)!;
  expect((await hreflangLangMismatchRule.run(context)).status).toBe('pass');
  expect((await hreflangIncomingInvalidRule.run(context)).status).toBe('fail');
});

it('tells of a wrong code beside one that names no language', async () => {
  const result = await run(page('/p', 'en'), page('/us', 'de', { us: '/p', eu: '/p' }));
  expect(result).toMatchObject({ status: 'warn', details: { hreflangLang: 'eu' } });
});

it.each([
  ['eng', 'en'],
  ['english', 'en-gb'],
  ['deutsch', 'de'],
  ['ger', 'de'],
  ['yue', 'zh-HK'],
  // Swiss German has no two-letter code, so no hreflang can name it
  ['gsw', 'de-CH'],
])('takes lang="%s" beside hreflang="%s" for no mismatch', async (lang, code) => {
  expect((await run(page('/p', lang), page('/us', 'fr', { [code]: '/p' }))).status).toBe('pass');
});

it.each(['deu', 'german', 'cn'])('asks to correct the lang "%s", and not the hreflang', async (lang) => {
  const result = await run(page('/p', lang), page('/us', 'fr', { en: '/p' }));
  expect(result.status).toBe('warn');
  expect(result.details!.recommendation).toContain('Correct the html lang');
  expect(result.details!.recommendation).not.toContain('change hreflang');
});

it('says what it always did of a page on its own', async () => {
  const { url, html } = page('/p', 'en', { 'en-us': '/us' });
  expect(await hreflangLangMismatchRule.run(createTestContext(html, { url }))).toMatchObject({ status: 'pass', details: { hasSelfReference: false } });
});
