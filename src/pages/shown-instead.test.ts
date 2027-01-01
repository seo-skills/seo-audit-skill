/** A page whose canonical names another page is judged for search on that one, and the same answer is given by every rule that asks */
import { describe, expect, it } from 'vitest';
import '../rules/loader.js';
import { getRuleById } from '../rules/registry.js';
import { createTestContext } from '../testing/test-context.js';
import { canonicalOfAnotherPage, whyNotInSearch } from './shown-instead.js';

const URL_HERE = 'https://www.example.com/blog/lamps';
const page = (canonical: string, url = URL_HERE, body = '') =>
  createTestContext(`<html lang="en"><head>${canonical && `<link rel="canonical" href="${canonical}">`}</head><body>${body}</body></html>`, { url });

describe('canonicalOfAnotherPage', () => {
  it.each([
    ['another address', '/blog/all-lamps', URL_HERE],
    ['the full text of a summary', '/blog/lamps', `${URL_HERE}?summary`],
    ['a page on another host', 'https://other.test/lamps-guide', URL_HERE],
  ])('knows %s', (_what, canonical, url) => {
    expect(canonicalOfAnotherPage(page(canonical, url))).toBe(new URL(canonical, url).href);
  });

  it.each([
    ['none', '', URL_HERE],
    ['the page itself', URL_HERE, URL_HERE],
    ['www', 'https://example.com/blog/lamps', URL_HERE],
    ['the scheme', 'http://www.example.com/blog/lamps', URL_HERE],
    ['a closing slash', '/blog/lamps/', URL_HERE],
    ['case', '/Blog/Lamps', URL_HERE],
    ['the index file', '/blog/lamps/index.html', URL_HERE],
    ['a doubled slash', 'https://www.example.com//blog/lamps', URL_HERE],
    ['an ampersand escaped twice', '/list?a=1&amp;amp;b=2', 'https://www.example.com/list?a=1&b=2'],
    ['the order of the parameters', '/list?b=2&a=1', 'https://www.example.com/list?a=1&b=2'],
    ['the same path on a staging host', 'https://staging.example.test/blog/lamps', URL_HERE],
    ['the homepage, a common mistake', '/', URL_HERE],
    ['the homepage of a language', '/de/', 'https://www.example.com/de/lampen'],
    ['the homepage of a language, from a page outside it', '/en/', URL_HERE],
    ['the folder the page is in', '/blog/', URL_HERE],
    ['the first page of a list, a common mistake', '/blog', 'https://www.example.com/blog?page=3'],
    ['the first page, where the number has a name of another language', '/lampen', 'https://www.example.com/lampen?seite=2'],
    ['the address without .html', '/blog/lamps', 'https://www.example.com/blog/lamps.html'],
    ['a space written with a plus', '/tag/desk%20lamps', 'https://www.example.com/tag/desk+lamps'],
    ['no web address', 'javascript:void(0)', URL_HERE],
  ])('takes %s for no other page', (_what, canonical, url) => {
    expect(canonicalOfAnotherPage(page(canonical, url))).toBeUndefined();
  });

  it('takes the address a page was asked for, and redirected from, for the page itself', () => {
    const moved = createTestContext('<link rel="canonical" href="/old/lamps">', { url: 'https://www.example.com/old/lamps', finalUrl: URL_HERE });
    expect(canonicalOfAnotherPage(moved)).toBeUndefined();
    expect(canonicalOfAnotherPage(page('/old/lamps'))).toBe('https://www.example.com/old/lamps');
  });

  it('says why a search shows no such page, noindex first', () => {
    expect(whyNotInSearch(page('/blog/all-lamps'))).toBe('its canonical names another page, https://www.example.com/blog/all-lamps');
    expect(whyNotInSearch(createTestContext('<meta name="robots" content="noindex"><link rel="canonical" href="/x">', { url: URL_HERE }))).toBe('the page is noindex');
    expect(whyNotInSearch(page(URL_HERE))).toBeUndefined();
  });
});

const deep = 'https://www.example.com/blog/lamps/short';
const long = 'Lamps for every room of the house and garden '.repeat(8);
const list = '<script type="application/ld+json">{"@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Home"}]}</script>';
const head = `<title>${long}</title><meta name="description" content="${long}">`;

describe('the rules that ask what a search result shows', () => {
  it.each([
    ['content-word-count', '<main><h1>Lamps</h1><p>Two lamps.</p></main>'],
    ['schema-article-missing', '<meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02"><main><h1>Lamps</h1><p>Two lamps.</p></main>'],
    ['schema-present', '<main><h1>Lamps</h1></main>'],
    ['schema-breadcrumb', '<main><h1>Lamps</h1></main>'],
    ['schema-breadcrumb', list],
    ['content-title-pixel-width', head],
    ['content-description-pixel-width', head],
    ['core-description-length', head],
    ['content-keyword-stuffing', `<main><h1>Lamps</h1><p>${'Lamps shine. Buy lamps, sell lamps, clean lamps daily. '.repeat(30)}</p></main>`],
    ['geo-semantic-html', `<div><h1>Lamps</h1>${`<p>${long}</p>`.repeat(6)}</div>`],
    ['geo-content-structure', `<div>${`<p>${long}</p>`.repeat(6)}</div>`],
  ])('%s leaves the copy to the page its canonical names', async (id, body) => {
    const status = async (canonical: string) => (await getRuleById(id)!.run(page(canonical, deep, body))).status;
    expect(['warn', 'fail'], 'names itself').toContain(await status(deep));
    expect(['warn', 'fail'], 'names the homepage').toContain(await status('/'));
    expect(await status('/blog/all-lamps')).toBe('not-measured');
  });
});
