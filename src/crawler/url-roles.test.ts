/**
 * The URLs a page has: the one requested, the one that served it after
 * redirects, and the one its relative references resolve against. Plus the
 * credential stripping every URL shown or stored goes through.
 */
import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import { baseUrlOf, finalUrlOf, redactUserinfo, redactUserinfoDeep, stripUserinfo } from './url-filter.js';
import { createAuditContext, documentBaseUrl, type FetchResult } from './fetcher.js';
import { createTestContext } from '../testing/test-context.js';
import { canonicalLoopRule } from '../rules/core/canonical-loop.js';
import { hreflangRule } from '../rules/i18n/hreflang.js';
import { ogUrlCanonicalRule } from '../rules/social/og-url-canonical.js';
import { httpsRule } from '../rules/security/https.js';
import { sitemapDomainRule } from '../rules/crawl/sitemap-domain.js';
import { agentsMdRule } from '../rules/geo/agents-md.js';
import { siteOriginOf, type RobotsSnapshot } from './robots.js';
import { coverageLine } from '../reporters/coverage-line.js';
import type { AuditCoverage, AuditResult } from '../types.js';

function fetched(html: string, finalUrl?: string): FetchResult {
  return { html, $: cheerio.load(html), headers: {}, statusCode: 200, responseTime: 10, ...(finalUrl && { finalUrl }) } as FetchResult;
}

describe('a page context keeps each URL in its role', () => {
  it('keeps the requested URL, records the final one, and resolves links against <base href>', () => {
    const html = '<html><head><base href="/docs/"></head><body><a href="guide">g</a><a href="https://other.example/x">o</a></body></html>';
    const context = createAuditContext('https://example.com/start', fetched(html, 'https://www.example.com/landing'));
    expect(context.url).toBe('https://example.com/start');
    expect(finalUrlOf(context)).toBe('https://www.example.com/landing');
    expect(baseUrlOf(context)).toBe('https://www.example.com/docs/');
    expect(context.links.map((l) => [l.href, l.isInternal])).toEqual([
      ['https://www.example.com/docs/guide', true],
      ['https://other.example/x', false],
    ]);
  });

  it('falls back to the requested URL when nothing redirected', () => {
    const context = createAuditContext('https://example.com/', fetched('<a href="a">a</a>'));
    expect(context.finalUrl).toBeUndefined();
    expect(context.baseUrl).toBeUndefined();
    expect(finalUrlOf(context)).toBe('https://example.com/');
    expect(baseUrlOf(context)).toBe('https://example.com/');
  });

  it('resolves relative links against the final URL after a redirect into another directory', () => {
    const context = createAuditContext('https://example.com/old/page', fetched('<a href="next">n</a><a href="../up">u</a>', 'https://example.com/new/section/page'));
    expect(context.links.map((l) => l.href)).toEqual([
      'https://example.com/new/section/next',
      'https://example.com/new/up',
    ]);
  });

  it('keeps links external when <base href> names another origin', () => {
    const html = '<base href="https://cdn.example.net/assets/"><a href="file">f</a><a href="/about">a</a><a href="https://example.com/x">x</a>';
    const context = createAuditContext('https://example.com/', fetched(html));
    expect(context.links.map((l) => [l.href, l.isInternal])).toEqual([
      ['https://cdn.example.net/assets/file', false],
      ['https://cdn.example.net/about', false],
      ['https://example.com/x', true],
    ]);
  });

  it("counts links to the page's own host as internal when it redirected to the crawl's www. twin", () => {
    // A crawl of example.com; this linked page redirected to www.example.com
    const html = '<a href="/">home</a><a href="https://www.example.com/x">x</a><a href="https://example.com/y">y</a><a href="https://other.example/z">z</a>';
    const context = createAuditContext('https://example.com/to-www', fetched(html, 'https://www.example.com/c'), {}, { originHost: 'example.com' });
    expect(context.links.map((l) => [l.href, l.isInternal])).toEqual([
      ['https://www.example.com/', true],
      ['https://www.example.com/x', true],
      ['https://example.com/y', true],
      ['https://other.example/z', false],
    ]);
    // A page served on the crawl's own host still treats the twin as another host, as before
    const plain = createAuditContext('https://example.com/a', fetched('<a href="https://www.example.com/x">x</a>'), {}, { originHost: 'example.com' });
    expect(plain.links.map((l) => l.isInternal)).toEqual([false]);
    // A redirect to another site keeps its links external
    const away = createAuditContext('https://example.com/out', fetched('<a href="/">home</a>', 'https://example.org/'), {}, { originHost: 'example.com' });
    expect(away.links.map((l) => l.isInternal)).toEqual([false]);
  });

  it('ignores a <base href> that is not http(s)', () => {
    expect(documentBaseUrl(cheerio.load('<base href="javascript:void(0)">'), 'https://example.com/a')).toBe('https://example.com/a');
    expect(documentBaseUrl(cheerio.load('<base href="https://cdn.example.com/">'), 'https://example.com/a')).toBe('https://cdn.example.com/');
  });
});

describe('a page compares itself under the URL that served it', () => {
  const requested = 'https://example.com/';
  const finalUrl = 'https://www.example.com/';

  it('reads a canonical naming the final URL as self-referencing', async () => {
    const html = `<html><head><link rel="canonical" href="${finalUrl}"></head></html>`;
    const result = await canonicalLoopRule.run(createTestContext(html, { url: requested, finalUrl }));
    expect(result.status).toBe('pass');
  });

  it('finds the hreflang self-reference under the final URL', async () => {
    const html =
      `<html lang="en"><head><link rel="alternate" hreflang="en" href="${finalUrl}">` +
      `<link rel="alternate" hreflang="de" href="https://www.example.com/de/"></head></html>`;
    const issues = async (context: Parameters<typeof hreflangRule.run>[0]) =>
      JSON.stringify((await hreflangRule.run(context)).details?.['issues'] ?? []);
    expect(await issues(createTestContext(html, { url: requested, finalUrl }))).not.toContain('self-referencing');
    // Without the final URL the same tags read as missing the page itself
    expect(await issues(createTestContext(html, { url: requested }))).toContain('self-referencing');
  });

  it('matches og:url with a relative canonical resolved against the final URL', async () => {
    const html = `<html><head><link rel="canonical" href="/"><meta property="og:url" content="${finalUrl}"></head></html>`;
    const result = await ogUrlCanonicalRule.run(createTestContext(html, { url: requested, finalUrl }));
    expect(result.status).toBe('pass');
  });
});

describe('a page is judged by the protocol it was served over', () => {
  it('passes security-https for an http:// request that landed on https', async () => {
    const result = await httpsRule.run(createTestContext('<html></html>', { url: 'http://example.com/', finalUrl: 'https://example.com/' }));
    expect(result.status).toBe('pass');
  });

  it('fails it for a page served over http', async () => {
    const result = await httpsRule.run(createTestContext('<html></html>', { url: 'http://example.com/' }));
    expect(result.status).toBe('fail');
  });
});

describe('a page served from another host keeps the run\'s site', () => {
  // A crawl of www.shop.test follows a link that redirects to account.shop.test.
  // The page is judged as served, but the site's files belong to www.shop.test.
  const robotsTxt: RobotsSnapshot = {
    url: 'https://www.shop.test/robots.txt',
    origin: 'https://www.shop.test',
    outcome: 'ok',
    status: 200,
    content: 'User-agent: *\nAllow: /\n',
  };
  const urls = { url: 'https://www.shop.test/account/redirect', finalUrl: 'https://account.shop.test/login' };

  it('takes the site origin from the run\'s robots.txt reading, else from the served URL', () => {
    expect(siteOriginOf({ ...urls, robotsTxt })).toBe('https://www.shop.test');
    expect(siteOriginOf(urls)).toBe('https://account.shop.test');
  });

  it('checks the sitemap against the run\'s site, not the host the page landed on', async () => {
    const context = createTestContext('<html></html>', {
      ...urls,
      robotsTxt,
      sitemapContent: '<urlset></urlset>',
      sitemapIsIndex: false,
      sitemapUrls: ['https://www.shop.test/', 'https://www.shop.test/a', 'https://shop.test/b'],
    });
    const result = await sitemapDomainRule.run(context);
    expect(result.status).toBe('pass');
    expect(result.details?.invalidCount ?? 0).toBe(0);
  });

  it('looks for the site\'s own files on the run\'s site', async () => {
    const requested: string[] = [];
    const service = {
      get: async (url: string) => {
        requested.push(url);
        return { status: 404, contentType: 'text/html', bytes: new Uint8Array(0) };
      },
    };
    const context = createTestContext('<html></html>', { ...urls, robotsTxt, urls: service as never });
    await agentsMdRule.run(context);
    expect(requested.length).toBeGreaterThan(0);
    expect(requested.every((url) => url.startsWith('https://www.shop.test/'))).toBe(true);
  });
});

describe('credentials in URLs', () => {
  it('drops user:password@ and keeps the query string', () => {
    expect(stripUserinfo('https://user:pass@example.com/a?b=1#c')).toBe('https://example.com/a?b=1#c');
    expect(stripUserinfo('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(stripUserinfo('not a url')).toBe('not a url');
  });

  it('removes the credential part of every URL in a text, and leaves mail addresses alone', () => {
    expect(redactUserinfo('from https://u:p@a.example/x to http://v@b.example/y')).toBe('from https://a.example/x to http://b.example/y');
    expect(redactUserinfo('write to someone@example.com')).toBe('write to someone@example.com');
  });

  it('takes the credentials up to the last @ before the host, as a URL parser does', () => {
    expect(redactUserinfo('https://user:p@ss@host/x')).toBe('https://host/x');
    expect(new URL('https://user:p@ss@host/x').host).toBe('host');
  });

  it('finds a URL whose scheme is longer than 32 characters', () => {
    expect(redactUserinfo(`${'x'.repeat(40)}://user:pw@host/`)).toBe(`${'x'.repeat(40)}://host/`);
  });

  it('removes a password that holds a quote', () => {
    expect(redactUserinfo("https://user:pa'ss@host/")).toBe('https://host/');
  });

  it('reads a backslash as part of the credentials outside the special schemes', () => {
    expect(redactUserinfo('foo://user:p\\w@host/')).toBe('foo://host/');
  });

  it('keeps two URLs apart when the first has no path', () => {
    expect(redactUserinfo('https://a.example,https://u:p@b.example/')).toBe('https://a.example,https://b.example/');
    expect(redactUserinfo('https://u:p@a.example,https://v:q@b.example/')).toBe('https://a.example,https://b.example/');
  });

  it('ends the authority at a backslash for http(s), leaving the rest as written', () => {
    const redacted = redactUserinfo('https://user:pw@host\\@evil/');
    expect(redacted).not.toContain('user');
    expect(redacted).not.toContain('pw');
    expect(redacted).toBe('https://host\\@evil/');
    expect(new URL('https://user:pw@host\\@evil/').host).toBe('host');
  });

  it('leaves mailto: and plain addresses next to a URL alone', () => {
    expect(redactUserinfo('mailto:a@b.c')).toBe('mailto:a@b.c');
    expect(redactUserinfo('see https://example.com/x or write to bob@example.org')).toBe(
      'see https://example.com/x or write to bob@example.org'
    );
    expect(redactUserinfo('"https://example.com/", "bob@example.org"')).toBe('"https://example.com/", "bob@example.org"');
  });

  it('stays linear on long adversarial text', () => {
    const inputs = [
      'a.'.repeat(50_000) + '@',
      'http://' + '@'.repeat(50_000),
      'a.'.repeat(25_000) + '://' + 'b'.repeat(50_000) + ' @',
      ('x://' + 'y'.repeat(20) + ' ').repeat(4_000) + '@',
      'https://' + 'a'.repeat(100_000) + '@',
      'https://' + 'a:'.repeat(50_000) + '@',
    ];
    for (const input of inputs) {
      const started = performance.now();
      redactUserinfo(input);
      expect(performance.now() - started).toBeLessThan(5000);
    }
    expect(redactUserinfo('http://' + '@'.repeat(50_000))).toBe('http://');
  });

  it('walks a JSON value, keys included, and returns untouched values as they were', () => {
    const clean = { a: ['https://example.com/'], b: 1 };
    expect(redactUserinfoDeep(clean)).toBe(clean);
    expect(redactUserinfoDeep({ 'https://u:p@example.com/': ['see https://u:p@example.com/x'] })).toEqual({
      'https://example.com/': ['see https://example.com/x'],
    });
  });

  it('walks null-prototype objects, Maps and Sets, and copies a URL without its credentials', () => {
    const bare = Object.assign(Object.create(null), { u: 'https://u:p@h.example/' });
    const out = redactUserinfoDeep({
      bare,
      map: new Map([['https://u:p@h.example/k', 'https://u:p@h.example/v']]),
      set: new Set(['https://u:p@h.example/s']),
      url: new URL('https://u:p@h.example/x?q=1'),
    });
    expect(JSON.stringify({ ...out, map: [...out.map], set: [...out.set] })).not.toMatch(/u:p@/);
    expect(Object.getPrototypeOf(out.bare)).toBeNull();
    expect(out.url).toBeInstanceOf(URL);
    expect(out.url.href).toBe('https://h.example/x?q=1');
    expect(out.map.get('https://h.example/k')).toBe('https://h.example/v');

    // Untouched ones come back as they were
    const url = new URL('https://h.example/');
    const map = new Map([['k', 'v']]);
    expect(redactUserinfoDeep(url)).toBe(url);
    expect(redactUserinfoDeep(map)).toBe(map);
  });
});

describe('the coverage line', () => {
  const line = (coverage: Partial<AuditCoverage>) => coverageLine({ coverage } as AuditResult);

  it('names loops and robots.txt exclusions even when every page was measured', () => {
    expect(line({ pages: [], attempted: 4, measured: 4, robotsBlocked: 2 })).toBe('Robots.txt: 2 linked URLs not crawled');
    expect(line({ pages: [], attempted: 3, measured: 2, loops: 1 })).toBe('Measured 2 of 3 pages · Redirect loops: 1');
    expect(line({ pages: [], attempted: 3, measured: 3, robotsBlocked: 1 })).toBe('Robots.txt: 1 linked URL not crawled');
  });

  it('says how robots.txt failed and what that meant for the crawl', () => {
    const problem = { url: 'https://example.com/robots.txt', problem: 'HTTP 503' };
    expect(line({ pages: [], attempted: 2, measured: 2, robotsTxtProblem: problem })).toBe(
      'robots.txt returned 503: crawled as if absent; robots checks not measured'
    );
    expect(line({ pages: [], robotsTxtProblem: { ...problem, problem: 'timed out' } })).toBe('robots.txt timed out: robots checks not measured');
  });

  it('says nothing when there is nothing to say', () => {
    expect(line({ pages: [], attempted: 2, measured: 2 })).toBeNull();
  });
});
