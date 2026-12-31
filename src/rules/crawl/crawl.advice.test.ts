/** What the crawl rules advise where the obvious advice would be wrong */
import { describe, expect, it } from 'vitest';
import type { AuditContext } from '../../types.js';
import { createTestContext, createTestSite, type TestPage } from '../../testing/test-context.js';
import { hreflangReciprocityRule } from './hreflang-reciprocity.js';
import { indexableNotInSitemapRule } from './indexable-not-in-sitemap.js';
import { sitemapInRobotstxtRule } from './sitemap-in-robotstxt.js';

const O = 'https://shop.test';

describe('crawl-hreflang-reciprocity: a target that redirects', () => {
  const alternates = (codes: Record<string, string>) => `<html lang="en"><head>${Object.entries(codes).map(([code, path]) => `<link rel="alternate" hreflang="${code}" href="${O}${path}">`).join('')}</head></html>`;
  const judge = async (codes: Record<string, string>, others: TestPage[]) => {
    const { contexts } = await createTestSite([{ url: `${O}/en/oil`, html: alternates({ en: '/en/oil', ...codes }) }, ...others]);
    return hreflangReciprocityRule.run(contexts.get(`${O}/en/oil`)!);
  };
  const moved: TestPage = { url: `${O}/de/oil`, html: '<html lang="de"></html>', redirectsTo: `${O}/de` };
  const silent: TestPage = { url: `${O}/fr/oil`, html: '<html lang="fr"></html>' };
  const ADD = /add reciprocal hreflang/i;

  it('asks to correct the tag on this page', async () => {
    const result = await judge({ de: '/de/oil' }, [moved]);
    expect(result).toMatchObject({ status: 'warn', details: { missingReturn: [{ code: 'de', target: `${O}/de/oil`, redirectsTo: `${O}/de` }] } });
    expect(result.details!.recommendation).toContain(`${O}/de/oil redirects to ${O}/de`);
    expect(result.details!.recommendation).not.toMatch(ADD);
  });

  it('asks for a return tag where the target does not redirect', async () => {
    const result = await judge({ fr: '/fr/oil' }, [silent]);
    expect(result).toMatchObject({ status: 'warn', details: { recommendation: 'Add reciprocal hreflang annotations on the target pages pointing back at this URL.' } });
    expect((result.details!.missingReturn as object[])[0]).not.toHaveProperty('redirectsTo');
  });

  it('gives both where there are both', async () => {
    const { details } = await judge({ de: '/de/oil', fr: '/fr/oil' }, [moved, silent]);
    expect(details!.recommendation).toMatch(ADD);
    expect(details!.recommendation).toContain('Correct the annotation on this page');
  });

  it('passes a target that redirects to a page with a return tag', async () => {
    expect((await judge({ de: '/de/oil' }, [{ ...moved, html: alternates({ en: '/en/oil', de: '/de' }) }])).status).toBe('pass');
  });
});

describe('crawl-sitemap-in-robotstxt: a site without a sitemap', () => {
  const judge = (over: Partial<AuditContext>) => sitemapInRobotstxtRule.run(createTestContext('', { url: `${O}/`, robotsTxtContent: 'User-agent: *\nDisallow:', ...over }));
  const gap = (more: object) => [{ kind: 'fetch-failed', url: `${O}/sitemap.xml`, ...more }] as AuditContext['sitemapGaps'];
  const NONE = 'No sitemap was found either: create one first';

  it.each([
    ['answers 404', gap({ status: 404 })],
    ['is a web page', gap({ kind: 'invalid' })],
  ])('asks for a sitemap first where /sitemap.xml %s', async (_what, sitemapGaps) => {
    expect(await judge({ sitemapUrls: [], sitemapGaps })).toMatchObject({
      status: 'warn',
      message: 'robots.txt does not reference a sitemap',
      details: { recommendation: expect.stringContaining(NONE) },
    });
  });

  it.each<[string, Partial<AuditContext>]>([
    ['there is one', { sitemapUrls: [`${O}/`], sitemapGaps: [], sitemapContent: '<urlset></urlset>' }],
    ['there is one that lists nothing', { sitemapUrls: [], sitemapGaps: [], sitemapContent: '<urlset></urlset>' }],
    ['it gave no answer', { sitemapUrls: [], sitemapGaps: gap({}) }],
    ['the server failed', { sitemapUrls: [], sitemapGaps: gap({ status: 503 }) }],
    ['the request was refused', { sitemapUrls: [], sitemapGaps: gap({ status: 403 }) }],
    ['nobody looked', {}],
  ])('does not say that there is none where %s', async (_what, over) => {
    expect(await judge(over)).toMatchObject({ status: 'warn', details: { recommendation: expect.stringMatching(/^Add a Sitemap: directive/) } });
  });
});

describe('crawl-indexable-not-in-sitemap: a page that should not be listed', () => {
  const judge = async (url: string, pages: TestPage[]) => {
    const { contexts } = await createTestSite([{ url: `${O}/about`, html: '<p>About the shop</p>' }, ...pages]);
    return indexableNotInSitemapRule.run({ ...contexts.get(url)!, sitemapUrls: [`${O}/about`], sitemapComplete: true });
  };

  it('names the other address of the same content', async () => {
    const html = `<html><body><h1>Shop</h1><p>${'Lamps and chairs for every room. '.repeat(30)}</p></body></html>`;
    const result = await judge(`${O}/index`, [{ url: `${O}/`, html }, { url: `${O}/index`, html }]);
    expect(result).toMatchObject({ status: 'warn', details: { sameContentAt: [`${O}/`], recommendation: expect.stringMatching(/same content is at https:\/\/shop\.test\/: choose one address/) } });
  });

  it('asks to list a page of its own', async () => {
    const result = await judge(`${O}/lamps`, [{ url: `${O}/lamps`, html: '<p>Lamps</p>' }]);
    expect(result).toMatchObject({ status: 'warn', details: { recommendation: 'Add the page to the XML sitemap, or noindex it if it should not be found.' } });
    expect(result.details).not.toHaveProperty('sameContentAt');
  });

  it('leaves out a page of a Webflow list, and nothing beside it', async () => {
    const at = (query: string) => ({ url: `${O}/lamps?${query}`, html: '<p>Lamps</p>' });
    expect(await judge(at('abcd1234_page=2').url, [at('abcd1234_page=2')])).toMatchObject({ status: 'not-measured', reason: 'not-compared' });
    for (const query of ['abcd1234_page=2&colour=x', 'front_page=2']) expect((await judge(at(query).url, [at(query)])).status).toBe('warn');
  });
});
