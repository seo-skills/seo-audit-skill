/** Dates that are not this page's, and the issue of a magazine */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { dateAgreementRule } from './date-agreement.js';
const run = (body: string, url: string, head = '') =>
  dateAgreementRule.run(createTestContext(`<html><head>${head}</head><body>${body}</body></html>`, { url }));
const data = (type: string) => `<script type="application/ld+json">{"@context":"https://schema.org","@type":"${type}","datePublished":"2025-12-15"}</script>`;

describe('content-date-agreement', () => {
  it('lets the first issue of a year come out in the last month of the one before', async () => {
    expect((await run('<h1>Issue 1</h1>', 'https://example.com/magazine/2026/1', data('PublicationIssue'))).status).toBe('pass');
    expect((await run('<h1>News</h1>', 'https://example.com/news/2026/1', data('NewsArticle'))).status).toBe('warn');
  });

  it('does not read the dates of related posts', async () => {
    const time = '<time datetime="2019-03-01">2019</time>';
    const url = 'https://example.com/2025/post';
    expect((await run(`<h1>Post</h1><div class="post_related"><div>${time}</div></div>`, url, data('Article'))).status).toBe('pass');
    expect((await run(`<h1>Post</h1><div class="post-date"><div>${time}</div></div>`, url, data('Article'))).status).toBe('warn');
  });
});
