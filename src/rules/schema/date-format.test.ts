/** Dates of articles and reviews: ISO 8601, or a reader has to guess which number is the month */
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { structuredDataArticleRule } from './article.js';
import { structuredDataReviewRule } from './review.js';

const doc = (node: object) => `<script type="application/ld+json">${JSON.stringify(node)}</script>`;
const author = { '@type': 'Person', name: 'Ada' };
const article = (date: string, dateModified = '2026-07-06') => doc({ '@type': 'Article', headline: 'A', image: '/a.png', author, datePublished: date, dateModified });
const review = (date: string) =>
  doc({ '@type': 'Product', name: 'P', review: [{ '@type': 'Review', author, reviewRating: { '@type': 'Rating', ratingValue: 5 }, datePublished: date }] });
const kinds = [
  ['schema-article', structuredDataArticleRule, article],
  ['schema-review', structuredDataReviewRule, review],
] as const;

describe.each(kinds)('%s', (_id, rule, page) => {
  const run = async (html: string, rendered?: string) => rule.run(createTestContext(html, rendered === undefined ? {} : { rendered$: cheerio.load(rendered) }));

  it.each(['06/07/2026', 'Aug 12, 2025', '2026-6-22T14:36:1Z', '2026-07-123'])('warns about %s', async (date) => {
    const result = await run(page(date));
    expect(result.status).toBe('warn');
    expect(result.message).toContain(`datePublished “${date}” should be ISO 8601`);
  });

  it.each(['2026-07-06', '2026-07-06T10:00:00+03:00', '20250606', '2026-07-04 15:54:28', '2026-07', '2026'])('passes %s', async (date) => {
    expect((await run(page(date))).status).toBe('pass');
  });

  it('goes by the rendered page where there is one', async () => {
    expect((await run(page('06/07/2026'), page('2026-07-06'))).status).toBe('pass');
    expect((await run(page('06/07/2026'), page('06/07/2026'))).status).toBe('warn');
  });

  it('does not judge a date the page’s own script may rewrite', async () => {
    const fixes = `<script>document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => { const d = JSON.parse(s.textContent); d.datePublished = iso(d.datePublished); });</script>`;
    expect((await run(page('06/07/2026') + fixes)).status).toBe('pass');
    // A framework's copy of the page data rewrites nothing
    const copy = `<script>push('{"type":"application/ld+json","datePublished":"06/07/2026"}')</script>`;
    expect((await run(page('06/07/2026') + copy)).status).toBe('warn');
  });
});

it('reads when an article was changed as well', async () => {
  const result = await structuredDataArticleRule.run(createTestContext(article('2026-07-06', '7 July 2026')));
  expect(result.message).toContain('dateModified “7 July 2026”');
});
