import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { hreflangLangMismatchRule } from './hreflang-lang-mismatch.js';

it.each([
  ['nb', 'no', 'pass'],
  ['no', 'nn-NO', 'pass'],
  ['nb-NO', 'nb', 'pass'],
  ['nb', 'nn', 'warn'],
  ['nb', 'da', 'warn'],
])('lang="%s" beside hreflang="%s": %s', async (lang, hreflang, status) => {
  const html = `<html lang="${lang}"><head><link rel="alternate" hreflang="${hreflang}" href="https://example.com/"></head><body></body></html>`;
  expect((await hreflangLangMismatchRule.run(createTestContext(html))).status).toBe(status);
});

describe('a language a parameter chooses', () => {
  const at = (path: string, lang: string, english = 'https://example.org/') =>
    createTestContext(
      `<html lang="${lang}"><head><link rel="alternate" hreflang="tr" href="https://example.com/"><link rel="alternate" hreflang="en" href="${english}"></head><body></body></html>`,
      { url: `https://example.com${path}` }
    );

  it('is not held to the code of the address without it', async () => {
    const result = await hreflangLangMismatchRule.run(at('/?setLang=en', 'en'));
    expect(result.status).toBe('pass');
    expect(result.message).toContain('No hreflang self-reference');
  });

  it('is told of the address itself, and where no tag names the language', async () => {
    expect((await hreflangLangMismatchRule.run(at('/', 'en'))).status).toBe('warn');
    expect((await hreflangLangMismatchRule.run(at('/?view=list', 'de'))).status).toBe('warn');
  });
});
