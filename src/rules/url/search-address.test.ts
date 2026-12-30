import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { lengthRule } from './length.js';
import { parametersRule } from './parameters.js';
import { slugKeywordsRule } from './slug-keywords.js';
import { uppercaseRule } from './uppercase.js';

const SHOP = 'https://www.kitapyurdu.com';
const FILTERED = `${SHOP}/index.php?route=product/list&list_id=1936&sort=purchased_365&order=desc&limit=100&filter_in_stock=1`;
const page = (url: string, { canonical, robots, links = [] }: { canonical?: string; robots?: string; links?: string[] } = {}) =>
  createTestContext(
    `<html><head>${canonical ? `<link rel="canonical" href="${canonical}">` : ''}${robots ? `<meta name="robots" content="${robots}">` : ''}</head><body></body></html>`,
    { url, links: links.map((href) => ({ href, text: 'x', isInternal: true })) as never }
  );
const RULES = [lengthRule, parametersRule, slugKeywordsRule];

describe('URL rules judge the address a search result shows', () => {
  it('reads the canonical of a filtered list (kitapyurdu.com)', async () => {
    for (const rule of RULES) {
      const result = await rule.run(page(FILTERED, { canonical: '/kategori/dergi-bilim-dergileri/1141.html' }));
      expect([rule.id, result.status]).toEqual([rule.id, 'pass']);
      expect(result.details?.canonicalUrl).toBe(`${SHOP}/kategori/dergi-bilim-dergileri/1141.html`);
    }
    const category = await slugKeywordsRule.run(page(`${SHOP}/index.php?route=product/category`, { canonical: `${SHOP}/kategoriler`, robots: 'noarchive' }));
    expect(category.status).toBe('pass');
  });

  it('keeps the measurements of the URL itself', async () => {
    const context = page(FILTERED, { canonical: '/liste' });
    expect((await lengthRule.run(context)).details).toMatchObject({ length: FILTERED.length, canonicalLength: `${SHOP}/liste`.length });
    expect((await parametersRule.run(context)).details).toMatchObject({ parameterCount: 6, canonicalParameterCount: 0 });
  });

  it('asks nothing of a noindex page, but still names its malformed links', async () => {
    for (const rule of RULES) {
      expect([rule.id, (await rule.run(page(FILTERED, { robots: 'noindex,nofollow' }))).status]).toEqual([rule.id, 'not-measured']);
    }
    const broken = await parametersRule.run(page(FILTERED, { robots: 'noindex', links: [`${SHOP}/a?x=1&x=2`] }));
    expect(broken.status).toBe('warn');
    expect(broken.message).toContain('repeats the parameter (x)');
  });

  it('still reports the same address without a canonical, with its own, or with one on another site', async () => {
    for (const canonical of [undefined, FILTERED.replaceAll('&', '&amp;'), 'https://other.example/a']) {
      expect((await lengthRule.run(page(FILTERED, { canonical }))).status).toBe('warn');
      expect((await parametersRule.run(page(FILTERED, { canonical }))).status).toBe('fail');
      expect((await slugKeywordsRule.run(page(FILTERED, { canonical }))).status).toBe('fail');
    }
    const long = await parametersRule.run(page(`${SHOP}/a`, { canonical: `${SHOP}/a?b=1&c=2&d=3` }));
    expect(long.message).toBe('Canonical URL has 3 query parameters: b, c, d');
  });
});

describe('url-uppercase reads a language folder as a code', () => {
  it.each(['/en-US/about/', '/pt_BR/', '/zh-Hant/docs', '/docs/zh-Hans-CN/intro'])('passes %s', async (path) => {
    expect((await uppercaseRule.run(page(`https://www.mozilla.org${path}`))).status).toBe('pass');
  });

  it('still reports other capitals, and keeps the folder in the suggestion', async () => {
    const result = await uppercaseRule.run(page('https://www.mozilla.org/en-US/About/'));
    expect(result.status).toBe('warn');
    expect(result.details).toMatchObject({ uppercaseCount: 1, fix: 'Change URL to lowercase: /en-US/about/' });
    for (const path of ['/EN-US/', '/EN/', '/Us/', '/xx-US/', '/data/GIS']) expect((await uppercaseRule.run(page(`https://a.example${path}`))).status).toBe('warn');
  });
});
