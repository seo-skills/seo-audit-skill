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

  it('is an id where the rel links page the list by a parameter: still said, without calling 55 a page', async () => {
    const page = shopPage('/category/55', `${O}/category/shoes`, rel('next', '/category/55?page=2'));
    const result = await paginationCanonicalRule.run(page);
    expect(result.status).toBe('warn');
    expect(result.details?.pageNumber).toBeUndefined();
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
