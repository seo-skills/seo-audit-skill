/** A page is left to the page its canonical names only where a search engine can show that one */
import { describe, expect, it } from 'vitest';
import { askCanonicalTargets } from '../audit/request-checks.js';
import type { UrlService } from '../net/url-service.js';
import { canonicalOfAnotherPage } from '../pages/shown-instead.js';
import { createTestSite, type TestPage } from '../testing/test-context.js';
import type { SitePageInfo, UrlInfo } from '../types.js';

const ORIGIN = 'https://www.example.com';
const COPY = `${ORIGIN}/lamps/print`;
const TARGET = `${ORIGIN}/all-lamps`;
const html = (canonical = '', rest = '') => `<html lang="en"><head>${canonical && `<link rel="canonical" href="${canonical}">`}${rest}</head><body><h1>Lamps</h1></body></html>`;

/** What the copy's canonical is taken for, in a crawl of the copy, the home page and `pages` */
async function named(pages: TestPage[], edit: Partial<SitePageInfo> = {}, canonical = TARGET, context = {}): Promise<string | undefined> {
  const { site, contexts } = await createTestSite([{ url: `${ORIGIN}/`, html: html(`${ORIGIN}/`) }, { url: COPY, html: html(canonical) }, ...pages]);
  const target = site.pages!.get(site.normalize(TARGET));
  if (target) Object.assign(target, edit);
  return canonicalOfAnotherPage(Object.assign(contexts.get(COPY)!, context));
}

describe('a canonical whose target the crawl read', () => {
  it('counts where the target is a page', async () => {
    expect(await named([{ url: TARGET, html: html(TARGET) }])).toBe(TARGET);
    expect(await named([{ url: TARGET, html: html(), redirectsTo: `${ORIGIN}/guide/all-lamps` }])).toBe(TARGET);
  });

  it.each([404, 410, 500, 503])('does not where the target answers %i', async (statusCode) => {
    expect(await named([{ url: TARGET, html: html(), statusCode }])).toBeUndefined();
  });

  it('does not where the target is kept out of search, is closed to crawlers or leads round in a loop', async () => {
    expect(await named([{ url: TARGET, html: html('', '<meta name="robots" content="noindex">') }])).toBeUndefined();
    expect(await named([{ url: TARGET, html: html() }], { disallowed: true })).toBeUndefined();
    expect(await named([{ url: TARGET, html: html() }], { redirectLoop: true, statusCode: 301 })).toBeUndefined();
  });

  it('does not where its redirects end at such a page, or back at this one', async () => {
    const gone = `${ORIGIN}/guide/all-lamps`;
    expect(await named([{ url: TARGET, html: html(), redirectsTo: gone, statusCode: 404 }, { url: gone, html: html(), statusCode: 404 }])).toBeUndefined();
    // A page that names itself: the crawl has no one canonical for all
    const other = { url: `${ORIGIN}/other`, html: html(`${ORIGIN}/other`) };
    expect(await named([other, { url: TARGET, html: html(TARGET), redirectsTo: COPY }])).toBeUndefined();
    expect(await named([other, { url: TARGET, html: html(), redirectsTo: `${ORIGIN}/` }])).toBeUndefined();
  });

  it.each([401, 403, 429])('still counts where the server turned the crawl down with %i', async (statusCode) => {
    expect(await named([{ url: TARGET, html: html(), statusCode }])).toBe(TARGET);
  });

  it('still counts where bot protection answered, or nothing did', async () => {
    expect(await named([{ url: TARGET, html: html() }], { botProtected: true, noindex: true })).toBe(TARGET);
    expect(await named([{ url: TARGET, html: html(), statusCode: 503 }], { rateLimited: true })).toBe(TARGET);
    expect(await named([{ url: TARGET, html: html() }], { statusCode: 0 })).toBe(TARGET);
  });

  it('asks nothing of a staging site that is closed on purpose', async () => {
    expect(await named([{ url: TARGET, html: html() }], { noindex: true, disallowed: true }, TARGET, { staging: true })).toBe(TARGET);
    expect(await named([{ url: TARGET, html: html(), statusCode: 404 }], {}, TARGET, { staging: true })).toBeUndefined();
  });
});

describe('a canonical whose target the crawl did not read', () => {
  it('is taken at its word', async () => {
    expect(await named([])).toBe(TARGET);
  });

  it('is judged by robots.txt, which closes an address nobody read', async () => {
    const robotsTxt = { url: `${ORIGIN}/robots.txt`, origin: ORIGIN, status: 200, outcome: 'ok', content: 'User-agent: *\nDisallow: /all-' };
    expect(await named([], {}, TARGET, { robotsTxt })).toBeUndefined();
    expect(await named([], {}, `${ORIGIN}/other-lamps`, { robotsTxt })).toBe(`${ORIGIN}/other-lamps`);
  });

  /** The same after the run asked the address, which answered as `answers` says */
  async function asked(answers: Record<string, Partial<UrlInfo>>, canonical = TARGET, pages: TestPage[] = []) {
    const { site, contexts } = await createTestSite([{ url: `${ORIGIN}/`, html: html(`${ORIGIN}/`) }, { url: COPY, html: html(canonical) }, ...pages]);
    const urls = { get: async (url: string) => ({ url, status: 0, headers: {}, ...answers[url] }) } as unknown as UrlService;
    await askCanonicalTargets(urls, [...contexts.values()], { willRun: () => true });
    return { site, canonical: canonicalOfAnotherPage(contexts.get(COPY)!) };
  }

  it('is judged by what it answered', async () => {
    expect((await asked({ [TARGET]: { status: 200 } })).canonical).toBe(TARGET);
    expect((await asked({ [TARGET]: { status: 404 } })).canonical).toBeUndefined();
    expect((await asked({ [TARGET]: { status: 500 } })).canonical).toBeUndefined();
    expect((await asked({ [TARGET]: { status: 200, headers: { 'x-robots-tag': 'noindex' } } })).canonical).toBeUndefined();
    expect((await asked({ [TARGET]: { status: 301, location: `${ORIGIN}/moved` }, [`${ORIGIN}/moved`]: { status: 410 } })).canonical).toBeUndefined();
  });

  it('is no other page where it was asked and led back to this one', async () => {
    expect((await asked({ [TARGET]: { status: 301, location: COPY } })).canonical).toBeUndefined();
  });

  it('is lost where it was asked and led to a page the crawl found dead', async () => {
    const gone = { url: `${ORIGIN}/gone`, html: html(), statusCode: 404 };
    expect((await asked({ [TARGET]: { status: 301, location: gone.url } }, TARGET, [gone])).canonical).toBeUndefined();
    expect((await asked({ [TARGET]: { status: 301, location: gone.url } }, TARGET, [{ ...gone, statusCode: 200 }])).canonical).toBe(TARGET);
  });

  it('is lost with a host that does not exist, and not with one that is silent or refuses', async () => {
    const mistyped = 'https://www.example.comm/all-lamps';
    expect((await asked({ [mistyped]: { status: 0, failure: 'dns' } }, mistyped)).canonical).toBeUndefined();
    expect((await asked({ [TARGET]: { status: 0, failure: 'timeout' } })).canonical).toBe(TARGET);
    for (const status of [401, 403, 405, 429]) expect((await asked({ [TARGET]: { status } })).canonical, String(status)).toBe(TARGET);
    expect((await asked({ [TARGET]: { status: 503, rateLimited: true } })).canonical).toBe(TARGET);
  });

  it('leaves where a canonical leads unknown when the last step gave no answer', async () => {
    for (const silent of [{ status: 0, failure: 'timeout' }, { status: 503, rateLimited: true }] as const) {
      const { site } = await asked({ [TARGET]: silent });
      expect(site.canonicalEnds?.size).toBe(0);
    }
  });
});

describe('one canonical on every page', () => {
  const crawl = async (pages: Record<string, string>) => {
    const { contexts } = await createTestSite(Object.entries(pages).map(([path, canonical]) => ({ url: `${ORIGIN}${path}`, html: html(canonical && `${ORIGIN}${canonical}`) })));
    return Object.fromEntries([...contexts].map(([url, context]) => [new URL(url).pathname + new URL(url).search, canonicalOfAnotherPage(context) !== undefined]));
  };

  it('is a mistake of the template when the homepage has it too', async () => {
    expect(await crawl({ '/': '/start-page', '/a': '/start-page', '/b': '/start-page', '/start-page': '/start-page' })).toEqual({ '/': false, '/a': false, '/b': false, '/start-page': false });
  });

  it('is none when one page names another or none', async () => {
    expect(await crawl({ '/': '/start-page', '/a': '/start-page', '/b': '/b' })).toMatchObject({ '/a': true });
    expect(await crawl({ '/': '/start-page', '/a': '/start-page', '/b': '' })).toMatchObject({ '/a': true });
  });

  it('is none for the variants of one product, with or without a homepage that names itself', async () => {
    expect(await crawl({ '/lamp?c=red': '/lamp', '/lamp-green': '/lamp', '/lamp-blue': '/lamp' })).toMatchObject({ '/lamp-green': true, '/lamp-blue': true });
    expect(await crawl({ '/': '/', '/lamp-green': '/lamp', '/lamp-blue': '/lamp' })).toMatchObject({ '/lamp-green': true });
    expect(await crawl({ '/': '/lamp', '/lamp': '/lamp' })).toMatchObject({ '/': true });
  });
});
