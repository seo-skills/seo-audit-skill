/** A heading or title that holds only zero-width characters is empty to every rule that asks */
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import '../loader.js';
import { getRuleById } from '../registry.js';

const ZERO = '\u200c\u200b\ufeff';
const doc = (title: string, h1: string, more = '') => `<html><head><title>${title}</title><meta name="description" content="About"></head><body><h1>${h1}</h1>${more}</body></html>`;
const EMPTY = doc(ZERO, `<span>${ZERO}</span>`, `<h2>${ZERO}</h2><h2>${ZERO}</h2>`);
const run = async (id: string, html: string) => getRuleById(id)!.run(createTestContext(html, { renderedHtml: html, rendered$: cheerio.load(html) }));

describe('a heading or title of zero-width characters alone', () => {
  it.each([
    ['core-h1-present', 'fail', /exists but is empty/],
    ['core-title-present', 'fail', /exists but is empty/],
    ['core-title-length', 'not-measured', /No title to measure/],
    ['core-title-unique', 'not-measured', /No title to compare/],
    ['content-title-pixel-width', 'pass', /No title tag/],
    ['content-title-same-as-h1', 'pass', /missing/],
    ['content-title-same-as-description', 'pass', /missing/],
    ['content-heading-unique', 'pass', /No headings/],
    ['a11y-empty-heading', 'fail', /2 empty headings/],
    ['js-rendered-h1', 'not-measured', /counted under core-h1-present/],
    ['js-rendered-title', 'not-measured', /counted under core-title-present/],
    ['js-h1-modified', 'pass', /not present in either/],
    ['js-title-modified', 'pass', /not present in either/],
  ])('%s: %s', async (id, status, message) => {
    const result = await run(id, EMPTY);
    expect(result.message).toMatch(message);
    expect(result.status).toBe(status);
  });

  it('is not recorded as the H1 or title of a crawled page', async () => {
    const { site } = await createTestSite([{ url: 'https://example.com/a', html: EMPTY }]);
    const info = site.pages!.get('https://example.com/a')!;
    expect([info.h1, info.title]).toEqual([undefined, undefined]);
  });
});

it('does not call a heading empty while its page says it is loading', async () => {
  const skeleton = '<span aria-busy="true"><span class="skeleton">\u200c</span></span>';
  expect((await run('core-h1-present', doc('Title', skeleton))).status).toBe('not-measured');
  expect((await run('a11y-empty-heading', doc('Title', 'Stats', `<h2>${skeleton}</h2>`))).status).toBe('pass');
  expect((await run('a11y-empty-heading', doc('Title', 'Stats', '<h2></h2>'))).status).toBe('fail');
});

it('keeps a joiner that is part of a word', async () => {
  const text = 'می\u200cخواهم';
  const result = await run('core-h1-present', doc(text, text));
  expect([result.status, result.details?.text]).toEqual(['pass', text]);
  expect((await run('core-title-present', doc(text, text))).details?.title).toBe(text);
});
