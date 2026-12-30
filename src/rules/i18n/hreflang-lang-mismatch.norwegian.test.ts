import { expect, it } from 'vitest';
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
