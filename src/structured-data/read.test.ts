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

  const under = (context: unknown, data: object): SchemaItem => items(jsonLd({ '@context': ['https://schema.org', context], '@type': 'Product', ...data }))[0]!;
  const held = (item: SchemaItem, name: string): SchemaItem[] => item.fields.filter(({ term }) => term === name).flatMap(({ values }) => values.flatMap((value) => (value.kind === 'item' ? [value.item] : [])));

  it('reads the languages of a text as values, not as properties', () => {
    const item = under({ name: { '@id': 'schema:name', '@container': '@language' } }, { name: { en: 'Mug', tr: ['Kupa', 'Bardak'], '@none': 'M' } });
    expect([terms(item), text(item, 'name')]).toEqual([['name'], ['Mug', 'Kupa', 'Bardak', 'M']]);
  });

  it('reads a map by index, by type and by @id', () => {
    const byIndex = under({ review: { '@id': 'schema:review', '@container': ['@index', '@set'] } }, { review: { first: { '@type': 'Review', author: 'Ada' }, second: [{ '@type': 'Review' }] } });
    expect(held(byIndex, 'review').map(schemaTypes)).toEqual([['Review'], ['Review']]);
    const byType = under({ brand: { '@id': 'schema:brand', '@container': '@type' } }, { brand: { Organization: { name: 'Ada' }, Brand: [{ name: 'Bo' }] } });
    expect(held(byType, 'brand').map(schemaTypes)).toEqual([['Organization'], ['Brand']]);
    const byId = under({ offers: { '@id': 'schema:offers', '@container': '@id' } }, { offers: { '#one': { '@type': 'Offer', price: 1 } } });
    expect(held(byId, 'offers').map(({ id, fields }) => [id, fields.length])).toEqual([[`${PAGE}#one`, 1]]);
  });

  it('keeps a JSON value whole', () => {
    expect(text(under({ data: { '@id': 'schema:description', '@type': '@json' } }, { data: { any: [1] } }), 'description')).toEqual(['{"any":[1]}']);
    expect(text(under({}, { description: { '@type': '@json', '@value': { any: 1 } } }), 'description')).toEqual(['{"any":1}']);
  });

  it('knows the names a term or a type brings for its own inside, and there alone', () => {
    const item = under({ maker: { '@id': 'schema:manufacturer', '@context': { fullName: 'schema:name' } } }, { maker: { '@type': 'Person', fullName: 'Ada' }, fullName: 'x' });
    expect(terms(held(item, 'manufacturer')[0]!)).toEqual(['name']);
    expect(terms(item)).toEqual(['manufacturer', 'fullName']);
    const typed = under({ Person: { '@id': 'schema:Person', '@context': { fullName: 'schema:name' } } }, { brand: { '@type': 'Person', fullName: 'Ada', knows: { '@type': 'Thing', fullName: 'Bo' } } });
    const [person] = held(typed, 'brand');
    expect([terms(person!), terms(held(person!, 'knows')[0]!)]).toEqual([['name', 'knows'], ['fullName']]);
  });

  it('reads a term the page turns around, a nested group and the nodes beside', () => {
    const item = under({ partOf: { '@reverse': 'schema:hasPart' } }, { partOf: { '@type': 'WebPage' }, '@nest': { sku: '1' } });
    expect(item.fields.map(({ term, reversed }) => [term, reversed])).toEqual([['hasPart', true], ['sku', false]]);
    expect(items(jsonLd({ '@context': 'https://schema.org', '@type': 'Product', '@included': [{ '@type': 'Person', name: 'Ada' }] })).map(schemaTypes)).toEqual([['Product'], ['Person']]);
  });

  it('starts an @id from the page, or from @base', () => {
    expect(items(jsonLd([{ '@context': 'https://schema.org', '@type': 'Thing', '@id': '#p' }, { '@context': ['https://schema.org', { '@base': 'https://example.com/a/' }], '@type': 'Thing', '@id': 'b' }])).map(({ id }) => id)).toEqual([`${PAGE}#p`, 'https://example.com/a/b']);
  });

  it('takes an empty @id for no pointer at all', () => {
    expect(items(jsonLd({ '@context': 'https://schema.org', '@type': 'WebPage', author: { '@id': '' } }))[0]!.fields[0]!.values).toEqual([{ kind: 'reference', id: '' }]);
  });

  it('takes a text for a pointer only when the page has the item', () => {
    const context = ['https://schema.org', { brand: { '@id': 'schema:brand', '@type': '@id' } }];
    const [a, b] = items(jsonLd({ '@context': context, '@graph': [{ '@type': 'Product', brand: '#ada' }, { '@type': 'Product', brand: '#bo' }, { '@type': 'Brand', '@id': '#ada' }] }));
    expect([a!.fields[0]!.values, b!.fields[0]!.values]).toMatchObject([[{ kind: 'reference', id: `${PAGE}#ada` }], [{ kind: 'text', text: '#bo' }]]);
  });

  it.each(['application/ld+json; charset=utf-8', ' Application/LD+JSON '])('reads a script of type "%s"', (type) => {
    expect(items(`<script type="${type}">{"@context":"https://schema.org","@type":"Product"}</script>`).map(schemaTypes)).toEqual([['Product']]);
  });

  it('says once for a script that it has no @context', () => {
    const issues = items(jsonLd([{ '@type': 'Product', name: 'Mug' }, { '@type': 'Product', name: 'Cup' }])).map((item) => item.issues.map(({ code }) => code));
    expect(issues).toEqual([['no-context'], []]);
  });

  it('gives each node of a @graph an entry of its own', () => {
    const found = items(jsonLd({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebSite', '@id': '#site' }, { '@type': 'WebPage', isPartOf: { '@id': '#site' } }] }));
    expect(found.map((item) => [item.id, schemaTypes(item)])).toEqual([[`${PAGE}#site`, ['WebSite']], [null, ['WebPage']]]);
    expect(found[1]!.fields[0]!.values).toEqual([{ kind: 'reference', id: `${PAGE}#site` }]);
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
