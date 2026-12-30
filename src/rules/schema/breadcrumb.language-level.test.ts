import { expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { structuredDataBreadcrumbRule } from './breadcrumb.js';

const judge = async (path: string, lang: string) =>
  (await structuredDataBreadcrumbRule.run(createTestContext(`<html lang="${lang}"><body><h1>Plans</h1></body></html>`, { url: `https://example.com${path}` }))).status;

it.each([['/plan', 'en'], ['/es/plan', 'es'], ['/pt-br/plan', 'pt-BR'], ['/gb/en/plan', 'en-GB']])('asks no breadcrumb of %s, right under the front page of its language', async (path, lang) => {
  expect(await judge(path, lang)).toBe('pass');
});

it.each([
  ['/es/plan/pro', 'es', 'a level further down'],
  ['/ai/tools', 'en', 'a section, though .ai is a country'],
  ['/it/support', 'en', 'the IT department'],
  ['/js/arrays', 'en', 'no language at all'],
])('still asks one of %s (%s): %s', async (path, lang) => {
  expect(await judge(path, lang)).toBe('warn');
});
