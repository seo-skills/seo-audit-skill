/**
 * Two ways to write the same thing in structured data, and markup that is there
 * but broken: what the schema rules took for a fault or missed, marked FIXED,
 * and beside it the nearest that is one.
 */
import { describe, expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { structuredDataArticleMissingRule } from './article-missing.js';
import { entityConflictRule } from './entity-conflict.js';
import { structuredDataFaqRule } from './faq.js';
import { structuredDataOrganizationRule } from './organization.js';
import { structuredDataReviewRule } from './review.js';
import { resolveNode } from './utils.js';

const script = (json: string) => `<html><body><script type="application/ld+json">${json}</script></body></html>`;
const context = (node: unknown, url = 'https://example.com/blog/a-post') => createTestContext(script(JSON.stringify(node)), { url });

describe('resolveNode', () => {
  it('finds the fullest node of an @id at any depth, and leaves an unknown one as it is', () => {
    const { $ } = context({ publisher: { '@id': '#org' }, isPartOf: { publisher: { '@id': '#org', name: 'Example' } } });
    expect(resolveNode($, { '@id': '#org' })).toEqual({ '@id': '#org', name: 'Example' });
    expect(resolveNode($, { '@id': '#org', name: 'Own' })).toMatchObject({ name: 'Own' });
    expect(resolveNode($, { '@id': '#other' })).toEqual({ '@id': '#other' });
    expect(resolveNode($, 'Ada')).toBeNull();
  });
});

describe('schema-faq', () => {
  const answer = { '@type': 'Answer', text: 'Yes.' };
  const question = { '@type': 'Question', name: 'Is it?', acceptedAnswer: answer };
  const faq = async (mainEntity: unknown) => structuredDataFaqRule.run(context({ '@type': 'FAQPage', mainEntity }));

  it('FIXED accepts one question, or one answer, with or without a list around it', async () => {
    expect((await faq(question)).status).toBe('pass');
    expect((await faq([{ ...question, acceptedAnswer: [answer] }])).status).toBe('pass');
    expect((await faq([question])).status).toBe('pass');
  });

  it.each([
    ['no mainEntity', undefined, 'missing mainEntity'],
    ['an empty list', [], 'mainEntity'],
    ['a text', 'Is it?', '@type must be "Question"'],
    ['a null in the list', [null], '@type must be "Question"'],
    ['no answer', { '@type': 'Question', name: 'Is it?' }, 'missing "acceptedAnswer"'],
    ['an empty answer', { ...question, acceptedAnswer: { '@type': 'Answer', text: '' } }, 'empty "text"'],
  ])('fails on %s', async (_, mainEntity, message) => {
    const result = await faq(mainEntity);
    expect(result.status).toBe('fail');
    expect(result.message).toContain(message);
  });
});

describe('schema-review judges a rating on its scale', () => {
  const rated = (rating: object) => ({ '@type': 'Product', name: 'P', aggregateRating: { '@type': 'AggregateRating', reviewCount: 3, ...rating } });
  const reviewed = (rating: object) => ({ '@type': 'Product', name: 'P', review: { '@type': 'Review', author: 'Ada', reviewRating: { '@type': 'Rating', ...rating } } });

  it.each([
    [{ ratingValue: 9 }, /9 is outside its scale of 1 to 5 \(add bestRating/],
    [{ ratingValue: '0.5' }, /0.5 is outside its scale of 1 to 5$/],
    [{ ratingValue: 11, bestRating: 10 }, /11 is outside its scale of 1 to 10$/],
    [{ ratingValue: '4,4' }, /needs a point/],
  ])('FIXED warns on %j', async (rating, message) => {
    for (const node of [rated(rating), reviewed(rating)]) {
      const result = await structuredDataReviewRule.run(context(node));
      expect(result.status).toBe('warn');
      expect(result.message).toMatch(message);
    }
  });

  it.each([{ ratingValue: '4.4' }, { ratingValue: 88, bestRating: 100 }, { ratingValue: '60%' }, { ratingValue: '6/10' }, { ratingValue: 'good' }, { ratingValue: 9, bestRating: 'ten' }])('says nothing of %j', async (rating) => {
    for (const node of [rated(rating), reviewed(rating)]) expect((await structuredDataReviewRule.run(context(node))).status).toBe('pass');
  });

  it('FIXED accepts a zero on a scale that starts there', async () => {
    expect((await structuredDataReviewRule.run(context(reviewed({ ratingValue: 0, worstRating: 0 })))).status).toBe('pass');
    expect((await structuredDataReviewRule.run(context(reviewed({ ratingValue: '' })))).status).toBe('fail');
  });
});

describe('schema-organization names the node it means', () => {
  it('FIXED says which one lacks a name', async () => {
    const parent = { '@type': 'Organization', sameAs: 'https://example.org/parent' };
    const result = await structuredDataOrganizationRule.run(context({ '@type': 'Organization', name: 'Example', parentOrganization: [parent] }));
    expect(result).toMatchObject({ status: 'warn', message: 'Organization in parentOrganization missing: name', details: { within: 'parentOrganization', sameAs: parent.sameAs } });
  });

  it('keeps the message of one that stands alone', async () => {
    expect((await structuredDataOrganizationRule.run(context({ '@type': 'Organization', url: 'https://example.com' }))).message).toBe('Organization missing: name');
  });
});

describe('schema-article-missing', () => {
  const run = (json: string) => structuredDataArticleMissingRule.run(createTestContext(`<meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02">${script(json)}`, { url: 'https://example.com/blog/a-post' }));

  it('FIXED leaves an article whose JSON is broken to schema-valid', async () => {
    const result = await run('{"@type": "BlogPosting", "headline": "A", "dateModified": }');
    expect(result).toMatchObject({ status: 'not-measured', details: { countedUnder: 'schema-valid', type: 'BlogPosting' } });
  });

  it('still warns when the broken script is of another type', async () => {
    expect((await run('{"@type": "Organization", "name": }')).status).toBe('warn');
    expect((await run('{"@type": "Organization", "name": "A"}')).status).toBe('warn');
  });
});

describe('schema-entity-conflict', () => {
  const verdict = async (...phones: string[]) => {
    const { contexts } = await createTestSite(
      phones.map((telephone, i) => ({ url: `https://example.com/${i}`, html: script(JSON.stringify({ '@type': 'Organization', '@id': 'https://example.com/#org', name: 'Example', telephone })) }))
    );
    return (await entityConflictRule.run(contexts.get('https://example.com/0')!)).status;
  };

  it('FIXED reads one number in two spellings as one', async () => {
    expect(await verdict('+90 212 111 11 11', '+90 (212) 111-11-11')).toBe('pass');
  });

  it('still finds two numbers', async () => {
    expect(await verdict('+90 212 111 11 11', '+90 212 111 11 12')).toBe('warn');
  });
});
