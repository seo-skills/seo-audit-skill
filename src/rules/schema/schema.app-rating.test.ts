import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { structuredDataRequiredFieldsRule } from './required-fields.js';

/** Google's software app page: name, offers.price, and one of aggregateRating or review */
const run = async (...nodes: object[]) =>
  structuredDataRequiredFieldsRule.run(
    createTestContext(`<script type="application/ld+json">${JSON.stringify(nodes)}</script>`)
  );
const offers = { '@type': 'Offer', price: 0 };
const aggregateRating = { '@type': 'AggregateRating', ratingValue: 4.6, ratingCount: 12 };
const app = (extra: object, type: string | string[] = 'SoftwareApplication') => ({ '@type': type, name: 'Example', ...extra });

describe('an app without a rating or a review', () => {
  it.each(['SoftwareApplication', 'WebApplication', 'MobileApplication'])('warns on a %s that has the rest', async (type) => {
    const result = await run(app({ offers }, type));
    expect(result.status).toBe('warn');
    expect(result.message).toBe(`${type} has its required fields, but is not eligible for Google's rich result without a real rating or review (aggregateRating or review)`);
    expect(result.details?.totalMissingRequired).toBe(0);
  });

  it('passes with either of the two', async () => {
    expect((await run(app({ offers, aggregateRating }))).status).toBe('pass');
    expect((await run(app({ offers, review: { '@type': 'Review', author: 'A' } }))).status).toBe('pass');
  });

  it('fails, naming both, when a required field is missing too', async () => {
    const result = await run(app({}));
    expect(result.status).toBe('fail');
    expect(result.message).toBe('1 type missing required fields of Google\'s app rich result: SoftwareApplication: missing offers, and one of aggregateRating or review');
  });

  it('fails without the rating clause when only offers is missing', async () => {
    const result = await run(app({ aggregateRating }));
    expect(result).toMatchObject({ status: 'fail', message: '1 type missing required fields of Google\'s app rich result: SoftwareApplication: missing offers' });
    expect(result.details?.recommendation).toBeUndefined();
  });

  it('asks for a real rating visitors can see, never an invented one', async () => {
    const advice = String((await run(app({ offers }))).details?.recommendation);
    expect(advice).toContain('only for real ones that visitors can see on this page');
    expect(advice).toContain('never invent a rating');
  });

  it('counts an app of two app types once, and says nothing of the price in a range', async () => {
    const range = { '@type': 'AggregateOffer', lowPrice: 5 };
    expect((await run(app({ offers: range }, ['SoftwareApplication', 'MobileApplication']))).message).toMatch(/^SoftwareApplication has its required fields/);
    expect((await run(app({ offers: range, aggregateRating }))).status).toBe('pass');
  });

  it('asks nothing of other types', async () => {
    expect((await run({ '@type': 'Person', name: 'A' })).status).toBe('pass');
  });
});
