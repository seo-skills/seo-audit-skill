import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { GOOGLE_FEATURES } from './google-features.js';
import { issuesOf, itemsIn, typeName } from './model.js';
import { checkedStructuredData } from './page-schema.js';
import { loadVocabulary } from './vocabulary.js';

async function items(data: unknown, url = 'https://example.com/mug') {
  const html = typeof data === 'string' ? data : `<script type="application/ld+json">${JSON.stringify(Array.isArray(data) ? { '@context': 'https://schema.org', '@graph': data } : { '@context': 'https://schema.org', ...(data as object) })}</script>`;
  const entries = await checkedStructuredData(load(html), { url, baseUrl: url });
  return entries.flatMap((entry) => (entry.kind === 'item' ? [...itemsIn(entry.item)] : []));
}
/** `level Type.field` of what is missing */
const missing = async (data: unknown, url?: string): Promise<string[]> => (await items(data, url)).flatMap((item) => item.missing.map(({ names, issue }) => `${issue.level} ${typeName(item)}.${names.join('|')}`));
const google = async (data: unknown) => (await items(data)).flatMap((item) => issuesOf(item).filter(({ source, code }) => source === 'google' && code !== 'missing'));

const PRODUCT = { '@type': 'Product', name: 'Mug', image: 'https://example.com/mug.png' };
const OFFER = { '@type': 'Offer', price: '12.50', priceCurrency: 'EUR' };

describe('the table of features', () => {
  it('names only types and fields that schema.org has', async () => {
    const vocabulary = await loadVocabulary();
    for (const { types, required, recommended, partOf } of GOOGLE_FEATURES) {
      expect([...types, ...(partOf?.types ?? [])].filter((type) => !vocabulary.hasType(type) && type !== 'MathSolver')).toEqual([]);
      const names = [...required, ...recommended].flatMap((field) => field.split('|')).flatMap((path) => path.split('.')).map((name) => name.replace(/-input$/, ''));
      // Google's own: a math solver's expression is no term of schema.org
      expect(names.filter((name) => !vocabulary.property(name) && name !== 'mathExpression')).toEqual([]);
    }
  });
});

describe('required fields', () => {
  it('says which are missing, on the item they belong to', async () => {
    expect(await missing({ '@type': 'Product', offers: { '@type': 'Offer' } })).toEqual(['error Product.name', 'warning Product.image', 'error Offer.price|priceSpecification.price', 'warning Offer.priceCurrency|priceSpecification.priceCurrency']);
    expect(await missing({ ...PRODUCT, offers: OFFER })).toEqual([]);
  });

  it('takes one of several, and an empty text for none', async () => {
    expect(await missing({ ...PRODUCT, aggregateRating: { '@type': 'AggregateRating', ratingValue: 4, reviewCount: 3 } })).toEqual([]);
    expect(await missing({ ...PRODUCT, name: ' ', offers: OFFER })).toEqual(['error Product.name']);
  });

  it('does not also recommend a field it says is missing', async () => {
    const [bare] = await items({ ...PRODUCT });
    expect(bare!.missing.map(({ names }) => names)).toEqual([['offers', 'review', 'aggregateRating']]);
    expect(bare!.recommended.flatMap(({ fields }) => fields)).not.toContain('offers');
  });

  it('looks inside the item a field is held by', async () => {
    expect(await missing({ '@type': 'Event', name: 'Fair', startDate: '2026-05-01', location: { '@type': 'Place', name: 'Hall' } })).toEqual(['error Place.address']);
    expect(await missing({ '@type': 'Event', name: 'Fair', startDate: '2026-05-01', location: 'Hall, Berlin' })).toEqual([]);
  });

  it('reads an item together with its other parts, and does not judge a pointer off the page', async () => {
    expect(await missing([{ '@type': 'Product', '@id': '#mug', name: 'Mug', image: 'a.png' }, { '@id': '#mug', offers: { '@id': '#offer' } }, { '@type': 'Offer', '@id': '#offer', price: 1, priceCurrency: 'EUR' }])).toEqual([]);
    expect(await missing({ ...PRODUCT, offers: { '@id': 'https://example.com/offer' } })).toEqual([]);
  });

  it('gives a variant what its group says for all', async () => {
    expect(await missing({ '@type': 'ProductGroup', name: 'Mug', image: 'a.png', hasVariant: [{ '@type': 'Product', size: 'L', offers: OFFER }] })).toEqual([]);
  });

  it('reads microdata too', async () => {
    expect(await missing('<div itemscope itemtype="https://schema.org/VideoObject"><b itemprop="name">Tour</b></div>')).toEqual(['error VideoObject.thumbnailUrl', 'error VideoObject.uploadDate']);
  });

  it('asks for a site name on the homepage alone', async () => {
    const site = { '@type': 'WebSite', url: 'https://example.com/' };
    expect(await missing(site, 'https://example.com/')).toEqual(['error WebSite.name']);
    expect(await missing(site)).toEqual([]);
  });
});

describe('where an item stands', () => {
  it('only notes what is missing where Google does not say it reads a result', async () => {
    const [, app] = await items({ '@type': 'WebPage', about: { '@type': 'SoftwareApplication', name: 'App', operatingSystem: 'Web' } });
    expect(app!.missing.map(({ names, issue }) => [names[0], issue.level])).toEqual([['offers', 'note'], ['aggregateRating', 'note']]);
    expect(app!.missing[0]!.issue.message).toMatch(/Google does not say/);
  });

  it('asks nothing of an item that is only named', async () => {
    expect(await missing({ '@type': 'Offer', itemOffered: { '@type': 'Product', name: 'Mug' } })).toEqual([]);
    expect(await missing({ '@type': 'Article', about: { '@type': 'SoftwareApplication', name: 'App', url: 'https://example.com/' } })).toEqual([]);
  });

  it('asks for all of the main entity', async () => {
    expect(await missing({ '@type': 'ItemPage', mainEntity: { '@type': 'Product', name: 'Mug' } })).toEqual(['error Product.offers|review|aggregateRating']);
  });
});

describe('breadcrumbs', () => {
  const step = (position: number, more: object = {}) => ({ '@type': 'ListItem', position, name: `Step ${position}`, ...more });
  it('needs the address of every step but the last', async () => {
    expect(await missing({ '@type': 'BreadcrumbList', itemListElement: [step(1), step(2)] })).toEqual(['error ListItem.item']);
    expect(await missing({ '@type': 'BreadcrumbList', itemListElement: [step(1, { item: 'https://example.com/' }), step(2)] })).toEqual([]);
  });
  it('needs two steps', async () => {
    expect(await google({ '@type': 'BreadcrumbList', itemListElement: [step(1)] })).toMatchObject([{ message: 'Google needs at least two steps', scoredBy: 'schema-breadcrumb' }]);
  });
});

describe('reviews', () => {
  const review = { '@type': 'Review', author: 'Ada', reviewRating: { '@type': 'Rating', ratingValue: 5 } };
  it('is about the item that holds it', async () => {
    expect(await missing({ ...PRODUCT, review })).toEqual([]);
    expect(await missing(review)).toEqual(['error Review.itemReviewed']);
  });
  it('says when Google shows no stars for the thing', async () => {
    expect(await google({ '@type': 'Service', name: 'Repair', review })).toMatchObject([{ code: 'not-supported', message: 'Google shows no review stars for Service' }]);
    expect(await google({ '@type': 'Bakery', name: 'Shop', review })).toEqual([]);
  });
});

describe('what Google took out of search', () => {
  it('is a note, and nothing is missing from it', async () => {
    expect(await google({ '@type': 'FAQPage' })).toMatchObject([{ code: 'retired', level: 'note' }]);
    expect(await missing({ '@type': 'HowTo' })).toEqual([]);
  });
});
