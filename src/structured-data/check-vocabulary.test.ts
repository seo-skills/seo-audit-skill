import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { checkVocabulary } from './check-vocabulary.js';
import { countIssues, issuesOf, itemsIn, typeName } from './model.js';
import { readStructuredData } from './read.js';
import { loadVocabulary } from './vocabulary.js';

const vocabulary = await loadVocabulary();

function found(data: Record<string, unknown> | Array<Record<string, unknown>>) {
  const graph = Array.isArray(data) ? { '@graph': data } : data;
  const entries = readStructuredData(load(`<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...graph })}</script>`), 'https://example.com/');
  checkVocabulary(entries, vocabulary);
  return entries.flatMap((entry) => (entry.kind === 'item' ? [entry.item] : []));
}
/** `level code message`, of every row */
const said = (data: Parameters<typeof found>[0]): string[] => found(data).flatMap((item) => [...itemsIn(item)].flatMap((one) => issuesOf(one).map(({ level, message }) => `${typeName(one)}: ${level}: ${message}`)));

describe('names', () => {
  it('knows a type and a property that schema.org does not have, and what was meant', () => {
    expect(said({ '@type': 'product', name: 'Mug' })).toEqual(['product: error: schema.org has no type "product". It has Product']);
    expect(said({ '@type': 'Product', Name: 'Mug', descripton: 'Blue', glazing: 'x' })).toEqual([
      'Product: error: schema.org has no property "Name". It has name',
      'Product: error: schema.org has no property "descripton". It has description',
      'Product: error: schema.org has no property "glazing"',
    ]);
  });

  it('takes a property from any type above, and from any of several types', () => {
    expect(said({ '@type': 'Bakery', name: 'Shop', servesCuisine: 'Bread', openingHours: 'Mo-Fr 09:00-17:00', legalName: 'Shop Ltd' })).toEqual([]);
    expect(said({ '@type': ['Product', 'Car'], sku: '1', vehicleTransmission: 'manual' })).toEqual([]);
  });

  it('warns of a property listed for other types only', () => {
    expect(said({ '@type': 'Organization', price: '12' })).toEqual([expect.stringMatching(/^Organization: warning: schema.org lists price for .+, not for Organization$/)]);
  });

  it('says nothing of a property where the type is not known', () => {
    expect(said({ '@type': 'Mugg', price: '12' })).toHaveLength(1);
    expect(said({ '@type': 'Product', additionalType: 'https://example.com/Mug', servesCuisine: 'x' })).toEqual([]);
  });

  it('judges a part of an item by the type its other part gives', () => {
    expect(said([{ '@type': 'Product', '@id': '#mug' }, { '@id': '#mug', sku: '1' }])).toEqual([]);
  });

  it('notes a replaced term and does not count it', () => {
    const [item] = found({ '@type': 'Person', name: 'Ada', colleagues: 'Bo' });
    expect(countIssues([{ kind: 'item', item: item!, source: null }])).toEqual({ 'schema.org': 0, google: 0, unread: 0 });
    expect(said({ '@type': 'Person', name: 'Ada', colleagues: 'Bo' })).toEqual(['Person: note: schema.org has replaced this property with colleague']);
  });
});

describe('values', () => {
  it('accepts a text or an address where a thing is expected', () => {
    expect(said({ '@type': 'Article', author: 'Ada', publisher: 'https://example.com/', image: 'https://example.com/a.png' })).toEqual([]);
  });

  it('accepts a Role in front of a value', () => {
    expect(said({ '@type': 'Organization', member: { '@type': 'OrganizationRole', member: { '@type': 'Person', name: 'Ada' }, startDate: '2020' } })).toEqual([]);
  });

  it.each(['2026', '2026-02', '2026-02-28', '20260228', '2026-02-28T09:30', '2026-02-28T09:30:00Z', '2026-02-28T09:30:00.123+03:00'])('reads %s as a date', (startDate) => {
    expect(said({ '@type': 'Event', startDate })).toEqual([]);
  });
  it.each(['28.02.2026', '2026-02-30', 'February 2026', '2026-02-28 09:30'])('does not read %s as a date', (startDate) => {
    expect(said({ '@type': 'Event', startDate })).toEqual([expect.stringMatching(/warning: Not a date/)]);
  });

  it('says how to write a date and a time that have a space between them', () => {
    expect(said({ '@type': 'Event', startDate: '2026-02-28 09:30:00 +0300' })).toEqual([
      'Event: warning: Not a date in ISO 8601, which has a T before the time and no space: 2026-02-28T09:30:00+0300',
    ]);
  });

  it('checks a duration, a number, a price and an address', () => {
    expect(said({ '@type': 'Recipe', cookTime: 'PT30M', prepTime: '30 minutes' })).toEqual(['Recipe: warning: Not a duration in ISO 8601 (PT1H30M)']);
    expect(said({ '@type': 'AggregateRating', ratingCount: '1.204', reviewCount: 12 })).toEqual(['AggregateRating: warning: Not a whole number']);
    expect(said({ '@type': 'Offer', price: '1.234,50', priceCurrency: 'EUR' })).toHaveLength(1);
    expect(said({ '@type': 'Offer', price: '1234.50' })).toEqual([]);
    expect(said({ '@type': 'Thing', url: '/mug', sameAs: 'our page' })).toEqual(['Thing: warning: Not an address (https://example.com/)']);
  });

  it('knows the members of an enumeration, by name and by address', () => {
    expect(said({ '@type': 'Offer', availability: 'https://schema.org/InStock' })).toEqual([]);
    expect(said({ '@type': 'Offer', availability: 'http://schema.org/OutOfStock', itemCondition: 'NewCondition' })).toEqual([]);
    expect(said({ '@type': 'Offer', availability: 'https://schema.org/instock' })).toEqual(['Offer: warning: Not a member of ItemAvailability. Write InStock']);
    expect(said({ '@type': 'Offer', availability: 'yes' })).toEqual(['Offer: warning: Not a member of ItemAvailability']);
  });

  it('warns of a thing of another type', () => {
    expect(said({ '@type': 'Product', offers: { '@type': 'Person', name: 'Ada' } })).toEqual(['Product: warning: schema.org expects a Demand or Offer here, not a Person']);
  });

  it('is one row for a property, however many of its values are wrong', () => {
    const [item] = found({ '@type': 'Event', startDate: ['soon', 'later', '2026-01-01'] });
    expect(issuesOf(item!)).toMatchObject([{ code: 'wrong-value', times: 2 }]);
    expect(countIssues([{ kind: 'item', item: item!, source: null }])['schema.org']).toBe(1);
  });
});
