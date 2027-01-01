import { describe, it, expect } from 'vitest';
import { isPaginatedPage, readPagination } from '../../pages/indexability.js';
import { createTestContext } from '../../testing/test-context.js';
import type { SiteContext } from '../../types.js';
import { paginationCanonicalRule } from './pagination-canonical.js';
import { paginationIsolatedRule } from './pagination-isolated.js';
import { paginationOrphanedRule } from './pagination-orphaned.js';

const O = 'https://shop.example';

/** A page as the demo shop serves it */
function shopPage(path: string, canonical: string, head = '', finalUrl?: string) {
  const html = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<title>Gül satın al | Bahçe Dükkânı</title>
<link rel="canonical" href="${canonical}">
${head}
</head>
<body>
<header><nav><a href="/">Ana sayfa</a> <a href="/urun/1">Fidanlar</a></nav></header>
<main><h1>gül fidanı</h1><p><a href="/urun/7">Sıradaki: ortanca</a></p></main>
</body>
</html>`;
  return createTestContext(html, { url: O + path, ...(finalUrl && { finalUrl: O + finalUrl }) });
}

const rel = (which: string, href: string) => `<link rel="${which}" href="${href}">`;

describe('a number at the end of a URL', () => {
  it.each([
    ['a product canonicalised to another product', '/urun/6', `${O}/urun/1`],
    ['a product canonicalised to a product with a name', '/product/6', `${O}/product/red-shoe`],
    ['a year archive canonicalised elsewhere', '/blog/2024', `${O}/archive`],
    ['a product canonicalised to the start page', '/urun/6', `${O}/`],
  ])('is no page number alone: %s', async (_, path, canonical) => {
    const page = shopPage(path, canonical);
    const result = await paginationCanonicalRule.run(page);
    expect(result).toMatchObject({ status: 'pass', message: expect.stringContaining('Not page 2 or later of a list'), details: { isPaginated: false } });
    expect((await paginationOrphanedRule.run(page)).status).toBe('pass');
    expect(isPaginatedPage(page)).toBe(false);
  });

  it.each([
    ['/blog/page/3 to /blog', '/blog/page/3', `${O}/blog`, ''],
    ['/blog/Page/3/ to /blog/', '/blog/Page/3/', `${O}/blog/`, ''],
    ['/blog/sayfa/3 to /blog', '/blog/sayfa/3', `${O}/blog`, ''],
    ['/blog/página/3 to /blog', '/blog/p%C3%A1gina/3', `${O}/blog`, ''],
    ['/blog/3 to /blog', '/blog/3', `${O}/blog`, ''],
    ['/blog/3/ to /blog/', '/blog/3/', `${O}/blog/`, ''],
    ['/blog/3 to /blog, relative', '/blog/3', '/blog', ''],
    ['/blog/3 to /blog/1, with rel=prev', '/blog/3', `${O}/blog/1`, rel('prev', '/blog/2')],
    ['/blog/2 to another page, with rel=prev to /blog', '/blog/2', `${O}/news`, rel('prev', '/blog')],
    ['?page=3 to no parameter', '/list?page=3', `${O}/list`, ''],
    ['?p=3 to no parameter', '/list?p=3', `${O}/list`, ''],
    ['?page=3 of a list whose own path ends in a number', '/category/55?page=3', `${O}/category/55`, ''],
  ])('or its proof fails as before: %s', async (_, path, canonical, head) => {
    const result = await paginationCanonicalRule.run(shopPage(path, canonical, head));
    expect(result.status).toBe('fail');
    expect(result.message).toMatch(/^Paginated page [23] canonicalizes to page 1/);
  });

  it('is an id where the rel links page the list by a parameter, and the first page may name another address', async () => {
    const page = shopPage('/category/55', `${O}/category/shoes`, rel('next', '/category/55?page=2'));
    const result = await paginationCanonicalRule.run(page);
    expect(result.status).toBe('pass');
    expect(result.details?.pageNumber).toBeUndefined();
    // With a page before it, it is no first page
    expect((await paginationCanonicalRule.run(shopPage('/category/55?after=abc', `${O}/category/shoes`, rel('prev', '/category/55')))).status).toBe('warn');
  });


  it('keeps the other verdicts: page 3 naming page 2 warns, a page naming itself passes', async () => {
    expect((await paginationCanonicalRule.run(shopPage('/blog/3', `${O}/blog/2`, rel('prev', '/blog/2')))).status).toBe('warn');
    expect((await paginationCanonicalRule.run(shopPage('/list?page=3', `${O}/list?page=2`))).status).toBe('warn');
    expect((await paginationCanonicalRule.run(shopPage('/blog/3', `${O}/blog/3`, rel('prev', '/blog/2')))).status).toBe('pass');
  });

  it('is a reply where the path before it is numbered too, unless a tag or a parameter says it is a page', async () => {
    const reply = shopPage('/t/which-rose/107/2', `${O}/t/which-rose/107`);
    expect(readPagination(reply)).toBeUndefined();
    expect(isPaginatedPage(reply)).toBe(false);
    for (const rule of [paginationCanonicalRule, paginationOrphanedRule]) expect((await rule.run(reply)).status).toBe('pass');

    expect(readPagination(shopPage('/category/15/2', `${O}/category/15`, rel('prev', '/category/15')))?.pageNumber).toBe(2);
    expect(readPagination(shopPage('/category/15/page/2', `${O}/category/15`))?.pageNumber).toBe(2);
    expect(readPagination(shopPage('/category/15?page=2', `${O}/category/15`))?.pageNumber).toBe(2);
  });

  it('belongs to the URL that served the page, not to one that redirects to it', () => {
    const page = shopPage('/blog/3', `${O}/blog`, '', '/blog');
    expect(readPagination(page)).toBeUndefined();
    expect(isPaginatedPage(page)).toBe(false);
  });
});

describe('every check that asks for a paginated page reads one definition', () => {
  const series: Array<[string, ReturnType<typeof shopPage>, string]> = [
    ['/blog/page/3', shopPage('/blog/page/3', `${O}/blog/page/3`), '/page/N'],
    ['/blog/page/3?utm_source=x', shopPage('/blog/page/3?utm_source=x', `${O}/blog/page/3`), '/page/N'],
    ['/list?paged=3', shopPage('/list?paged=3', `${O}/list?paged=3`), '?paged=N'],
    ['/blog/3 whose canonical is /blog', shopPage('/blog/3', `${O}/blog`), '/N'],
  ];

  it.each(series)('%s', async (_, page, label) => {
    expect(readPagination(page)?.label).toBe(label);
    expect(isPaginatedPage(page)).toBe(true);
    expect(await paginationOrphanedRule.run(page)).toMatchObject({ status: 'warn', details: { matchedPattern: label } });
    const site = { entryUrl: `${O}/`, normalize: (url: string) => url, pages: new Map(), inboundLinksByUrl: new Map() } as unknown as SiteContext;
    expect(await paginationIsolatedRule.run({ ...page, site })).toMatchObject({ status: 'fail', details: { matchedPattern: label } });
    expect((await paginationCanonicalRule.run(page)).details?.isPaginated).toBe(true);
  });

  it('the first page, and a count of items, take part in the duplicate checks', () => {
    expect(isPaginatedPage(shopPage('/blog', `${O}/blog`, rel('next', '/blog/2')))).toBe(false);
    expect(isPaginatedPage(shopPage('/list?offset=0', `${O}/list?offset=0`))).toBe(false);
    expect(isPaginatedPage(shopPage('/list?offset=20&paged=2', `${O}/list?paged=2`))).toBe(true);
  });
});

describe('a number in the URL that folds no later page into the first', () => {
  const linking = (path: string, canonical: string, body: string, head = '') =>
    createTestContext(`<html><head><link rel="canonical" href="${O}${canonical}">${head}</head><body>${body}</body></html>`, { url: O + path });

  it.each([
    ['?page=1 of a list', '/list?page=1', '/list'],
    ['?Page=1 of a list', '/list?Page=1', '/list'],
    ['page 3 without its filter', '/list?color=red&page=3', '/list?page=3'],
    ['/page/3 without its filter', '/list/page/3?color=red', '/list/page/3'],
  ])('passes %s', async (_, path, canonical) => {
    expect((await paginationCanonicalRule.run(shopPage(path, O + canonical))).status).toBe('pass');
  });

  it('passes the first page of a filtered list', async () => {
    expect((await paginationCanonicalRule.run(shopPage('/list?color=red', `${O}/list`, rel('next', '/list?color=red&page=2')))).status).toBe('pass');
  });

  it('still warns on ?page=1 of a list that counts from 0', async () => {
    expect((await paginationCanonicalRule.run(linking('/list?page=1', '/list', '<a href="/list?page=0">1</a>'))).status).toBe('warn');
  });

  it('reads one product under the number of the list it was opened from as a product', async () => {
    const product = '<script type="application/ld+json">{"@type":"ProductGroup","name":"Case"}</script>';
    const page = linking('/shop/case?page=2&category=5', '/shop/case', '<h1>Case</h1>', product);
    expect((await paginationCanonicalRule.run(page)).status).toBe('pass');
    expect((await paginationOrphanedRule.run(page)).status).toBe('pass');
    // Its reviews, or its list, on several pages
    const paged = linking('/shop/case?page=2', '/shop/case', '<a href="/shop/case?page=3">3</a>', product);
    expect((await paginationCanonicalRule.run(paged)).status).toBe('fail');
    expect((await paginationOrphanedRule.run(paged)).status).toBe('warn');
    const list = linking('/shop/cases?page=2', '/shop/cases', '', '<script type="application/ld+json">[{"@type":"ItemList"},{"@type":"Product"}]</script>');
    expect((await paginationCanonicalRule.run(list)).status).toBe('fail');
  });

  it('takes ?p= for a page number only where another one is linked', async () => {
    expect((await paginationOrphanedRule.run(linking('/?p=17112&preview=true', '/2026/10/trip/', '<a href="/?p=17112&preview=true">Trip</a>'))).status).toBe('pass');
    expect((await paginationOrphanedRule.run(linking('/list?p=2', '/list?p=2', '<a href="/list?p=3">3</a>'))).status).toBe('warn');
  });

  it('asks for no links to ?page=1 when its canonical is the list', () => {
    const info = (canonical: string) => ({ statusCode: 200, canonical });
    const site = (path: string, canonical: string) =>
      ({ entryUrl: `${O}/`, normalize: (url: string) => url, pages: new Map([[O + path, info(O + canonical)]]), inboundLinksByUrl: new Map() }) as unknown as SiteContext;
    const run = (path: string, canonical: string) => paginationIsolatedRule.run({ ...shopPage(path, O + canonical), site: site(path, canonical) });
    expect(run('/list?page=1', '/list')).toMatchObject({ status: 'pass', details: { canonical: `${O}/list` } });
    expect(run('/list?page=2', '/list')).toMatchObject({ status: 'fail' });
    expect(run('/list?page=1', '/list?page=1')).toMatchObject({ status: 'fail' });
  });
});

describe('a list that counts its pages from 0', () => {
  const page = (links: string) =>
    createTestContext(`<html><head><title>News | Page 2</title><link rel="canonical" href="${O}/news"></head><body><nav>${links}</nav></body></html>`, { url: `${O}/news?page=1` });

  it('has its second page at ?page=1, as the numbers in the pager show', async () => {
    const result = await paginationCanonicalRule.run(page('<a href="?page=2">3</a> <a href="?page=3">4</a> <a href="?page=2">next</a>'));
    expect(result.status).toBe('warn');
  });

  it('is no list whose ?page=2 is written "2"', async () => {
    const result = await paginationCanonicalRule.run(page('<a href="?page=2">2</a> <a href="?page=3">3</a>'));
    expect(result.status).toBe('pass');
  });
});
