/** Markup that names a thing in one place and describes it in another, or writes a value in another form */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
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
