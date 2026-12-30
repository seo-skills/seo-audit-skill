import { describe, expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import '../loader.js';
import { getRuleById } from '../registry.js';
import { summarizeSchemaNodes } from './utils.js';

/**
 * Markup from sites the rules were not written against (ikea.com, css-tricks.com,
 * webtekno.com), shortened, each beside the closest real fault.
 */
const doc = (...nodes: unknown[]) =>
  `<html><body>${nodes.map((node) => `<script type="application/ld+json">${JSON.stringify(node)}</script>`).join('')}</body></html>`;

async function run(rule: string, html: string, url = 'https://example.com/a/b') {
  return getRuleById(rule)!.run(createTestContext(html, { url }));
}

const STORE = {
  '@context': 'https://schema.org',
  '@type': ['OnlineStore', 'FurnitureStore'],
  '@id': 'https://example.com/#organization',
  name: 'IKEA',
  founder: { '@type': 'Person', name: 'Ingvar Kamprad' },
};

describe('schema-entity-type-drift', () => {
  const drift = async (...types: unknown[]) => {
    const pages = types.map((type, i) => ({ url: `https://example.com/${i}`, html: doc({ ...STORE, '@type': type }) }));
    const { contexts } = await createTestSite(pages);
    return getRuleById('schema-entity-type-drift')!.run(contexts.get('https://example.com/0')!);
  };

  it('reads a node with two types as one node', async () => {
    expect((await drift(['OnlineStore', 'FurnitureStore'], ['FurnitureStore', 'OnlineStore'])).status).toBe('pass');
    expect(summarizeSchemaNodes(createTestContext(doc(STORE)).$).map((node) => node.types)).toEqual([
      ['OnlineStore', 'FurnitureStore'],
      ['Person'],
    ]);
  });

  it('still finds two pages that disagree', async () => {
    const result = await drift(['OnlineStore', 'FurnitureStore'], 'Organization');
    expect(result.status).toBe('warn');
    expect(result.message).toContain('Organization');
  });
});

describe('schema-entity-id', () => {
  const review = (name: string) => ({ '@type': 'Review', author: { '@type': 'Person', name }, reviewRating: { '@type': 'Rating', ratingValue: 5 } });

  it('asks no @id of reviewers and founders', async () => {
    expect((await run('schema-entity-id', doc({ '@type': 'Product', name: 'P', review: [review('Anonymous reviewer'), review('B')] }))).status).toBe('pass');
    expect((await run('schema-entity-id', doc(STORE))).status).toBe('pass');
  });

  it('still asks one of an article\'s author and of a Person node, and names each type once', async () => {
    const result = await run('schema-entity-id', doc({ '@type': 'Article', author: [{ '@type': 'Person', name: 'Ada' }, { '@type': 'Person', name: 'Bo' }] }));
    expect(result).toMatchObject({ status: 'warn', message: 'Person in author missing @id', details: { missing: ['Person', 'Person'] } });
    expect((await run('schema-entity-id', doc({ '@graph': [{ '@type': 'Person', name: 'Ada' }] }))).status).toBe('warn');
    expect((await run('schema-entity-id', doc({ ...STORE, employee: [{ '@type': 'Person', name: 'Ada' }] }))).status).toBe('warn');
  });
});

describe('schema-organization', () => {
  it('reads a NewsMediaOrganization in a @graph', async () => {
    const news = { '@type': 'NewsMediaOrganization', '@id': 'https://example.com/#org', name: 'Webtekno', url: 'https://example.com', logo: { '@type': 'ImageObject', url: 'https://example.com/l.png' } };
    const good = await run('schema-organization', doc({ '@graph': [news, { '@type': 'WebPage', publisher: { '@type': 'Organization', '@id': 'https://example.com/#org' } }] }), 'https://example.com/');
    expect(good).toMatchObject({ status: 'pass', details: { orgCount: 1 } });
    const { name: _, ...nameless } = news;
    expect((await run('schema-organization', doc({ '@graph': [nameless] }))).message).toContain('missing: name');
  });
});

describe('schema-local-business', () => {
  it('reads the specific subtype and finds the address it lacks', async () => {
    const result = await run('schema-local-business', doc(STORE));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('address');
  });

  it('takes openingHoursSpecification, and asks nothing of a shop that is only named', async () => {
    const shop = {
      '@type': 'FurnitureStore', name: 'S', telephone: '+44 20', priceRange: '££', image: 'https://example.com/s.png', url: 'https://example.com/s',
      geo: { latitude: 1, longitude: 1 },
      address: { '@type': 'PostalAddress', streetAddress: '1 Road', addressLocality: 'Leeds' },
    };
    expect((await run('schema-local-business', doc({ ...shop, openingHoursSpecification: [{ opens: '09:00', closes: '17:00' }] }))).status).toBe('pass');
    expect((await run('schema-local-business', doc(shop))).message).toContain('openingHoursSpecification');
    expect((await run('schema-local-business', doc({ '@type': 'Offer', seller: { '@type': 'FurnitureStore', name: 'S' } }))).status).toBe('pass');
  });
});

describe('schema-video', () => {
  const video = { '@type': 'VideoObject', name: 'V', description: 'D', thumbnailUrl: 'https://example.com/t.jpg', uploadDate: '2026-01-01', duration: 'P0DT0H3M20S' };

  it('takes either address of the video', async () => {
    expect((await run('schema-video', doc({ ...video, embedUrl: 'https://www.youtube.com/embed/x' }))).status).toBe('pass');
    expect((await run('schema-video', doc({ ...video, contentUrl: 'https://example.com/v.mp4' }))).status).toBe('pass');
    expect(await run('schema-video', doc(video))).toMatchObject({ status: 'warn', message: 'VideoObject: consider adding contentUrl or embedUrl' });
  });

  it.each([
    ['https://youtu.be/abc123', 'warn'],
    ['https://www.youtube.com/watch?v=abc123', 'warn'],
    ['https://m.youtube.com/watch?v=abc123', 'warn'],
    ['https://www.youtube.com/embed/abc123', 'pass'],
    ['https://www.youtube-nocookie.com/embed/abc123', 'pass'],
    ['https://player.example.com/watch?v=abc123', 'pass'],
  ])('takes the embedUrl %s for a player or a page to watch it on', async (embedUrl, status) => {
    const result = await run('schema-video', doc({ ...video, contentUrl: 'https://example.com/v.mp4', embedUrl }));
    expect(result.status).toBe(status);
    if (status === 'warn') expect(result.message).toContain('embedUrl is the page to watch the video on');
  });

  it('names a contentUrl that is the page itself', async () => {
    const result = await run('schema-video', doc({ ...video, contentUrl: 'https://example.com/a/b' }));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('contentUrl is the address of this page');
  });
});

describe('schema-product', () => {
  const offers = { '@type': 'Offer', price: 1, priceCurrency: 'EUR' };
  const image = 'https://example.com/a.png';

  it.each([
    ['a rated product without an offer', { '@type': 'Product', name: 'P', image, aggregateRating: { ratingValue: 4, reviewCount: 2 } }, 'pass'],
    ['a product with neither offer nor rating', { '@type': 'Product', name: 'P', image }, 'fail'],
    ['an offer without an image', { '@type': 'Product', name: 'P', offers }, 'warn'],
    ['a group whose variants carry the offers', { '@type': 'ProductGroup', name: 'P', image, hasVariant: [{ '@type': 'Product', sku: '1', offers }] }, 'pass'],
    ['a variant without an offer', { '@type': 'ProductGroup', name: 'P', image, hasVariant: [{ '@type': 'Product', sku: '1' }] }, 'fail'],
    ['a group without a name', { '@type': 'ProductGroup', hasVariant: [{ '@type': 'Product', name: 'V', image, offers }] }, 'fail'],
    ['the product a review is of', { '@type': 'Review', itemReviewed: { '@type': 'Product', name: 'P' } }, 'pass'],
    ['related products beside a complete one', { '@type': 'Product', name: 'P', image, offers, isRelatedTo: [{ '@type': 'Product', name: 'Q' }] }, 'pass'],
    ['related products beside one without a name', { '@type': 'Product', image, offers, isRelatedTo: [{ '@type': 'Product', name: 'Q' }] }, 'fail'],
  ])('%s', async (_what, node, status) => {
    const result = await run('schema-product', doc(node));
    expect({ status: result.status, message: result.message }).toMatchObject({ status });
  });

  it('knows a product inside a microdata review', async () => {
    const review = '<div itemscope itemtype="https://schema.org/Review"><div itemprop="itemReviewed" itemscope itemtype="https://schema.org/Product"><b itemprop="name">P</b></div></div>';
    expect((await run('schema-product', review)).status).toBe('pass');
    expect((await run('schema-product', review.replace('itemprop="itemReviewed" ', ''))).status).toBe('fail');
  });
});

describe('schema-entity-conflict', () => {
  // unicef.org: one @id, and a logo drawn for each language
  const page = (path: string, lang: string | null, logo: string, telephone?: string) => ({
    url: `https://example.com/${path}`,
    html: doc({ '@type': 'Organization', '@id': 'https://example.com/#organization', name: 'UNICEF', logo: { '@type': 'ImageObject', url: `https://example.com/${logo}.png` }, ...(telephone && { telephone }) }).replace('<html>', lang === null ? '<html>' : `<html lang="${lang}">`),
  });
  const conflict = async (pages: Array<ReturnType<typeof page>>, at = pages[0].url) => {
    const { contexts } = await createTestSite(pages);
    return getRuleById('schema-entity-conflict')!.run(contexts.get(at)!);
  };

  it('compares logos among pages of one language', async () => {
    const versions = [page('', 'en', 'EN'), page('supply', 'en-GB', 'EN'), page('fr', 'fr', 'FR'), page('zh', 'zh-hans', 'CH')];
    expect((await conflict(versions)).status).toBe('pass');
    expect((await conflict([...versions, page('old', null, 'EN')])).status).toBe('pass');
  });

  it('still finds two logos in one language, on the pages of that language only', async () => {
    const pages = [page('', 'en', 'EN'), page('supply', 'en', 'OLD'), page('fr', 'fr', 'FR')];
    expect(await conflict(pages)).toMatchObject({ status: 'warn', message: 'https://example.com/#organization has 2 logos on pages in en' });
    expect((await conflict(pages, 'https://example.com/fr')).status).toBe('pass');
  });

  it('still finds a stray logo on a page that names no language, and two phone numbers across languages', async () => {
    expect((await conflict([page('', 'en', 'EN'), page('fr', 'fr', 'FR'), page('old', null, 'OLD')])).status).toBe('warn');
    expect((await conflict([page('', null, 'EN'), page('b', null, 'OLD')])).status).toBe('warn');
    expect((await conflict([page('', 'en', 'EN', '+1 1'), page('fr', 'fr', 'FR', '+1 2')])).message).toContain('2 phone numbers');
  });
});

describe('schema-article', () => {
  it('counts a node of two types once', async () => {
    const node = { '@type': ['Article', 'TechArticle'], headline: 'H' };
    const result = await run('schema-article', doc(node));
    expect(result.details).toMatchObject({ articlesFound: 1, warnings: ['Article: missing recommended fields: author, datePublished, dateModified, image'] });
    expect((await run('schema-article', doc([node, { '@type': 'Article' }]))).details?.articlesFound).toBe(2);
  });

  it('warns on a bare Article scope around a terms page (mozilla.org)', async () => {
    const result = await run('schema-article', '<main itemscope itemtype="http://schema.org/Article"><h1>Terms</h1></main>');
    expect(result.status).toBe('warn');
    expect(result.message).toContain('headline, author');
  });
});

describe('schema-breadcrumb', () => {
  const empty = '<html><body><p>Text</p></body></html>';
  it.each([
    ['https://example.com/gb/en/', 'pass', 'Homepage'],
    ['https://example.com/js/', 'pass', 'Top-level page'],
    ['https://example.com/en/ai/', 'warn', 'missing BreadcrumbList'],
  ])('%s', async (url, status, message) => {
    const result = await run('schema-breadcrumb', empty, url);
    expect(result.status).toBe(status);
    expect(result.message).toContain(message);
  });
});
