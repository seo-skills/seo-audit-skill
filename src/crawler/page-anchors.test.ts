import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { createAuditContext, type FetchResult } from './fetcher.js';

const PAGE = 'https://shop.test/list';

/** A page as the crawler reads it */
const read = (html: string) => createAuditContext(PAGE, { html, $: cheerio.load(html), headers: {}, statusCode: 200, responseTime: 1 } as FetchResult);

describe('the pattern in a <template> is no link of the page', () => {
  it('leaves out what an inert template holds', () => {
    const { links, invalidLinks, specialLinks } = read(
      '<template id="card"><a href="${url}">${title}</a><a href="#"></a><a href="mailto:"></a></template><a href="/a">A</a>'
    );
    expect(links.map(({ href }) => href)).toEqual(['https://shop.test/a']);
    expect(invalidLinks).toEqual([]);
    expect(specialLinks).toEqual([]);
  });

  it('keeps the links of a declarative shadow root, which a browser draws', () => {
    expect(read('<x-card><template shadowrootmode="open"><a href="/a">A</a></template></x-card>').links).toHaveLength(1);
  });
});

describe('a link in the header of a card is not in the header of the site', () => {
  const inChrome = (body: string) => read(`<body>${body}</body>`).links.map((link) => link.inChrome);
  const LINK = '<a href="/a">A</a>';

  it.each([
    ['an article', `<main><article><header><h2>${LINK}</h2></header></article></main>`],
    ['a section', `<main><section class="signal"><header class="signal__header">${LINK}</header></section></main>`],
    ['an article, in its footer', `<article><footer class="entry-meta">${LINK}</footer></article>`],
    ['the heading of the page', `<main><header><h1>Books</h1>${LINK}</header></main>`],
  ])('%s', (_, body) => {
    expect(inChrome(body)).toEqual([false]);
  });

  it.each([
    ['the header of the site', `<header>${LINK}</header>`],
    ['its footer, in main', `<main><footer>${LINK}</footer></main>`],
    ['a header with the navigation, in a wrapper', `<section><header>${LINK}<nav></nav></header></section>`],
    ['a header named the site\'s, in a wrapper', `<section><header class="site-header">${LINK}</header></section>`],
    ['a footer with the copyright line, in a wrapper', `<article><footer>${LINK} © 2026 Shop</footer></article>`],
    ['a bar in main with no heading', `<main><header>${LINK}</header></main>`],
    ['a role of its own', `<main><section><header role="banner">${LINK}</header></section></main>`],
    ['a navigation in an article', `<article><header><nav>${LINK}</nav></header></article>`],
    ['an article in the footer of the site', `<footer><article><header>${LINK}</header></article></footer>`],
  ])('but this one is: %s', (_, body) => {
    expect(inChrome(body)).toEqual([true]);
  });
});

describe('tel: and mailto: values are read as a browser reads them', () => {
  const special = (href: string) => read(`<a href="${href}">x</a>`).specialLinks[0];

  it.each(['mailto:info@shop.test ', 'tel:0212%20555%2010%2020', 'tel:153', 'mailto:a%40shop.test', 'mailto:?subject=Hi'])('%s is valid', (href) => {
    expect(special(href).isValid).toBe(true);
  });

  it.each([
    ['mailto://info@shop.test', /without slashes/],
    ['mailto: info@shop.test', /Invalid email/],
    ['mailto:%20info@shop.test', /Invalid email/],
    ['mailto:?title=Hi', /no address, subject or body/],
    ['mailto:', /Empty email/],
    ['mailto:info@', /Invalid email/],
    ['tel:12', /Invalid phone/],
    ['tel:%E0%A4%A', /Invalid phone/],
  ])('%s is not', (href, issue) => {
    expect(special(href)).toMatchObject({ isValid: false, issue: expect.stringMatching(issue) });
  });
});
