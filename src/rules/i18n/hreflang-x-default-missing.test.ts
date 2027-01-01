import { describe, expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import type { AuditContext, SitemapEntry } from '../../types.js';
import { hreflangXDefaultMissingRule as rule } from './hreflang-x-default-missing.js';

const tag = (code: string, path: string) => `<link rel="alternate" hreflang="${code}" href="https://example.com${path}">`;
const page = (tags: string, head = '') => `<html lang="en"><head><title>A page</title>${head}${tags}</head><body><h1>x</h1></body></html>`;
const run = async (context: AuditContext) => await rule.run(context);
const alone = (tags: string, more: Partial<AuditContext> = {}) => run(createTestContext(page(tags), more));

describe('i18n-hreflang-x-default-missing', () => {
  it('is advisory: it never moves a score', () => {
    expect(rule.advisory).toBe(true);
  });

  it('notes two languages without x-default on a page audited alone', async () => {
    const result = await alone(tag('en', '/') + tag('de', '/de'));
    expect(result.status).toBe('warn');
    expect(result.details).toMatchObject({ pagesWithout: 1, pages: ['https://example.com/'] });
  });

  it('says nothing where there is a fallback, in any case or place', async () => {
    const two = tag('en', '/') + tag('de', '/de');
    expect((await alone(two + tag('X-Default', '/'))).status).toBe('pass');
    expect((await alone(two, { headers: { link: '<https://example.com/>; rel="alternate"; hreflang="x-default"' } })).status).toBe('pass');
    const sitemapEntries = [{ url: 'https://example.com/', alternates: [{ hreflang: 'x-default', href: 'https://example.com/' }] }] as unknown as SitemapEntry[];
    expect((await alone(two, { sitemapEntries })).status).toBe('pass');
  });

  it.each([
    ['no hreflang', ''],
    ['one version', tag('en', '/')],
    ['the regions of one language', tag('en-US', '/') + tag('en-GB', '/uk') + tag('en', '/')],
    ['a region written as a language, which the address gives away', tag('eu', '/en-eu/a') + tag('en-us', '/en-us/a')],
    ['one language in folders written country first', tag('en', '/ca-en/') + tag('en-US', '/us-en/')],
    ['a country written as a language, beside that language', tag('be', '/nl-be/') + tag('nl', '/nl-nl/')],
    ['two languages at one address', tag('en', '/') + tag('de', '/')],
    ['a code that is no language', tag('en', '/') + tag('zz', '/zz')],
  ])('says nothing for %s', async (_, tags) => {
    expect((await alone(tags)).status).toBe('pass');
  });

  it.each([
    ['country first, at one country', tag('fr', '/ch-fr/') + tag('de', '/ch-de/')],
    ['country first, at one country with two languages of its own', tag('fr', '/ca-fr/') + tag('en', '/ca-en/')],
    ['folders that repeat the code', tag('de', '/de-de/') + tag('fr', '/fr-fr/')],
    ['a code that is no place', tag('en', '/de-en/') + tag('de', '/de-de/')],
  ])('notes two languages in folders written %s', async (_, tags) => {
    expect((await alone(tags)).status).toBe('warn');
  });

  it('says nothing for a noindex page audited alone, as in a crawl, unless the site is staging', async () => {
    const hidden = tag('en', '/') + tag('de', '/de') + '<meta name="robots" content="noindex">';
    expect((await alone(hidden)).status).toBe('pass');
    expect((await alone(hidden, { staging: true })).status).toBe('warn');
  });

  it('says it once in a crawl, on the start page, with the number of pages', async () => {
    const set = tag('en', '/') + tag('de', '/de');
    const { contexts } = await createTestSite([
      { url: 'https://example.com/', html: page(set) },
      { url: 'https://example.com/de', html: page(set) },
      { url: 'https://example.com/about', html: page(tag('en', '/about') + tag('de', '/de/about') + tag('x-default', '/about')) },
      { url: 'https://example.com/plain', html: page('') },
      { url: 'https://example.com/hidden', html: page(set, '<meta name="robots" content="noindex">') },
      { url: 'https://example.com/gone', html: page(set), statusCode: 404 },
    ]);
    const results = await Promise.all([...contexts.values()].map(run));
    expect(results.map((r) => r.status)).toEqual(['warn', 'pass', 'pass', 'pass', 'pass', 'pass']);
    expect(results[0]!.message).toContain('2 of the 3 crawled pages');
    expect(results[0]!.details).toMatchObject({ pagesWithout: 2, pagesWithVersions: 3, pages: ['https://example.com/', 'https://example.com/de'] });
    expect(results[1]!.message).toContain('the finding is on https://example.com/');
  });

  it('says it on the first page by address when the start page has no part in it', async () => {
    const set = tag('en', '/b') + tag('de', '/de/b');
    const { contexts } = await createTestSite([
      { url: 'https://example.com/', html: page('') },
      { url: 'https://example.com/de/b', html: page(set) },
      { url: 'https://example.com/b', html: page(set) },
    ]);
    const warned = [];
    for (const [url, context] of contexts) if ((await run(context)).status === 'warn') warned.push(url);
    expect(warned).toEqual(['https://example.com/b']);
    expect((await run(contexts.get('https://example.com/b')!)).message).toMatch(/^All 2 crawled pages that list /);
  });
});
