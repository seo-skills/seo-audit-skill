/** What counts as an article: the same answer for a page and its translation, and none for documentation or a blog's own list */
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { authorBylineRule } from '../eeat/author-byline.js';
import { contentDatesRule } from '../eeat/content-dates.js';
import { structuredDataArticleMissingRule } from '../schema/article-missing.js';
import { pageKindFrom, readsAsArticle } from './page-kind.js';

const LONG = `<h1>A title</h1><h2>A</h2><h2>B</h2><h2>C</h2>${`<p>${'words of a long text that runs on and on '.repeat(10)}</p>`.repeat(12)}`;
const alternates = (links: Record<string, string>) => Object.entries(links).map(([lang, href]) => `<link rel="alternate" hreflang="${lang}" href="${href}">`).join('');
const html = (body: string, links: Record<string, string> = {}) => `<html><head>${alternates(links)}</head><body>${body}</body></html>`;
const reads = (url: string, links?: Record<string, string>) => readsAsArticle(load(html(LONG, links)), url);

const TRANSLATED = 'https://example.com/tr/magaza-icin-pazarlama';

describe('a long page that nowhere says it is an article', () => {
  it('is none in a translation whose English address names a section', () => {
    expect(reads('https://example.com/shop-marketing')).toBe(false);
    expect(reads(TRANSLATED, { en: '/shop-marketing', tr: TRANSLATED })).toBe(false);
    expect(reads(TRANSLATED, { 'x-default': 'https://example.com/shop-marketing' })).toBe(false);
  });

  it('is one where its English address is an article\'s too, or not known', () => {
    expect(reads(TRANSLATED)).toBe(true);
    expect(reads(TRANSLATED, { en: '/how-to-market-a-shop' })).toBe(true);
    expect(reads(TRANSLATED, { de: '/marketing' })).toBe(true);
    // A template that names the homepage on every page
    expect(reads(TRANSLATED, { en: '/', 'x-default': '/en' })).toBe(true);
  });

  it.each([
    [authorBylineRule, 'https://example.com/docs/api/guides/styling-the-codes'],
    [contentDatesRule, 'https://docs.example.com/howto/write-a-custom-field'],
  ])('is not asked for a byline or a date in developer documentation', async (rule, url) => {
    // What a template says on every page: Open Graph's type, an <article> and an author's profile
    const said = html(`<article>${LONG}</article>`).replace('<head>', `<head><meta property="og:type" content="article">${rule === authorBylineRule ? '<meta property="article:published_time" content="2026-01-02">' : '<meta property="article:author" content="https://social.test/ada">'}`);
    expect((await rule.run(createTestContext(said, { url }))).status).toBe('not-measured');
    expect((await rule.run(createTestContext(said, { url: 'https://example.com/guides/styling-the-codes' }))).status).toBe('warn');
  });
});

describe('schema-article-missing', () => {
  const judge = async (url: string, links?: Record<string, string>) => (await structuredDataArticleMissingRule.run(createTestContext(html('<h1>A story</h1>', links).replace('<head>', '<head><meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02">'), { url }))).status;

  it('finds a customer story in another language by its English address', async () => {
    expect(await judge('https://example.com/customer-stories/acme')).toBe('warn');
    expect(await judge('https://example.com/tr/musteri-hikayeleri/acme', { en: '/customer-stories/acme' })).toBe('warn');
    expect(await judge('https://example.com/tr/musteri-hikayeleri', { en: '/customer-stories' })).toBe('not-measured');
  });

  it('takes a guide for one, and the guides of an API for documentation', async () => {
    expect(await judge('https://example.com/guides/print-codes')).toBe('warn');
    expect(await judge('https://example.com/docs/api/guides/print-codes')).toBe('not-measured');
  });
});

it("holds a blog's list of posts to no article's length", () => {
  expect(['/blog', '/blog/', '/tr/news'].map((path) => pageKindFrom([], `https://example.com${path}`))).toEqual(['other', 'other', 'other']);
  expect(['/blog/a-post', '/tr/news/2026/a'].map((path) => pageKindFrom([], `https://example.com${path}`))).toEqual(['article', 'article']);
});
