/** Parts of an address that are a name, a date or a value, and are no mistake */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { internalSearchRule } from './internal-search.js';
import { lengthRule } from './length.js';
import { parametersRule } from './parameters.js';
import { slugKeywordsRule } from './slug-keywords.js';
import { stopWordsRule } from './stop-words.js';
import { uppercaseRule } from './uppercase.js';

const SITE = 'https://example.com';
const at = (path: string, { title = '', head = '', to }: { title?: string; head?: string; to?: string } = {}) =>
  createTestContext(`<html><head><title>${title}</title>${head}</head><body></body></html>`, { url: SITE + path, ...(to && { finalUrl: SITE + to }) });
const linking = (href: string) => ({ ...at('/a'), links: [{ href, text: 'x', isInternal: true }] as never });

describe('url-slug-keywords', () => {
  it.each([
    ['/es2019', 'What is new in ES2019'],
    ['/iso27001', 'ISO 27001 certified'],
    ['/en/t10x', 'The T10X in detail'],
    ['/x', 'Schedule your X posts'],
    ['/3d', 'Console 3D'],
    ['/a.b.c-information', ''],
    ['/04/12/', 'December 2004 entries'],
    ['/2004/12/', 'December 2004 entries'],
  ])('takes %s for a name under "%s"', async (path, title) => {
    expect((await slugKeywordsRule.run(at(path, { title }))).status).toBe('pass');
  });

  it.each([
    ['/es2019', 'What is new'],
    ['/product-12345', 'Product 12345'],
    ['/item123', 'Item 123'],
    ['/12345', 'Order 12345'],
    ['/550e8400-e29b-41d4-a716-446655440000', '550e8400-e29b-41d4-a716-446655440000'],
    ['/m', 'Shop'],
    ['/en/a', 'A shop'],
    ['/04/12/', 'Entries'],
    ['/04/12/881/', 'December 2004'],
  ])('still reports %s under "%s"', async (path, title) => {
    expect((await slugKeywordsRule.run(at(path, { title }))).status).not.toBe('pass');
  });
});

describe('url-internal-search', () => {
  it('takes one letter for an entry of an index', async () => {
    for (const path of ['/authors?keyword=R', '/authors?keyword=%C3%87']) expect((await internalSearchRule.run(at(path))).status).toBe('pass');
    for (const path of ['/authors?keyword=Rabia', '/search?q=R']) expect((await internalSearchRule.run(at(path))).status).toBe('warn');
  });

  it('calls a canonical that is the search page no clean page', async () => {
    const fix = async (canonical: string) => (await internalSearchRule.run(at('/search?tags=a', { head: `<link rel="canonical" href="${SITE}${canonical}">` }))).details?.fix;
    expect(await fix('/search')).toContain('Add noindex');
    expect(await fix('/topics/a')).toContain('add no noindex');
  });
});

describe('the address a redirect leads to', () => {
  const long = `/go?to=${'a'.repeat(90)}&b=1&c=2`;

  it('is the one a search result shows', async () => {
    expect(await lengthRule.run(at(long, { to: '/home' }))).toMatchObject({ status: 'pass', message: 'Final URL length is 24 characters (good, <= 75)', details: { finalUrl: `${SITE}/home` } });
    expect((await parametersRule.run(at(long, { to: '/home' }))).status).toBe('pass');
    expect((await lengthRule.run(at(long))).status).toBe('warn');
    expect((await lengthRule.run(at('/go', { to: long }))).status).toBe('warn');
  });
});

describe('url-parameters', () => {
  it('takes the "?" of an address carried as a value for a part of it', async () => {
    for (const query of ['return_to=/news?page=2', 'a=1&u=https://example.org/x?y=1', 'to=%2Fnews?page=2']) {
      expect([query, (await parametersRule.run(linking(`${SITE}/go?${query}`))).status]).toEqual([query, 'pass']);
    }
  });

  it('still reports two queries joined, and a repeated parameter', async () => {
    for (const query of ['a=1?b=2', 'a=1&b=2?c=3', '?a=1', 'to=/news?a=1&x=1&x=2']) {
      expect([query, (await parametersRule.run(linking(`${SITE}/go?${query}`))).status]).toEqual([query, 'warn']);
    }
  });
});

describe('url-stop-words', () => {
  it('keeps "to-do" and "a-to-z"', async () => {
    for (const path of ['/all-products-a-to-z', '/things-to-do-in-town', '/the-to-dos-way']) {
      const { details } = await stopWordsRule.run(at(path));
      expect(details?.stopWordsFound).not.toContain('to');
    }
    expect((await stopWordsRule.run(at('/what-to-expect-and-to-see'))).details?.stopWordsFound).toContain('to');
    expect((await stopWordsRule.run(at('/into-documents-and-to-the-end'))).details?.stopWordsFound).toContain('to');
  });
});

describe('url-uppercase', () => {
  const fix = async (path: string, to?: string) => (await uppercaseRule.run(at(path, { to }))).details?.fix;

  it('sends the links to a lowercase address that is there already', async () => {
    expect(await fix('/From-AI', '/from-ai')).toContain(`already redirects to the lowercase address ${SITE}/from-ai`);
    expect(await fix('/From-AI', '/From-AI/')).toBe('Change URL to lowercase: /from-ai');
  });

  it('offers no lowercase form of an identifier', async () => {
    expect(await fix('/news/TzM5U7mAX3VN')).toContain('an identifier, as TzM5U7mAX3VN seems to be');
    expect(await fix('/About/Our-Team')).toBe('Change URL to lowercase: /about/our-team');
  });
});
