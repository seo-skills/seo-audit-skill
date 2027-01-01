/** Markup that names a thing in one place and describes it in another, or writes a value in another form */
import { describe, expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import '../loader.js';
import { getRuleById } from '../registry.js';

const doc = (node: unknown) => `<script type="application/ld+json">${JSON.stringify(node)}</script>`;
const run = async (id: string, html: string, url = 'https://example.com/page', more = {}) =>
  getRuleById(id)!.run(createTestContext(html, { url, ...more }));

describe('schema-faq', () => {
  const page = (answer: object) => ({
    '@graph': [
      { '@type': 'FAQPage', mainEntity: [{ '@id': 'https://example.com/#q1' }] },
      { '@type': 'Question', '@id': 'https://example.com/#q1', name: 'Why?', acceptedAnswer: { '@id': 'https://example.com/#a1' } },
      { '@type': 'Answer', '@id': 'https://example.com/#a1', ...answer },
    ],
  });

  it('reads questions and answers given by their @id', async () => {
    expect(await run('schema-faq', doc(page({ text: 'Because.' })))).toMatchObject({ status: 'pass', details: { questionsFound: 1 } });
  });

  it('still fails an empty answer, and an @id nothing declares', async () => {
    expect((await run('schema-faq', doc(page({})))).message).toContain('acceptedAnswer missing or empty "text"');
    expect((await run('schema-faq', doc({ '@type': 'FAQPage', mainEntity: [{ '@id': '#gone' }] }))).message).toContain('found "missing"');
  });
});

describe('schema-product', () => {
  const product = (more: object) => doc({ '@type': 'Product', name: 'Phone', ...more });

  it('does not judge the subscription an article is part of', async () => {
    const article = { '@type': 'NewsArticle', headline: 'News', isPartOf: { '@type': ['Product'], name: 'News+', productID: 'plus' } };
    expect((await run('schema-product', doc(article))).status).toBe('pass');
  });

  it('knows every ItemAvailability of schema.org, and no other word', async () => {
    const offer = (availability: string) => product({ image: '/a.png', offers: { '@type': 'Offer', price: 5, priceCurrency: 'EUR', availability } });
    for (const value of ['https://schema.org/Discontinued', 'http://schema.org/SoldOut', 'PreSale']) expect((await run('schema-product', offer(value))).status).toBe('pass');
    expect((await run('schema-product', offer('yes'))).status).toBe('warn');
  });

  it('asks an image for an offer, which a merchant listing shows, and not for a range of prices', async () => {
    expect((await run('schema-product', product({ offers: { '@type': 'AggregateOffer', lowPrice: 5, priceCurrency: 'EUR' } }))).status).toBe('pass');
    expect((await run('schema-product', product({ offers: { '@type': 'Offer', price: 5, priceCurrency: 'EUR' } }))).message).toContain('no image');
    expect((await run('schema-product', product({}))).status).toBe('fail');
  });
});

describe('schema-rating-scope', () => {
  const rated = (ratingValue: unknown, body: string) => run('schema-rating-scope', `<body>${doc({ '@type': 'AggregateRating', ratingValue, reviewCount: 9 })}${body}</body>`);

  it.each([
    ['4.80', '<span>Reviews</span><span>4.8</span><span>376 reviews</span>'],
    ['4.23', '<p>4,2 · 115 Bewertungen</p>'],
    ['4.35', '<p>4.3 of 115</p>'],
    [4.96, '<p>Rated 5.0</p>'],
    ['3.0', '<div class="rating-exact"> 3 </div>'],
    ['5.0', '<p>5 out of 5 stars</p>'],
  ])('finds %s in %s', async (value, body) => {
    expect((await rated(value, body)).status).toBe('pass');
  });

  it.each([
    ['4.26', '<p>Delivery in 2-5 days from 3.95, Bluetooth 5.4</p>'],
    ['4.26', '<p>Version 14.3 and 4.31</p>'],
    ['3.0', '<p>In stock: 3 pieces</p>'],
    ['4.80', '<script>var score = 4.8</script>'],
  ])('still reports %s beside %s', async (value, body) => {
    expect((await rated(value, body)).message).toContain('not in the visible text');
  });
});

describe('schema-article', () => {
  const whole = { headline: 'Guide', author: { '@type': 'Person', name: 'Ada' }, datePublished: '2026-01-01', dateModified: '2026-01-02', image: '/a.png' };

  it('asks no date of the sections of an article', async () => {
    const hasPart = [{ '@type': 'Article', url: 'https://example.com/page/#colours', headline: 'Colours' }];
    expect((await run('schema-article', doc({ '@type': 'Article', ...whole, hasPart }))).status).toBe('pass');
    expect((await run('schema-article', doc({ '@type': 'Article', headline: 'Guide', hasPart }))).message.match(/missing recommended/g)).toHaveLength(1);
  });

  it('still judges a part that is an article by itself', async () => {
    const hasPart = [{ '@type': 'Article', headline: 'Colours' }];
    expect((await run('schema-article', doc({ '@type': 'Article', ...whole, hasPart }))).status).toBe('warn');
  });
});

describe('schema-article-missing', () => {
  const url = 'https://example.com/blog/apple-pie';

  it('asks no Article of a recipe', async () => {
    expect((await run('schema-article-missing', doc({ '@graph': [{ '@type': 'Recipe', name: 'Apple pie' }] }), url)).status).toBe('not-measured');
    expect((await run('schema-article-missing', '<div itemscope itemtype="https://schema.org/Recipe"></div>', url)).status).toBe('not-measured');
  });

  it('still reports a post that only mentions one', async () => {
    expect((await run('schema-article-missing', '<meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02">' + doc({ '@type': 'WebPage', mentions: { '@type': 'Recipe', name: 'Apple pie' } }), url)).status).toBe('warn');
  });
});

describe('schema-organization', () => {
  const ID = 'https://example.com/#org';

  it('reads the nodes of one @id as one organization', async () => {
    const parts = doc({ '@type': 'Organization', '@id': ID, name: 'Acme', url: 'https://example.com', logo: 'https://example.com/l.png' }) + doc({ '@type': 'Organization', '@id': ID, sameAs: ['https://x.com/acme'] });
    expect((await run('schema-organization', parts, 'https://example.com/')).status).toBe('pass');
  });

  it('still reports one that no part names', async () => {
    const parts = doc({ '@type': 'Organization', '@id': ID, logo: 'https://example.com/l.png' }) + doc({ '@type': 'Organization', '@id': ID, sameAs: ['https://x.com/acme'] });
    expect((await run('schema-organization', parts)).message).toBe('Organization missing: name');
  });
});

describe('schema-present', () => {
  it('names RDFa of another vocabulary for what it is', async () => {
    const other = await run('schema-present', '<img typeof="foaf:Image"><div typeof="sioc:Item foaf:Document"></div>');
    expect(other.status).toBe('warn');
    expect(other.message).toContain('another vocabulary than schema.org (foaf:Image, sioc:Item foaf:Document)');
    const unnamed = await run('schema-present', '<div typeof=""></div>');
    expect(unnamed.message).toBe('The only structured data is RDFa of another vocabulary than schema.org, which search engines show no rich results for');
    for (const html of ['<div typeof="schema:Product"></div>', '<div vocab="https://schema.org/" typeof="Product"></div>', '<img typeof="foaf:Image"><div itemscope></div>']) {
      expect((await run('schema-present', html)).message).toContain('consider using JSON-LD');
    }
  });
});

describe('schema-website-search', () => {
  it('FIXED takes a page named by parameters for no homepage', async () => {
    for (const html of ['', '<link rel="canonical" href="/?page=news&amp;id=3">']) {
      expect(await run('schema-website-search', html, 'https://example.com/?page=news&id=3')).toMatchObject({ status: 'pass', details: { isHomepage: false } });
    }
  });

  it('still judges the address the homepage redirects to', async () => {
    expect((await run('schema-website-search', '<p>Hello</p>', 'https://example.com/', { finalUrl: 'https://example.com/?lang=en' })).status).toBe('warn');
  });

  const noindex = '<meta name="robots" content="noindex,follow">';

  it('takes a noindex list under the path of the homepage for no homepage', async () => {
    expect((await run('schema-website-search', noindex, 'https://example.com/?selection=shoes')).status).toBe('pass');
    for (const [html, url] of [['', 'https://example.com/'], [noindex, 'https://example.com/'], ['<link rel="canonical" href="/">', 'https://example.com/?ref=mail']]) {
      expect((await run('schema-website-search', html, url)).status).toBe('warn');
    }
  });
});

describe('schema-entity-id', () => {
  it('says which node lacks the @id', async () => {
    const own = { '@type': 'Organization', '@id': 'https://example.com/#organization', name: 'Acme', parentOrganization: { '@type': 'Organization', name: 'Acme Group' } };
    const result = await run('schema-entity-id', doc(own));
    expect(result.message).toBe('Organization in parentOrganization missing @id');
    expect(result.details).toMatchObject({ missingNodes: [{ type: 'Organization', property: 'parentOrganization', name: 'Acme Group' }] });
  });

  it('gives advice for the types it found', async () => {
    const result = await run('schema-entity-id', doc({ '@type': 'BreadcrumbList', '@id': '#breadcrumb' }));
    expect(result.details?.recommendation).toContain('Give each BreadcrumbList one absolute @id');
  });
});

describe('schema-main-entity-page', () => {
  const article = (address: string, ogUrl: string) => `<head><meta property="og:url" content="${ogUrl}"></head>${doc({ '@type': 'ProfilePage', mainEntityOfPage: address })}`;
  const profile = 'https://example.com/profile/ada/';

  it('takes og:url for the address of a page reached by a query', async () => {
    expect((await run('schema-main-entity-page', article(profile, profile), 'https://example.com/?profile=ada')).status).toBe('pass');
  });

  it('still reports a template that names another page in both, and calls no address canonical that is none', async () => {
    const result = await run('schema-main-entity-page', article(profile, profile), 'https://example.com/en/profile/ada/');
    expect(result.status).toBe('warn');
    expect(result.details?.recommendation).toContain('The page has no canonical');
  });
});

describe('schema-entity-dangling', () => {
  const dangling = async (node: object, head = '') => {
    const { contexts } = await createTestSite([{ url: 'https://example.com/a', html: `<head>${head}</head>${doc(node)}` }, { url: 'https://example.com/b', html: '<p>b</p>' }]);
    return getRuleById('schema-entity-dangling')!.run(contexts.get('https://example.com/a')!);
  };

  it('takes mainEntityOfPage for the address of a page', async () => {
    expect((await dangling({ '@type': 'WebSite', mainEntityOfPage: 'https://letters.example.org' })).status).toBe('pass');
    expect((await dangling({ '@type': 'Article', mainEntityOfPage: 'https://example.com/a-1/' }, '<link rel="canonical" href="https://example.com/a-1">')).status).toBe('pass');
  });

  it('still reports a publisher nobody declares, an @id with a fragment, and a page the site does not have', async () => {
    for (const node of [
      { publisher: { '@id': 'https://example.org/org' } },
      { mainEntityOfPage: 'https://example.org/post', publisher: { '@id': 'https://example.org/post' } },
      { mainEntityOfPage: { '@id': 'https://example.com/a#page' } },
      { mainEntityOfPage: 'https://example.com/SLUG' },
    ]) {
      expect([node, (await dangling({ '@type': 'Article', ...node })).status]).toEqual([node, 'warn']);
    }
  });
});

describe('schema-entity-split', () => {
  const org = (id: string, name = 'Acme') => doc({ '@type': 'Organization', '@id': id, name });

  it('is reported on the pages that publish the name', async () => {
    const { contexts } = await createTestSite([
      { url: 'https://example.com/1', html: org('https://example.com/#a') },
      { url: 'https://example.com/2', html: org('https://example.com/#b') },
      { url: 'https://example.com/3', html: org('https://example.com/#c', 'Other') },
    ]);
    const statuses = await Promise.all([...contexts.values()].map(async (context) => (await getRuleById('schema-entity-split')!.run(context)).status));
    expect(statuses).toEqual(['warn', 'warn', 'pass']);
  });

  it('leaves out a page whose canonical is on another host', async () => {
    const { contexts } = await createTestSite([
      { url: 'https://example.com/1', html: org('https://example.com/#a') },
      { url: 'https://example.com/copy', html: `<head><link rel="canonical" href="https://news.example.org/x"></head>${org('https://news.example.org/#person')}${org('https://news.example.org/#organization')}` },
    ]);
    for (const context of contexts.values()) expect((await getRuleById('schema-entity-split')!.run(context)).status).toBe('pass');
  });
});
