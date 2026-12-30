/** Microdata and RDFa read as the rules read JSON-LD */
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { RuleResult } from '../../types.js';
import { getRuleById } from '../registry.js';
import '../loader.js';
import { markupItems } from './markup-items.js';

const read = (html: string) => markupItems(cheerio.load(html), 'https://example.com/dir/page').map(({ data }) => data);
const run = async (rule: string, html: string): Promise<RuleResult> => getRuleById(rule)!.run(createTestContext(html));

describe('microdata', () => {
  it('reads values, nested items and repeated properties', () => {
    const [product, offer] = read(`<div itemscope itemtype="https://schema.org/Product">
      <h1 itemprop="name"> Blue <b>shoe</b> </h1><img itemprop="image" src="../a.jpg"><img itemprop="image" src="/b.jpg">
      <div itemprop="offers" itemscope itemtype="http://schema.org/Offer">
        <span itemprop="price" content="19.90">19,90 €</span><meta itemprop="priceCurrency" content="EUR">
        <link itemprop="availability" href="https://schema.org/InStock"><time itemprop="validThrough" datetime="2027-01-01">soon</time>
      </div></div>`);
    expect(offer).toEqual({ '@type': 'Offer', price: '19.90', priceCurrency: 'EUR', availability: 'https://schema.org/InStock', validThrough: '2027-01-01' });
    expect(product).toEqual({ '@type': 'Product', name: 'Blue shoe', image: ['https://example.com/a.jpg', 'https://example.com/b.jpg'], offers: offer });
  });

  it('follows itemref, and gives a nested item its own properties only', () => {
    const items = read(`<p id="brand">By <span itemprop="brand">Acme</span></p>
      <div itemscope itemtype="https://schema.org/Product" itemref="brand"><span itemprop="name">A</span>
        <div itemscope itemtype="https://schema.org/Person"><span itemprop="name">Ada</span></div></div>`);
    expect(items).toEqual([
      { '@type': 'Product', name: 'A', brand: 'Acme' },
      { '@type': 'Person', name: 'Ada' },
    ]);
  });

  it('leaves another vocabulary out', () => {
    expect(read('<div itemscope itemtype="http://data-vocabulary.org/Product"><span itemprop="name">A</span></div>')).toEqual([]);
  });
});

describe('RDFa', () => {
  it('reads terms under a schema.org vocabulary and with its prefix, and nothing of Open Graph', () => {
    const items = read(`<meta property="og:title" content="X"><div vocab="https://schema.org/" typeof="Article"><span property="headline">H</span>
      <a property="url" href="/a">A</a><div property="author" typeof="Person"><span property="name">Ada</span></div></div>
      <div typeof="schema:Event foaf:Thing"><span property="schema:name">E</span><span property="dc:title">no</span></div>
      <div typeof="Product"><span property="name">no vocabulary</span></div>`);
    expect(items).toEqual([
      { '@type': 'Article', headline: 'H', url: 'https://example.com/a', author: { '@type': 'Person', name: 'Ada' } },
      { '@type': 'Person', name: 'Ada' },
      { '@type': 'Event', name: 'E' },
    ]);
  });
});

it('reads a deep and wide hostile page in linear time', () => {
  const html = `<div itemscope itemtype="https://schema.org/Product">${'<span itemprop="name">a'.repeat(400)}${'</span>'.repeat(400)}${'<p itemprop="name">b</p>'.repeat(30_000)}</div>`;
  const $ = cheerio.load(html);
  const start = performance.now();
  markupItems($, 'https://example.com/');
  expect(performance.now() - start).toBeLessThan(2000);
});

describe('the rules on a page without JSON-LD', () => {
  const micro = (type: string, body: string) => `<div itemscope itemtype="https://schema.org/${type}">${body}</div>`;
  const prop = (name: string, value: string) => `<meta itemprop="${name}" content="${value}">`;
  const FAQ = `<div itemprop="mainEntity" itemscope itemtype="https://schema.org/Question"><h3 itemprop="name">Why?</h3>
    <div itemprop="acceptedAnswer" itemscope itemtype="https://schema.org/Answer"><p itemprop="text">Because.</p></div></div>`;
  it.each([
    ['schema-website-search', micro('WebSite', prop('name', 'Acme') + '<link itemprop="url" href="/">'), 'pass'],
    ['schema-website-search', '<p>None</p>', 'warn'],
    ['schema-product', micro('Product', prop('name', 'Shoe')), 'fail'],
    ['schema-product', '<p>None</p>', 'pass'],
    ['schema-faq', micro('FAQPage', FAQ), 'pass'],
    ['schema-faq', micro('FAQPage', FAQ.replace('acceptedAnswer', 'other')), 'fail'],
    ['schema-article', micro('Article', prop('author', 'Ada')), 'warn'],
    ['schema-video', micro('VideoObject', prop('name', 'V')), 'fail'],
    ['schema-local-business', micro('Restaurant', prop('name', 'R')), 'fail'],
    ['schema-organization', micro('Organization', prop('url', 'https://example.com/')), 'warn'],
    ['schema-review', micro('Product', `<div itemprop="review" itemscope itemtype="https://schema.org/Review">${prop('author', 'Ada')}<div itemprop="reviewRating" itemscope itemtype="https://schema.org/Rating">${prop('ratingValue', '5')}</div></div>`), 'pass'],
    ['schema-review', micro('AggregateRating', prop('ratingValue', '5')), 'fail'],
  ])('%s on %s', async (rule, html, status) => {
    const result = await run(rule, html);
    expect(result.status).toBe(status);
    if (html.includes('itemscope')) expect(result.message).not.toMatch(/^No |Homepage missing/);
  });

  it('lets JSON-LD speak first', async () => {
    const full = { '@type': 'Article', headline: 'H', author: { '@type': 'Person', name: 'Ada' }, datePublished: '2026-01-01', dateModified: '2026-01-01', image: 'https://example.com/a.jpg' };
    const html = `<script type="application/ld+json">${JSON.stringify(full)}</script>${micro('Article', prop('author', 'Ada'))}`;
    expect((await run('schema-article', html)).status).toBe('pass');
  });
});
