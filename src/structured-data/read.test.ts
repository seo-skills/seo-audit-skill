import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { schemaTypes, type SchemaEntry, type SchemaItem } from './model.js';
import { readStructuredData, schemaTypesOf } from './read.js';

const PAGE = 'https://example.com/shop/mug';
const jsonLd = (data: unknown): string => `<script type="application/ld+json">${typeof data === 'string' ? data : JSON.stringify(data)}</script>`;
const read = (html: string): SchemaEntry[] => readStructuredData(load(html), PAGE);
const items = (html: string): SchemaItem[] => read(html).flatMap((entry) => (entry.kind === 'item' ? [entry.item] : []));
const terms = (item: SchemaItem): Array<string | null> => item.fields.map(({ term }) => term);
const text = (item: SchemaItem, name: string): unknown[] => item.fields.filter(({ term }) => term === name).flatMap(({ values }) => values.map((value) => (value.kind === 'text' ? value.text : value)));

describe('one tree for all three syntaxes', () => {
  const same = {
    'json-ld': jsonLd({ '@context': 'https://schema.org', '@type': 'Product', name: 'Mug', offers: { '@type': 'Offer', price: '12' } }),
    microdata: '<div itemscope itemtype="https://schema.org/Product"><b itemprop="name">Mug</b><p itemprop="offers" itemscope itemtype="https://schema.org/Offer"><meta itemprop="price" content="12"></p></div>',
    rdfa: '<div vocab="https://schema.org/" typeof="Product"><b property="name">Mug</b><p property="offers" typeof="Offer"><meta property="price" content="12"></p></div>',
  };
  it.each(Object.entries(same))('reads %s', (format, html) => {
    const [product, ...others] = items(html);
    expect(others).toEqual([]);
    expect(product).toMatchObject({ format, checked: true });
    expect(schemaTypes(product!)).toEqual(['Product']);
    expect(terms(product!)).toEqual(['name', 'offers']);
    const offer = product!.fields[1]!.values[0]!;
    expect(offer.kind === 'item' && [schemaTypes(offer.item), text(offer.item, 'price')]).toEqual([['Offer'], ['12']]);
  });
});

describe('JSON-LD names', () => {
  it('resolves a prefix, a full address and a term the page defines', () => {
    const [item] = items(jsonLd({ '@context': { s: 'https://schema.org/', title: 's:name' }, '@type': 's:Product', title: 'Mug', 'https://schema.org/sku': '1', 's:mpn': '2' }));
    expect(schemaTypes(item!)).toEqual(['Product']);
    expect(terms(item!)).toEqual(['name', 'sku', 'mpn']);
  });

  it('keeps a name of another vocabulary without a term', () => {
    const [item] = items(jsonLd({ '@context': ['https://schema.org', { ex: 'https://example.com/terms#' }], '@type': ['Product', 'ex:Mug'], 'ex:glaze': 'blue' }));
    expect(item!.types).toEqual([{ written: 'Product', term: 'Product' }, { written: 'ex:Mug', term: null }]);
    expect(item!.fields).toMatchObject([{ written: 'ex:glaze', term: null }]);
  });

  it('checks nothing under a context it does not know', () => {
    expect(items(jsonLd({ '@context': 'https://example.com/context.json', '@type': 'Thing', anything: 1 }))[0]).toMatchObject({ checked: false, issues: [] });
  });

  it('says once for a script that it has no @context', () => {
    const issues = items(jsonLd([{ '@type': 'Product', name: 'Mug' }, { '@type': 'Product', name: 'Cup' }])).map((item) => item.issues.map(({ code }) => code));
    expect(issues).toEqual([['no-context'], []]);
  });

  it('gives each node of a @graph an entry of its own', () => {
    const found = items(jsonLd({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebSite', '@id': '#site' }, { '@type': 'WebPage', isPartOf: { '@id': '#site' } }] }));
    expect(found.map((item) => [item.id, schemaTypes(item)])).toEqual([['#site', ['WebSite']], [null, ['WebPage']]]);
    expect(found[1]!.fields[0]!.values).toEqual([{ kind: 'reference', id: '#site' }]);
  });

  it('reads @reverse, lists, typed values and the -input of an action', () => {
    const [item] = items(
      jsonLd({ '@context': 'https://schema.org', '@type': 'WebSite', '@reverse': { isPartOf: { '@type': 'WebPage' } }, name: { '@value': 'Shop', '@language': 'en' }, keywords: { '@list': ['a', 'b'] }, 'query-input': 'required', sameAs: null })
    );
    expect(item!.fields.map(({ term, suffix, reversed }) => [term, suffix, reversed])).toEqual([['isPartOf', null, true], ['name', null, false], ['keywords', null, false], ['query', 'input', false]]);
    expect([text(item!, 'name'), text(item!, 'keywords')]).toEqual([['Shop'], ['a', 'b']]);
  });

  it('shows a script that is not JSON, with the reason', () => {
    expect(read(jsonLd('{"@type": "Product",}'))).toMatchObject([{ kind: 'unread', source: '{"@type": "Product",}', error: expect.stringMatching(/JSON/) }]);
  });

  it('stops at a page made to be endless', () => {
    let deep: Record<string, unknown> = { '@type': 'Thing' };
    for (let i = 0; i < 500; i++) deep = { '@type': 'Thing', about: deep };
    expect(() => read(jsonLd(deep))).not.toThrow();
  });
});

describe('microdata and RDFa', () => {
  it('shows an item of another vocabulary unchecked', () => {
    expect(items('<div itemscope itemtype="https://example.com/Mug"><b itemprop="glaze">blue</b></div>')[0]).toMatchObject({ checked: false, types: [{ written: 'https://example.com/Mug', term: null }] });
  });

  it('is not led in circles by itemref', () => {
    const html = '<div id="a" itemprop="about" itemscope itemtype="https://schema.org/Thing" itemref="a"><b itemprop="name">Loop</b></div>';
    expect(() => read(html)).not.toThrow();
  });
});

it('shows an RDFa property of another vocabulary, unchecked', () => {
  const [item] = items('<div vocab="https://schema.org/" typeof="Person"><b property="name">Ada</b><i property="foaf:nick">ada</i></div>');
  expect(item!.fields.map(({ written, term }) => [written, term])).toEqual([['name', 'name'], ['foaf:nick', null]]);
});

it('names the types of a page once each, the ones inside others too', () => {
  const offer = { '@type': 'Offer', price: 1 };
  const html = jsonLd({ '@context': 'https://schema.org', '@graph': [{ '@type': 'Product', offers: [offer, offer] }, { '@type': 'Product' }] });
  expect(schemaTypesOf(load(html), PAGE)).toBe('Product, Offer');
  expect(schemaTypesOf(load('<p>Text</p>'), PAGE)).toBe('');
});
