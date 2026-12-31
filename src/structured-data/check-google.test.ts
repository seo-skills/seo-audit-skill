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
  const app = { '@type': 'SoftwareApplication', name: 'App', operatingSystem: 'Web' };
  it('warns of what is missing where Google does not say it reads a result, and says so', async () => {
    const [, inside] = await items({ '@type': 'WebPage', about: app });
    expect(inside!.missing.map(({ names, issue }) => [names[0], issue.level, issue.scoredBy])).toEqual([['offers', 'warning', undefined], ['aggregateRating', 'warning', undefined]]);
    expect(inside!.missing[0]!.issue.message).toBe('If Google reads this item for the "Software app" result, it requires this field. Its documentation does not say whether it reads an item in this place');
  });

  it('asks nothing of a pointer to an item described elsewhere', async () => {
    expect(await missing({ '@type': 'WebPage', about: { ...app, '@id': 'https://example.com/app#app' } })).toEqual([]);
    expect(await missing({ '@type': 'WebPage', mentions: app })).toEqual([]);
    expect(await missing({ '@type': 'Article', publisher: { '@type': 'Bakery', name: 'Shop', telephone: '1' } })).toEqual([]);
    // Here it is the page's own item, all of it on this page
    expect(await missing([{ '@type': 'WebPage', about: { '@id': '#app' } }, { ...app, '@id': 'https://example.com/mug#app' }])).toEqual(['error SoftwareApplication.offers', 'error SoftwareApplication.aggregateRating|review']);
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

describe('what one field asks of another', () => {
  const policy = (more: object) => ({ ...PRODUCT, offers: { ...OFFER, hasMerchantReturnPolicy: { '@type': 'MerchantReturnPolicy', applicableCountry: 'DE', ...more } } });
  it('needs the days of a return window that ends', async () => {
    expect(await missing(policy({ returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow' }))).toEqual(['error MerchantReturnPolicy.merchantReturnDays']);
    expect(await missing(policy({ returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow', merchantReturnDays: 30 }))).toEqual([]);
    expect(await missing(policy({ returnPolicyCategory: 'https://schema.org/MerchantReturnUnlimitedWindow' }))).toEqual([]);
  });
  it('needs the amount of a fee for the return', async () => {
    const category = { returnPolicyCategory: 'MerchantReturnUnlimitedWindow' };
    expect(await missing(policy({ ...category, returnFees: 'https://schema.org/ReturnShippingFees' }))).toEqual(['error MerchantReturnPolicy.returnShippingFeesAmount']);
    expect(await missing(policy({ ...category, returnFees: 'https://schema.org/FreeReturn' }))).toEqual([]);
  });
  it('needs jobLocationType of a job with no place to go to, and the country of one with', async () => {
    const job = { '@type': 'JobPosting', title: 'Potter', description: 'Make mugs', datePosted: '2026-01-01', hiringOrganization: 'Shop' };
    expect(await missing({ ...job, applicantLocationRequirements: { '@type': 'Country', name: 'DE' } })).toEqual(['error JobPosting.jobLocationType']);
    expect(await missing({ ...job, jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', addressLocality: 'Berlin' } } })).toEqual(['error PostalAddress.addressCountry']);
    expect(await missing({ ...job, jobLocation: { '@type': 'Place', name: 'Workshop' } })).toEqual(['error Place.address.addressCountry']);
    expect(await missing({ ...job, jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', addressCountry: 'DE' } }, experienceInPlaceOfEducation: true })).toEqual(['error JobPosting.experienceRequirements', 'error JobPosting.educationRequirements']);
  });
  it('needs the servings beside the calories', async () => {
    const recipe = { '@type': 'Recipe', name: 'Soup', image: 'a.png', nutrition: { '@type': 'NutritionInformation', calories: '200 calories' } };
    expect(await missing(recipe)).toEqual(['error Recipe.recipeYield']);
    expect(await missing({ ...recipe, recipeYield: 4 })).toEqual([]);
  });
  it('needs a name of a video\'s maker, when it names one', async () => {
    const video = { '@type': 'VideoObject', name: 'Tour', thumbnailUrl: 'a.png', uploadDate: '2026-01-01' };
    expect(await missing({ ...video, creator: { '@type': 'Person', url: 'https://example.com/ada' } })).toEqual(['error Person.name|alternateName']);
    expect(await missing({ ...video, author: { '@type': 'Person', alternateName: 'ada' } })).toEqual([]);
    expect(await missing(video)).toEqual([]);
  });
  it('recommends the old date of an event that has a new one', async () => {
    const event = { '@type': 'Event', name: 'Fair', startDate: '2026-05-01', location: 'Hall, Berlin' };
    const advised = async (data: object) => (await items(data))[0]!.recommended.flatMap(({ fields }) => fields);
    expect(await advised({ ...event, eventStatus: 'https://schema.org/EventRescheduled' })).toContain('previousStartDate');
    expect(await advised(event)).not.toContain('previousStartDate');
  });
});

describe('what each result asks', () => {
  it('shows no event that is online only', async () => {
    const event = { '@type': 'Event', name: 'Talk', startDate: '2026-05-01' };
    const online = { '@type': 'VirtualLocation', url: 'https://example.com/live' };
    expect(await google({ ...event, location: online })).toMatchObject([{ code: 'not-supported', level: 'warning', message: 'Google shows no event that is online only' }]);
    expect(await missing({ ...event, location: online })).toEqual([]);
    expect(await google({ ...event, location: [online, { '@type': 'Place', address: 'Hall, Berlin' }] })).toEqual([]);
  });
  it('asks the same of every kind of event, and nothing of a broadcast or a course\'s run', async () => {
    for (const type of ['ConferenceEvent', 'PerformingArtsEvent', 'Hackathon']) expect(await missing({ '@type': type, name: 'Fair' })).toEqual([`error ${type}.startDate`, `error ${type}.location`]);
    for (const type of ['OnDemandEvent', 'CourseInstance', 'DeliveryEvent']) expect(await missing({ '@type': type })).toEqual([]);
  });
  it('needs a name, a start and an address of a clip', async () => {
    const video = { '@type': 'VideoObject', name: 'Tour', thumbnailUrl: 'a.png', uploadDate: '2026-01-01' };
    expect(await missing({ ...video, hasPart: { '@type': 'Clip' } })).toEqual(['error Clip.name', 'error Clip.startOffset', 'error Clip.url']);
    expect(await missing({ ...video, hasPart: { '@type': 'Clip', name: 'Start', startOffset: 0, url: 'https://example.com/tour?t=0' } })).toEqual([]);
  });
  it('takes the xpath of a speakable part as Google writes it', async () => {
    const page = (speakable: object) => ({ '@type': 'WebPage', speakable: { '@type': 'SpeakableSpecification', ...speakable } });
    expect(await missing(page({ xPath: '/html/head/title' }))).toEqual([]);
    expect(await missing(page({}))).toEqual(['error SpeakableSpecification.cssSelector|xpath']);
  });
  it('asks a vacation rental for what its own page lists, not for the address of a business', async () => {
    const rental = { '@type': 'VacationRental', name: 'Hut', identifier: '1', latitude: 1.12345, longitude: 2.12345, image: Array.from({ length: 8 }, (_, i) => `${i}.png`) };
    expect(await missing({ ...rental, containsPlace: { '@type': 'Accommodation', occupancy: { '@type': 'QuantitativeValue' } } })).toEqual(['error QuantitativeValue.value']);
    expect(await missing({ ...rental, containsPlace: { '@type': 'Accommodation' } })).toEqual(['error Accommodation.occupancy']);
    expect(await google({ ...rental, image: ['1.png'] })).toMatchObject([{ message: 'Google asks for 8 photos or more' }]);
  });
  it('wants the name of what a review is about', async () => {
    const rating = { '@type': 'AggregateRating', ratingValue: 4, ratingCount: 2 };
    expect(await missing({ ...rating, itemReviewed: { '@type': 'Movie' } })).toEqual(['error Movie.name']);
    expect(await missing({ '@type': 'Book', aggregateRating: rating })).toEqual(['error Book.name']);
    expect(await missing({ ...rating, itemReviewed: { '@type': 'Movie', name: 'Mugs' } })).toEqual([]);
  });
  it('knows where the content of a post may be', async () => {
    const post = { '@type': 'DiscussionForumPosting', author: { '@type': 'Person', name: 'Ada' }, datePublished: '2026-01-01' };
    const lacks = ['error DiscussionForumPosting.text|image|video'];
    expect(await missing({ ...post, url: 'https://example.com/mug#post' })).toEqual(lacks);
    expect(await missing({ ...post, url: 'https://example.com/other' })).toEqual([]);
    expect(await missing({ ...post, sharedContent: { '@type': 'WebPage', url: 'https://example.com/other' } })).toEqual(lacks);
    expect(await missing({ ...post, sharedContent: { '@type': 'ImageObject', url: 'a.png' } })).toEqual([]);
    expect(await missing({ ...post, text: 'Hi', comment: { '@type': 'Comment', author: 'Bo', datePublished: '2026-01-01', text: 'Ho', interactionStatistic: { '@type': 'InteractionCounter' } } })).toEqual(['error InteractionCounter.userInteractionCount', 'error InteractionCounter.interactionType']);
  });
  it('asks a comment for its text on a Q&A page, and not on an article', async () => {
    const comment = { '@type': 'Comment', author: 'Bo' };
    const question = { '@type': 'Question', name: 'Why?', answerCount: 1, comment, acceptedAnswer: { '@type': 'Answer', text: 'So' } };
    expect(await missing({ '@type': 'QAPage', mainEntity: question })).toEqual(['error Comment.text']);
    expect(await missing({ '@type': 'Article', comment })).toEqual([]);
    expect(await missing({ '@type': 'QAPage', mainEntity: { '@type': 'Question', name: 'Why?', answerCount: 0 } })).toEqual([]);
  });
  it('asks for numbers of a delivery time', async () => {
    const shippingDetails = { '@type': 'OfferShippingDetails', shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'EUR' }, shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'DE' }, deliveryTime: { '@type': 'ShippingDeliveryTime', transitTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 2 } } };
    expect(await missing({ ...PRODUCT, offers: { ...OFFER, shippingDetails } })).toEqual(['error QuantitativeValue.unitCode']);
  });
  it('holds a price of 0 against a merchant listing', async () => {
    expect(await google({ ...PRODUCT, offers: { ...OFFER, price: '0.00' } })).toMatchObject([{ level: 'warning', message: 'Google shows a merchant listing only for a price above 0' }]);
  });
  it('lets an app that is a product too cost 0', async () => {
    const offers = { ...OFFER, price: 0 };
    for (const type of [['SoftwareApplication', 'Product'], ['Product', 'MobileApplication'], ['Product', 'VideoGame', 'WebApplication']]) {
      expect(await google({ ...PRODUCT, '@type': type, offers })).toEqual([]);
    }
    expect(await google([{ ...PRODUCT, '@id': '#p', offers }, { '@type': 'SoftwareApplication', '@id': '#p' }])).toEqual([]);
    // Only the app is excused, not a product beside it
    expect(await google([{ ...PRODUCT, offers }, { '@type': 'SoftwareApplication', name: 'App', offers }])).toMatchObject([{ level: 'warning' }]);
  });
  it('only notes a free plan among paid ones', async () => {
    const free = { ...OFFER, price: '0' };
    const mixed = [{ level: 'note', message: expect.stringContaining('does not say') }];
    expect(await google({ ...PRODUCT, offers: [free, OFFER] })).toMatchObject(mixed);
    expect(await google({ ...PRODUCT, offers: [free, { '@type': 'Offer', priceSpecification: { '@type': 'PriceSpecification', price: 39, priceCurrency: 'EUR' } }] })).toMatchObject(mixed);
    expect(await google({ ...PRODUCT, offers: [free, { ...OFFER, price: '0.00' }] })).toMatchObject([{ level: 'warning' }, { level: 'warning' }]);
    // The paid offer has to be the product's own
    expect(await google([{ ...PRODUCT, offers: free }, { ...PRODUCT, offers: OFFER }])).toMatchObject([{ level: 'warning' }]);
  });
  it('wants no image of a product that others sell', async () => {
    expect(await missing({ '@type': 'Product', name: 'Mug', offers: { '@type': 'AggregateOffer', lowPrice: 1, priceCurrency: 'EUR' } })).toEqual([]);
  });
  it('meets one item under two spellings of its @id', async () => {
    expect(await missing([{ '@type': 'Product', '@id': '#p', name: 'Mug', image: 'a.png' }, { '@type': 'Product', '@id': 'https://example.com/mug#p', offers: OFFER }])).toEqual([]);
  });
});

describe('what Google took out of search', () => {
  it('is a note, and nothing is missing from it', async () => {
    expect(await google({ '@type': 'FAQPage' })).toMatchObject([{ code: 'retired', level: 'note' }]);
    expect(await missing({ '@type': 'HowTo' })).toEqual([]);
  });
});
