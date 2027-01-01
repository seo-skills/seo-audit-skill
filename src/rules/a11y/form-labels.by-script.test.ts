import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { formLabelsRule } from './form-labels.js';

const run = async (html: string, rendered?: string) =>
  formLabelsRule.run(createTestContext(html, rendered === undefined ? {} : { rendered$: cheerio.load(rendered) }));

describe('a11y-form-labels, a field a script names', () => {
  it.each(['shop-lang-aria-label="Stores_Search"', ':aria-label="t.search"', 'v-bind:aria-label="t.search"', 'data-i18n="[aria-label]stores.search"'])(
    'is not measured from the source: %s',
    async (attribute) => {
      expect(await run(`<input ${attribute}>`)).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    }
  );

  it.each([
    ['the attribute is empty', '<input shop-lang-aria-label="">'],
    ['only the placeholder is translated', '<input placeholder="Search" data-i18n="[placeholder]stores.search">'],
    ['another field has no label', '<input :aria-label="t.search"><input name="email">'],
  ])('is still reported where %s', async (_, html) => {
    expect((await run(html)).status).toBe('fail');
  });

  it('is judged by the rendered page when there is one', async () => {
    const source = '<input id="q" :aria-label="t.search">';
    expect((await run(source, '<input id="q" aria-label="Search">')).status).toBe('pass');
    expect((await run(source, '<input id="q">')).status).toBe('fail');
  });
});
