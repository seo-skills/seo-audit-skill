import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { isArticlePage, isHomepageUrl, isListingUrl, pageKindFrom, readsAsArticle } from './page-kind.js';

const at = 'https://example.com';
const isArticle = (html: string, path: string): boolean => isArticlePage(cheerio.load(html), at + path);
const jsonLd = (type: string): string => `<script type="application/ld+json">{"@type":"${type}"}</script>`;
const teaser = (n: number): string => `<a href="/blog/entry/${n}"><div>How to choose the right plan number ${n}</div></a>`;

describe('a list of posts under an article address', () => {
  it('is no article when a segment names a list in another language', () => {
    for (const path of ['/blog/kategori/dekorasyon', '/blog/etiket/yatak', '/blog/kategorie/technik', '/blog/categorie/idees', '/blog/categoria/ideas', '/blog/ar%C5%9Fiv/2020', '/blog/all-articles/tips/', '/news/role/board/', '/blog/all']) {
      expect(isArticle('<h1>Ideas</h1>', path), path).toBe(false);
    }
    expect(isListingUrl(`${at}/blog/kategori/dekorasyon`)).toBe(true);
    expect(isListingUrl(`${at}/careers/role/engineer`)).toBe(false);
  });

  it('is none when its markup calls it a collection, an article when that says Article', () => {
    expect(isArticle(`${jsonLd('CollectionPage')}<h1>Security</h1>`, '/blog/security')).toBe(false);
    expect(isArticle(`${jsonLd('Series')}<h1>Freelance</h1>`, '/blog/freelance')).toBe(false);
    expect(isArticle(`${jsonLd('CollectionPage')}${jsonLd('BlogPosting')}<h1>Security</h1>`, '/blog/security')).toBe(true);
    // A post may carry a list of related ones
    expect(isArticle(`${jsonLd('ItemList')}<h1>A release</h1>`, '/blog/a-release')).toBe(true);
  });

  it('is none when it links further pages of itself', () => {
    expect(isArticle('<h1>Cloud</h1><a href="?page=2">2</a>', '/blog/cloud')).toBe(false);
    expect(isArticle('<h1>Cloud</h1><a href="/blog/cloud/page/2/">2</a>', '/blog/cloud/')).toBe(false);
    expect(isArticle('<h1>A post</h1><a href="/blog?page=2">Older posts</a>', '/blog/a-post')).toBe(true);
  });

  it('is none when it is teasers and no sentence of its own', () => {
    const cards = [1, 2, 3, 4, 5, 6].map(teaser).join('');
    expect(isArticle(`<main><h1>Cloud</h1><span>All about the cloud.</span>${cards}</main>`, '/blog/cloud')).toBe(false);
    expect(isArticle(`<main><h1>Cloud</h1><p>We moved last week, and here is why.</p>${cards}</main>`, '/blog/cloud')).toBe(true);
  });

  it('is what the crawl compares with other pages than articles', () => {
    expect(pageKindFrom([], `${at}/blog/kategori/dekorasyon`)).toBe('other');
    expect(pageKindFrom(['CollectionPage'], `${at}/news/board`)).toBe('other');
    expect(pageKindFrom([], `${at}/blog/a-post`)).toBe('article');
  });
});

it('takes the documentation of a blog for no article', () => {
  expect(isArticle('<h1>Blog guidelines</h1>', '/docs/contribute/blog/guidelines/')).toBe(false);
  expect(isArticlePage(cheerio.load('<h1>News</h1>'), 'https://developers.example.com/blog/news-of-may')).toBe(true);
});

it('takes a guide kept in a repository for documentation, and another for an article', () => {
  const text = `<h1>Reactivity</h1><p>${'word '.repeat(200)}</p>`;
  const url = `${at}/guide/essentials/reactivity`;
  expect(readsAsArticle(cheerio.load(text), url)).toBe(true);
  expect(readsAsArticle(cheerio.load(`${text}<a href="https://github.com/example/docs/edit/main/reactivity.md">Edit this page</a>`), url)).toBe(false);
});

describe('a page that og:type calls an article', () => {
  const page = (body: string, words: number): string =>
    `<html><head><meta property="og:type" content="article"><meta property="article:published_time" content="2020-01-01"></head><body class="${body}"><article><h1>Title</h1><p>${'word '.repeat(words)}</p></article></body></html>`;

  it('is none where the site\'s system calls it a page, and its address or its length does too', () => {
    expect(isArticle(page('page page-id-7', 400), '/about/masthead')).toBe(false);
    expect(isArticle(page('page page-id-7', 80), '/what-we-do-for-banks')).toBe(false);
    expect(isArticle(page('page-node node-type-profile', 400), '/about/staff/jane-doe')).toBe(false);
  });

  it('is one as a post, or as a long page whose address says what it is about', () => {
    expect(isArticle(page('single single-post postid-7', 80), '/masthead')).toBe(true);
    expect(isArticle(page('page page-id-7', 400), '/mobile-app-trends-of-the-year')).toBe(true);
  });
});

describe('isHomepageUrl', () => {
  it('takes the results of a search for no homepage', () => {
    expect(isHomepageUrl(`${at}/?s=moon`)).toBe(false);
    expect(isHomepageUrl(`${at}/?search=moon`)).toBe(false);
    expect(isHomepageUrl(`${at}/?utm_source=x`)).toBe(true);
  });

  it('takes the code of a country for its homepage only where the page says so', () => {
    const bare = cheerio.load('<html lang="en"><link rel="alternate" hreflang="en" href="/ai"></html>');
    expect(isHomepageUrl(`${at}/ai`, bare)).toBe(false);
    expect(isHomepageUrl(`${at}/de`, bare)).toBe(true);
    expect(isHomepageUrl(`${at}/gb`, cheerio.load('<html lang="en-GB"></html>'))).toBe(true);
    expect(isHomepageUrl(`${at}/gb/`, cheerio.load('<link rel="alternate" hreflang="en-gb" href="https://example.com/gb">'))).toBe(true);
    expect(isHomepageUrl(`${at}/gb`)).toBe(true);
  });
});
