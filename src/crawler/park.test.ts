/**
 * Parked pages (park.ts): the HTML kept gzipped, the documents parsed again
 * on demand. Every rule must read a parked page exactly as it read the page
 * the fetch built, so one test runs all categories on every HTML
 * fixture the rule tests use, plain and parked, and compares the results.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import * as cheerio from 'cheerio';
import { readFileSync, readdirSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createAuditContext } from './fetcher.js';
import { buildSitePageInfo } from './site-page-info.js';
import {
  parkPage,
  openPage,
  releasePage,
  isParked,
  holdsDocument,
  parkedBytes,
  parkCounters,
  resetParkCounters,
} from './park.js';
import { Auditor } from '../audit/auditor.js';
import { UrlService } from '../net/url-service.js';
import type { AuditContext, CategoryResult } from '../types.js';

await import('../rules/loader.js');

const PAGE = 'https://example.com/';

function contextFor(html: string, url = PAGE, headers: Record<string, string> = { 'content-type': 'text/html' }): AuditContext {
  return createAuditContext(url, { html, $: cheerio.load(html), headers, statusCode: 200, responseTime: 120 }, {});
}

beforeEach(() => resetParkCounters());

describe('parkPage', () => {
  const html = '<!doctype html><html lang="tr"><head><title>Çay ve şeker — 日本語</title></head><body><h1>Merhaba</h1><p>😀 text</p></body></html>';

  it('keeps the HTML and gives the same document back', () => {
    const context = contextFor(html);
    parkPage(context);
    expect(isParked(context)).toBe(true);
    expect(holdsDocument(context)).toBe(false);
    expect(context.html).toBe(html);
    expect(context.$('title').text()).toBe('Çay ve şeker — 日本語');
    expect(holdsDocument(context)).toBe(true);
    expect(parkedBytes(context)).toBeGreaterThan(0);
  });

  it('parses once until released, and counts a parse outside an open page', () => {
    const context = contextFor(html);
    parkPage(context);
    const first = context.$;
    expect(context.$).toBe(first);
    expect(parkCounters()).toEqual({ parses: 1, outsideWindow: 1 });
    releasePage(context);
    expect(holdsDocument(context)).toBe(false);
    openPage(context);
    expect(context.$).not.toBe(first);
    expect(context.$('h1').text()).toBe('Merhaba');
    releasePage(context);
    expect(parkCounters()).toEqual({ parses: 2, outsideWindow: 1 });
  });

  it('carries a lone surrogate through unchanged', () => {
    const odd = `<html><body><p>a\uD800b</p></body></html>`;
    const context = contextFor(odd);
    parkPage(context);
    expect(context.html).toBe(odd);
  });

  it('parks the rendered document beside the fetched one, and leaves it absent when there was none', () => {
    const rendered = '<html><body><h1>Rendered</h1></body></html>';
    const withRender = contextFor(html);
    withRender.renderedHtml = rendered;
    withRender.rendered$ = cheerio.load(rendered);
    parkPage(withRender);
    releasePage(withRender);
    expect(withRender.renderedHtml).toBe(rendered);
    expect(withRender.rendered$!('h1').text()).toBe('Rendered');

    const without = contextFor(html);
    parkPage(without);
    expect(without.renderedHtml).toBeUndefined();
    expect(without.rendered$).toBeUndefined();
    expect('renderedHtml' in without).toBe(false);
  });

  it('reads back what a writer assigns', () => {
    const context = contextFor(html);
    parkPage(context);
    context.html = '<p>replaced</p>';
    expect(context.html).toBe('<p>replaced</p>');
    releasePage(context);
    expect(context.html).toBe('<p>replaced</p>');
  });

  it('parks the lists read from the document, and gives equal ones back', () => {
    const rows = Array.from(
      { length: 40 },
      (_, i) =>
        `<a href="/p/${i}?a=1&amp;b=ş">Link ${i} 😀</a><a href="javascript:void(${i})">js</a><a href="mailto:a${i}@example.com">m</a>` +
        `<img src="/i/${i}.png"${i % 2 ? ' alt="x" width="10"' : ''}><figure><img src="/f/${i}.png"><figcaption>C ${i}</figcaption></figure>` +
        `<svg viewBox="0 0 1 1"><path d="M${i} 0"/></svg><picture><source type="image/webp" srcset="/w.webp"><img src="/w.png"></picture>`
    ).join('');
    const page = `<html><body>${rows}</body></html>`;
    const LISTS = ['links', 'images', 'invalidLinks', 'specialLinks', 'figures', 'inlineSvgs', 'pictureElements'] as const;
    const plain = contextFor(page);
    for (const keepOpen of [false, true]) {
      const context = contextFor(page);
      parkPage(context, { keepOpen });
      for (const key of LISTS) {
        expect(plain[key].length).toBeGreaterThanOrEqual(40);
        expect(context[key]).toEqual(plain[key]);
      }
      releasePage(context);
      for (const key of LISTS) {
        expect(typeof Object.getOwnPropertyDescriptor(context, key)?.get).toBe('function');
        expect(context[key]).toEqual(plain[key]);
      }
      openPage(context);
      const held = context.links;
      expect(context.links).toBe(held);
      releasePage(context);
      context.links = [];
      expect(context.links).toEqual([]);
    }
  });

  it('leaves a short list as it is', () => {
    const context = contextFor('<html><body><a href="/a">A</a></body></html>');
    const { links } = context;
    parkPage(context);
    releasePage(context);
    expect(context.links).toBe(links);
  });

  it('keeps a 400 KB page in a small part of its size', () => {
    const big = `<html><body>${'<p>Sayfa içeriği, тест, 日本語のテキスト. </p>'.repeat(9000)}</body></html>`;
    const context = contextFor(big);
    parkPage(context);
    expect(parkedBytes(context)).toBeLessThan(big.length / 10);
  });
});

/** Every string literal in the rule tests that holds markup, `${…}` filled with a placeholder */
function ruleFixturePages(): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith('.test.ts')) files.push(path);
    }
  };
  walk(join(import.meta.dirname, '..', 'rules'));
  const pages = new Set<string>();
  const literal = /`((?:[^`\\]|\\[\s\S])*)`|'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g;
  for (const file of files.sort()) {
    for (const match of readFileSync(file, 'utf8').matchAll(literal)) {
      const text = match[1] ?? match[2] ?? match[3];
      if (text.length < 12 || !/<[a-zA-Z!]/.test(text)) continue;
      pages.add(text.replace(/\$\{[^{}]*\}/g, 'x').replace(/\\n/g, '\n').replace(/\\(['"`\\])/g, '$1'));
    }
  }
  return [...pages];
}

describe('every rule reads a parked page as it read the fetched one', () => {
  beforeAll(() => {
    vi.stubGlobal('fetch', vi.fn(async (_input: unknown, init?: RequestInit) => new Response(init?.method === 'HEAD' ? null : 'not found', { status: 404 })));
  });
  afterAll(() => vi.unstubAllGlobals());

  it('on all rule fixture pages', async () => {
    const pages = ruleFixturePages();
    expect(pages.length).toBeGreaterThan(500);
    const auditor = new Auditor({ measureCwv: false });
    const urls = new UrlService({ siteUrl: PAGE });
    const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'max-age=60' };
    const differing: string[] = [];
    let results = 0;
    for (const html of pages) {
      const plain = contextFor(html, PAGE, headers);
      const parked = contextFor(html, PAGE, headers);
      for (const context of [plain, parked]) {
        context.urls = urls;
        context.now = Date.UTC(2026, 11, 1);
      }
      // What the crawl reads from a page before it parks it
      buildSitePageInfo({ url: PAGE, context: parked }, false);
      parkPage(parked);
      const expected: CategoryResult[] = await auditor.runAllCategories(plain);
      openPage(parked);
      const actual = await auditor.runAllCategories(parked);
      releasePage(parked);
      if (JSON.stringify(actual) !== JSON.stringify(expected)) differing.push(html.slice(0, 120));
      results += expected.reduce((n, category) => n + category.results.length, 0);
    }
    // Every rule ran on every page: a run that judged nothing compares nothing
    expect(results).toBeGreaterThan(pages.length * 300);
    expect(differing).toEqual([]);
    expect(parkCounters().outsideWindow).toBe(0);
  }, 600_000);
});

const SITE = 'https://park.test/';
const sitePage = (title: string) =>
  `<!doctype html><html lang="en"><head><title>${title} page of the parked site</title></head><body><h1>${title}</h1>` +
  `<p>${'Words about this page, and more words. '.repeat(30)}</p><a href="/">Home</a> <a href="/about">About</a> <a href="/contact">Contact</a></body></html>`;

/** Three pages linking each other; robots.txt allows all; everything else is a 404 */
function siteFetch() {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = (text: string | null, status: number, type: string) =>
      new Response(init?.method === 'HEAD' ? null : text, { status, headers: { 'content-type': type } });
    const titles: Record<string, string> = { [SITE]: 'Home', [`${SITE}about`]: 'About', [`${SITE}contact`]: 'Contact' };
    if (titles[url]) return body(sitePage(titles[url]), 200, 'text/html; charset=utf-8');
    if (url === `${SITE}robots.txt`) return body('User-agent: *\nAllow: /\n', 200, 'text/plain');
    return body(null, 404, 'text/plain');
  });
}

describe('a crawl keeps no parsed document once it is scored', () => {
  let home: string;
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'seomator-park-'));
    process.env['SEOMATOR_HOME'] = home;
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));
  beforeEach(() => vi.stubGlobal('fetch', siteFetch()));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('parses each page once, inside scoring, and releases it', async () => {
    const { Crawler } = await import('./crawler.js');
    const crawl = vi.spyOn(Crawler.prototype, 'crawl');
    const result = await new Auditor({ measureCwv: false }).auditWithCrawl(SITE, 3, 2);
    const pages = await crawl.mock.results[0].value;
    const scored = pages.filter((page: { error?: string }) => !page.error);

    expect(scored.length).toBe(3);
    expect(result.crawledPages).toBe(3);
    for (const page of scored) {
      expect(isParked(page.context)).toBe(true);
      expect(holdsDocument(page.context)).toBe(false);
    }
    expect(parkCounters()).toEqual({ parses: 3, outsideWindow: 0 });

    // A reader after the run (a caller holding the pages) still gets each
    // page whole: decoded and parsed again, and counted as outside scoring
    const titles: Record<string, string> = { [SITE]: 'Home', [`${SITE}about`]: 'About', [`${SITE}contact`]: 'Contact' };
    for (const page of scored) {
      expect(page.context.html).toBe(sitePage(titles[page.url]));
      expect(page.context.$('h1').text()).toBe(titles[page.url]);
      expect(holdsDocument(page.context)).toBe(true);
      releasePage(page.context);
      expect(holdsDocument(page.context)).toBe(false);
    }
    expect(parkCounters()).toEqual({ parses: 6, outsideWindow: 3 });
  }, 60_000);

  it('opens no document of a URL that redirects, which the page it leads to speaks for', async () => {
    const site = siteFetch();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (/\/old-\d$/.test(url)) return new Response(null, { status: 301, headers: { location: `${SITE}about` } });
      if (url !== `${SITE}contact`) return site(input, init);
      const links = '<a href="/old-1">One</a> <a href="/old-2">Two</a></body>';
      return new Response(init?.method === 'HEAD' ? null : sitePage('Contact').replace('</body>', links), { headers: { 'content-type': 'text/html' } });
    }));
    const { Crawler } = await import('./crawler.js');
    const crawl = vi.spyOn(Crawler.prototype, 'crawl');
    await new Auditor({ measureCwv: false }).auditWithCrawl(SITE, 10, 1);
    const pages: Array<{ url: string; context: AuditContext }> = await crawl.mock.results[0].value;

    expect(pages.filter(({ url }) => url.includes('/old-'))).toHaveLength(2);
    expect(pages.filter(({ context }) => holdsDocument(context)).map(({ url }) => url)).toEqual([]);
    expect(parkCounters().outsideWindow).toBe(0);
  }, 60_000);
});
