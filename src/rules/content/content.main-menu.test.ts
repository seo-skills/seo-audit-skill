/**
 * What stands inside <main> and is not the page: a documentation theme's menu
 * of all pages, and the templates a script copies from.
 */
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import type { AuditContext } from '../../types.js';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { articleLinksRule } from './article-links.js';
import { duplicateNearRule } from './duplicate-near.js';
import { hierarchyRule } from './heading-hierarchy.js';
import { isArticlePage, pageKindFrom } from './page-kind.js';
import { extractMainContent, countWords } from './utils/text-extractor.js';
import { wordCountRule } from './word-count.js';

const HOST = 'https://help.example.com';
/** `count` different words, in sentences of ten */
const prose = (count: number, from = 0): string => Array.from({ length: count }, (_, i) => `word${i + from}${i % 10 === 9 ? '.' : ''}`).join(' ');
const words = (html: string): number => countWords(extractMainContent(cheerio.load(html)));

const list = (count: number) => `<ul>${Array.from({ length: count }, (_, i) => `<li><a href="/guide-${i}/">How to set up guide number ${i} of all</a></li>`).join('')}</ul>`;
const MENU = `<div class="group fixed"><div class="pages-list"><h3>Getting started</h3>${list(90)}</div></div>`;
const ANCHOR = '<h2 class="sr-only m-0"><span aria-hidden="true">Title</span></h2>';
const ARTICLE = '<script type="application/ld+json">{"@type":"Article","headline":"Title"}</script>';
const helpPage = (text: string, menu = MENU, head = ''): string =>
  `<html lang="en"><head>${head}</head><body><main><div class="row">${menu}<div class="flex-auto">${ANCHOR}<h1>Title</h1><p>${text}</p></div></div></main></body></html>`;

describe('a menu of all pages inside <main>, before the box of the title', () => {
  const context = (html: string, extra: Partial<AuditContext> = {}) => createTestContext(html, { url: `${HOST}/guide-1/`, ...extra });

  it('does not make two articles near-duplicates', async () => {
    const { contexts } = await createTestSite([
      { url: `${HOST}/a/`, html: helpPage(prose(150)) },
      { url: `${HOST}/b/`, html: helpPage(prose(150, 1000)) },
      { url: `${HOST}/c/`, html: helpPage(prose(150, 5000)) },
      { url: `${HOST}/d/`, html: helpPage(prose(150, 5000)) },
    ]);
    expect((await duplicateNearRule.run(contexts.get(`${HOST}/a/`)!)).status).toBe('pass');
    expect((await duplicateNearRule.run(contexts.get(`${HOST}/c/`)!)).message).toContain('100% similar');
  });

  it('is no text of a thin page, and no link in an article', async () => {
    expect((await wordCountRule.run(context(helpPage(prose(150))))).details).toMatchObject({ wordCount: 151 });
    const article = await articleLinksRule.run(context(helpPage(`${prose(400)} <a href="/x">x</a> <a href="/y">y</a> <a href="/z">z</a>`, MENU, ARTICLE)));
    expect(article.status).toBe('pass');
    expect(article.details).toMatchObject({ totalLinks: 3 });
  });

  it('does not start the page at a heading of the menu, or at one nobody meets', async () => {
    expect((await hierarchyRule.run(context(helpPage(prose(150))))).status).toBe('pass');
    const seen = helpPage(prose(150)).replace(ANCHOR, '<h2 class="m-0">Before</h2>');
    expect(JSON.stringify((await hierarchyRule.run(context(seen))).details)).toContain('starts with <h2>');
  });

  it('keeps the list a page is about', () => {
    const index = (inner: string) => words(`<body><main>${inner}</main></body>`);
    // After its title, in the box of the title or beside it
    expect(index(`<div><h1>Guides</h1><p>${prose(20)}</p></div><div>${list(40)}</div>`)).toBeGreaterThan(300);
    // Before the title, where nothing else is written
    expect(index(`<div>${list(40)}</div><div><h1>Guides</h1></div>`)).toBeGreaterThan(300);
    // A few links before the title: a trail or the topics of the page
    expect(index(`<div>${list(3)}</div><div><h1>Guides</h1><p>${prose(20)}</p></div>`)).toBe(48);
    // A box with a text of its own
    expect(index(`<div>${list(20)}<p>${prose(200)}</p></div><div><h1>Guides</h1><p>${prose(20)}</p></div>`)).toBeGreaterThan(300);
  });
});

describe('the reference of an API', () => {
  it('counts no words of a <template>, and those of a declarative shadow root', () => {
    expect(words(`<body><main><h1>One</h1><template>${prose(500)}</template></main><template id="config">{"a":"${prose(50)}"}</template></body>`)).toBe(1);
    expect(words(`<body><main><h1>One</h1><x-a><template shadowrootmode="open"><p>two words</p></template></x-a></main></body>`)).toBe(3);
  });

  it('is no article, though its markup names TechArticle too', () => {
    const page = (type: string) => cheerio.load(`<head><script type="application/ld+json">{"@type":${type},"headline":"List agents"}</script></head><body><h1>List agents</h1></body>`);
    const url = 'https://api.example.com/reference/agents/list';
    expect(isArticlePage(page('["TechArticle","APIReference"]'), url)).toBe(false);
    expect(isArticlePage(page('["TechArticle"]'), url)).toBe(true);
    expect(pageKindFrom(['TechArticle', 'APIReference'], url)).toBe('other');
    expect(pageKindFrom(['TechArticle'], url)).toBe('article');
  });
});
