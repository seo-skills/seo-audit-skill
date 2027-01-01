import { load } from 'cheerio';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PageSchemaDto } from '../../../electron/shared/ipc-types.js';
import { countIssues } from '../../../src/structured-data/model.js';
import { checkedStructuredData } from '../../../src/structured-data/page-schema.js';
import { schemaJson } from '../../lib/schema-json.js';
import { SchemaTree, worstShape } from './SchemaTree.js';

vi.stubGlobal('window', { location: { origin: 'https://app.test' } });

const URL_ = 'https://shop.test/mug';
async function draw(...scripts: Array<object | string>) {
  const html = scripts.map((data) => `<script type="application/ld+json">${typeof data === 'string' ? data : JSON.stringify({ '@context': 'https://schema.org', ...data })}</script>`).join('');
  const entries = await checkedStructuredData(load(html), { url: URL_, baseUrl: URL_ });
  const page: PageSchemaDto = {
    auditId: 'a', url: URL_, document: 'source', stored: true, message: null, removed: null, cutAt: null, total: entries.length, counts: countIssues(entries), entries,
    checkedAgainst: { vocabulary: 'schema.org 30.1', released: '2026-09-15', license: 'CC BY-SA 3.0', googleReadOn: '2026-12-31' },
  };
  const markup = renderToStaticMarkup(createElement(SchemaTree, { page }));
  return { page, markup, text: load(markup).text(), $: load(markup) };
}

const GOOD = { '@type': 'Article', headline: 'About mugs' };
const BAD = { '@type': 'Product', Name: 'Mug', image: 'a.png', offers: { '@type': 'Offer', price: '12', priceCurrency: 'EUR', availability: 'yes' } };

describe('the structured data tree', () => {
  it('comes with what has an issue open, and the rest closed', async () => {
    const { $ } = await draw(GOOD, BAD);
    const heads = $('.schema-item > .schema-fold').toArray().map((head) => [$(head).attr('aria-expanded'), $(head).text()]);
    expect(heads).toEqual([['false', 'ArticleJSON-LDNo issues'], ['true', 'ProductJSON-LD3 issues']]);
    expect($('.schema-held > .schema-fold').attr('aria-expanded')).toBe('true');
  });

  it('says an issue on the row of its field, whose it is, and where that is written', async () => {
    const { $ } = await draw(BAD);
    const row = (name: string) => $('.schema-row').filter((_, el) => $(el).find('.schema-name').text() === name);
    expect(row('Name').text()).toContain('Error: schema.org has no property "Name". It has name. Schema.org');
    expect(row('name').text()).toContain('Google requires it for the "Product snippet" result');
    expect(row('name').find('a').attr('href')).toContain('developers.google.com/search/docs/appearance/structured-data/product-snippet');
    expect(row('availability').text()).toContain('yes');
    expect(row('availability').find('a').attr('href')).toBe('https://schema.org/availability');
  });

  it('counts in the filter exactly the issues it draws', async () => {
    const { page, $ } = await draw(GOOD, BAD, '{"@type": "Product",}');
    expect($('option').toArray().map((one) => $(one).text())).toEqual(['All issues 4', 'Schema.org 2', 'Google 1']);
    expect($('.segment').toArray().map((one) => $(one).text())).toEqual(['All 3', 'With a problem 2']);
    const drawn = $('.schema-said .sr-only').toArray().filter((one) => $(one).text() !== 'Note: ');
    expect(drawn).toHaveLength(page.counts['schema.org'] + page.counts.google + page.counts.unread);
  });

  it('marks a note without counting it', async () => {
    const { text, page } = await draw({ '@type': 'FAQPage', name: 'Questions' });
    expect(text).toContain('All issues 0');
    expect(text).toContain('FAQPageJSON-LD1 note');
    expect(text).toContain('With a problem 0');
    expect(worstShape(page)).toBeNull();
  });

  it('has one shape for the page: that of its worst', async () => {
    expect(worstShape((await draw(GOOD)).page)).toBeNull();
    expect(worstShape((await draw(GOOD, BAD)).page)).toBe('fail');
    expect(worstShape((await draw(GOOD, '{"a": 1,}')).page)).toBe('fail');
  });

  it('is copied as JSON, whatever syntax it was written in', async () => {
    const { page } = await draw(GOOD, BAD, '{"a": 1,}');
    expect(JSON.parse(schemaJson(page.entries))).toEqual([{ '@context': 'https://schema.org', ...GOOD }, { '@context': 'https://schema.org', ...BAD }]);
    const microdata = await checkedStructuredData(load('<div itemscope itemtype="https://schema.org/Person"><b itemprop="name">Ada</b><b itemprop="name">A. L.</b></div>'), { url: URL_, baseUrl: URL_ });
    expect(JSON.parse(schemaJson(microdata))).toEqual({ '@context': 'https://schema.org', '@type': 'Person', name: ['Ada', 'A. L.'] });
  });

  it('names the vocabulary and its license', async () => {
    const { $ } = await draw(GOOD);
    expect($('a[href*="creativecommons.org/licenses/by-sa/3.0"]').length).toBe(1);
    expect($.text()).toContain('schema.org 30.1');
  });

  it('never makes a link of a script address', async () => {
    const { markup } = await draw({ '@type': 'Product', Name: 'javascript:alert(1)' });
    expect(markup).not.toContain('href="javascript');
  });
});
