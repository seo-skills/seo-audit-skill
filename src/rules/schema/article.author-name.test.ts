/** An author who is described and not named */
import { expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { structuredDataArticleRule } from './article.js';

const run = async (author: unknown, ...others: object[]) => {
  const article = { '@type': 'NewsArticle', headline: 'News', image: '/a.png', datePublished: '2026-07-06', dateModified: '2026-07-06', author };
  return structuredDataArticleRule.run(createTestContext(`<script type="application/ld+json">${JSON.stringify({ '@graph': [article, ...others] })}</script>`));
};
const ada = { '@type': 'Person', name: 'Ada' };

it.each([
  ['an author with an @id and no name', { '@type': 'Person', '@id': 'Newsroom' }],
  ['an empty name', { '@type': 'Person', name: ' ' }],
  ['one of two authors without a name', [ada, { '@type': 'Person', url: 'https://example.com/bo' }]],
])('warns about %s', async (_what, author) => {
  const result = await run(author);
  expect(result.status).toBe('warn');
  expect(result.message).toContain('NewsArticle: author has no name');
});

it.each([
  ['a reference by @id alone', { '@id': 'https://example.com/#bo' }],
  ['an @id another node names', { '@type': 'Person', '@id': '#ada' }],
  ['named authors', [ada, { '@type': 'Organization', name: 'Newsroom' }]],
])('passes %s', async (_what, author) => {
  expect((await run(author, { ...ada, '@id': '#ada' })).status).toBe('pass');
});
