import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import type { AuditContext, SiteContext, SitePageInfo } from '../../types.js';
import { hreflangConflictingRule } from './hreflang-conflicting.js';
import { hreflangRelativeUrlRule } from './hreflang-relative-url.js';
import { hreflangXDefaultRule } from './hreflang-x-default.js';
import { hreflangToBrokenRule } from './hreflang-to-broken.js';
import { hreflangToRedirectRule } from './hreflang-to-redirect.js';
import { hreflangIncomingInvalidRule } from './hreflang-incoming-invalid.js';
import { hreflangRegionRule } from './hreflang-region.js';
import { hreflangRule } from './hreflang.js';
import { hreflangRegionIssue, isHreflangCode } from './language-tag.js';

/**
 * Helper to create an audit context from HTML
 */
function createContext(
  html: string,
  url = 'https://example.com/en/',
  headers: Record<string, string> = {},
  site?: SiteContext
): AuditContext {
  const $ = cheerio.load(html);
  return {
    url,
    html,
    $,
    headers,
    statusCode: 200,
    responseTime: 100,
    cwv: {},
    links: [],
    images: [],
    invalidLinks: [],
    specialLinks: [],
    figures: [],
    inlineSvgs: [],
    pictureElements: [],
    ...(site ? { site } : {}),
  };
}

/**
 * Build a minimal SiteContext whose only real content is the per-page crawl
 * inventory. Identity normalisation keeps the fixtures readable.
 */
function makeSiteWithPages(
  pages: Record<string, Partial<SitePageInfo> & { statusCode: number }>
): SiteContext {
  return {
    entryUrl: 'https://example.com/en/',
    pageCount: Object.keys(pages).length,
    depthByUrl: new Map(),
    inboundLinksByUrl: new Map(),
    outboundLinksByUrl: new Map(),
    normalize: (u: string) => u,
    pages: new Map(
      Object.entries(pages).map(([u, info]) => [
        u,
        {
          noindex: false,
          nofollow: false,
          disallowed: false,
          hreflangOut: {},
          ...info,
        },
      ])
    ),
  };
}

describe('i18n Rules', () => {
  describe('i18n-hreflang-relative-url', () => {
    it('should pass when no hreflang tags are present', async () => {
      const context = createContext('<html><head></head></html>');
      const result = await hreflangRelativeUrlRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should pass when all hreflang annotations use absolute URLs', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
          <link rel="alternate" hreflang="x-default" href="https://example.com/">
        </head></html>
      `);
      const result = await hreflangRelativeUrlRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.score).toBe(100);
    });

    it('should fail when an hreflang annotation uses a relative URL', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="/fr/">
        </head></html>
      `);
      const result = await hreflangRelativeUrlRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.score).toBe(0);
      expect(result.details?.relativeCount).toBe(1);
      const annotations = result.details?.relativeAnnotations as Array<{
        hreflang: string;
        href: string;
      }>;
      expect(annotations[0]).toEqual({ hreflang: 'fr', href: '/fr/' });
    });

    it('should fail when an hreflang annotation uses a protocol-relative URL', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="de" href="//example.com/de/">
        </head></html>
      `);
      const result = await hreflangRelativeUrlRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.relativeCount).toBe(1);
    });

    it('should ignore annotations with an empty href', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="">
        </head></html>
      `);
      const result = await hreflangRelativeUrlRule.run(context);
      expect(result.status).toBe('pass');
    });
  });

  describe('i18n-hreflang-conflicting', () => {
    it('should pass when no hreflang tags are present', async () => {
      const context = createContext('<html><head></head></html>');
      const result = await hreflangConflictingRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should pass when each language code points to exactly one URL', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
          <link rel="alternate" hreflang="x-default" href="https://example.com/">
        </head></html>
      `);
      const result = await hreflangConflictingRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should fail when the same language code points to multiple URLs', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="en" href="https://example.com/english/">
        </head></html>
      `);
      const result = await hreflangConflictingRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.conflictCount).toBe(1);
    });

    it('should fail when the same URL is given for two languages', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="de" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
        </head></html>
      `);
      const result = await hreflangConflictingRule.run(context);
      expect(result.status).toBe('fail');
      const urlConflicts = result.details?.urlConflicts as Array<{
        url: string;
        hreflangs: string[];
      }>;
      expect(urlConflicts).toHaveLength(1);
      expect(urlConflicts[0].url).toBe('https://example.com/en/');
      expect(urlConflicts[0].hreflangs).toEqual(['en', 'de']);
    });

    it('allows one URL for several regions of a language, also for the page itself (Google\'s catch-all page)', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="en-IE" href="https://example.com/en/">
          <link rel="alternate" hreflang="en-AU" href="https://example.com/au/">
          <link rel="alternate" hreflang="no" href="https://example.com/no/">
          <link rel="alternate" hreflang="nb-NO" href="https://example.com/no/">
        </head></html>
      `);
      const result = await hreflangConflictingRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.sharedUrls).toEqual([
        { url: 'https://example.com/en/', hreflangs: ['en', 'en-ie'] },
        { url: 'https://example.com/no/', hreflangs: ['no', 'nb-no'] },
      ]);
    });

    it('still fails when a regional code of a shared URL points at a second one', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="en-IE" href="https://example.com/en/">
          <link rel="alternate" hreflang="en-ie" href="https://example.com/ie/">
        </head></html>
      `);
      const result = await hreflangConflictingRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.conflictCount).toBe(1);
    });

    it('should fail when the page references itself for two languages', async () => {
      const context = createContext(
        `
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="de" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
        </head></html>
      `,
        'https://example.com/en/'
      );
      const result = await hreflangConflictingRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.selfReferencingLangs).toEqual(['en', 'de']);
    });

    it('should not fail when a language annotation shares its target with x-default', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
          <link rel="alternate" hreflang="x-default" href="https://example.com/en/">
        </head></html>
      `);
      const result = await hreflangConflictingRule.run(context);
      expect(result.status).toBe('pass');
    });
  });

  describe('i18n-hreflang-x-default', () => {
    it('should pass when no hreflang tags are present', async () => {
      const context = createContext('<html><head></head></html>');
      const result = await hreflangXDefaultRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should pass when there is no x-default annotation', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
        </head></html>
      `);
      const result = await hreflangXDefaultRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.hasXDefault).toBe(false);
    });

    it('should report the insight when an annotation duplicates the x-default target', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
          <link rel="alternate" hreflang="x-default" href="https://example.com/en/">
        </head></html>
      `);
      const result = await hreflangXDefaultRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.score).toBe(100);
      expect(result.details?.alsoXDefault).toBe(true);
      const overlapping = result.details?.overlapping as Array<{
        hreflang: string;
        href: string;
      }>;
      expect(overlapping).toHaveLength(1);
      expect(overlapping[0].hreflang).toBe('en');
    });

    it('should pass without the insight when x-default targets a distinct URL', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
          <link rel="alternate" hreflang="x-default" href="https://example.com/">
        </head></html>
      `);
      const result = await hreflangXDefaultRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.alsoXDefault).toBe(false);
    });
  });

  describe('i18n-hreflang-to-broken', () => {
    it('should pass when no hreflang tags are present', async () => {
      const context = createContext('<html><head></head></html>');
      const result = await hreflangToBrokenRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should fail on malformed hreflang URLs without crawl data (static check still runs)', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="javascript:void(0)">
        </head></html>
      `);
      const result = await hreflangToBrokenRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.brokenCount).toBe(1);
    });

    it('should fail when a crawled hreflang target returned a 4xx', async () => {
      const site = makeSiteWithPages({
        'https://example.com/en/': { statusCode: 200 },
        'https://example.com/fr/': { statusCode: 404 },
      });
      const context = createContext(
        `
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
        </head></html>
      `,
        'https://example.com/en/',
        {},
        site
      );
      const result = await hreflangToBrokenRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.errorCount).toBe(1);
      const errorUrls = result.details?.errorUrls as Array<{ href: string; statusCode: number }>;
      expect(errorUrls[0]).toEqual({
        hreflang: 'fr',
        href: 'https://example.com/fr/',
        statusCode: 404,
      });
    });

    it('should fail when a crawled hreflang target returned a 5xx', async () => {
      const site = makeSiteWithPages({
        'https://example.com/fr/': { statusCode: 503 },
      });
      const context = createContext(
        `
        <html><head>
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
        </head></html>
      `,
        'https://example.com/en/',
        {},
        site
      );
      const result = await hreflangToBrokenRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.errorCount).toBe(1);
    });

    it('names the statuses, and does not call a target broken that turned the crawl away', async () => {
      const head = '<html><head><link rel="alternate" hreflang="fr" href="https://example.com/fr/"><link rel="alternate" hreflang="de" href="https://example.com/de/"></head></html>';
      type Answer = { statusCode: number; botProtected?: boolean };
      const judge = (fr: Answer, de: Answer) =>
        hreflangToBrokenRule.run(createContext(head, 'https://example.com/en/', {}, makeSiteWithPages({ 'https://example.com/fr/': fr, 'https://example.com/de/': de })));
      expect(await judge({ statusCode: 403 }, { statusCode: 200 })).toMatchObject({
        status: 'not-measured',
        reason: 'could-not-verify',
        message: '1 hreflang target refused the crawl (HTTP 403), which does not say what visitors get',
      });
      expect((await judge({ statusCode: 503, botProtected: true }, { statusCode: 429 })).status).toBe('not-measured');
      expect(await judge({ statusCode: 403 }, { statusCode: 404 })).toMatchObject({ status: 'fail', message: 'Found 1 broken hreflang URL (HTTP 404)', details: { errorCount: 1 } });
      expect((await judge({ statusCode: 502 }, { statusCode: 404 })).message).toBe('Found 2 broken hreflang URLs (HTTP 404, 502)');
    });

    it('does not judge a crawled hreflang target that timed out (statusCode 0)', async () => {
      const site = makeSiteWithPages({
        'https://example.com/fr/': { statusCode: 0 },
      });
      const context = createContext(
        `
        <html><head>
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
        </head></html>
      `,
        'https://example.com/en/',
        {},
        site
      );
      const result = await hreflangToBrokenRule.run(context);
      expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { timeoutCount: 1 } });
    });

    it('should pass when every crawled hreflang target returned 200', async () => {
      const site = makeSiteWithPages({
        'https://example.com/en/': { statusCode: 200 },
        'https://example.com/fr/': { statusCode: 200 },
      });
      const context = createContext(
        `
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
        </head></html>
      `,
        'https://example.com/en/',
        {},
        site
      );
      const result = await hreflangToBrokenRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should skip hreflang targets the crawl never visited', async () => {
      const site = makeSiteWithPages({
        'https://example.com/en/': { statusCode: 200 },
      });
      const context = createContext(
        `
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
        </head></html>
      `,
        'https://example.com/en/',
        {},
        site
      );
      const result = await hreflangToBrokenRule.run(context);
      expect(result.status).toBe('pass');
    });
  });

  describe('i18n-hreflang-to-redirect', () => {
    it('should pass when no hreflang tags are present', async () => {
      const context = createContext('<html><head></head></html>');
      const result = await hreflangToRedirectRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should warn on HTTP hreflang URLs on an HTTPS page without crawl data (existing heuristic)', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="http://example.com/fr/">
        </head></html>
      `);
      const result = await hreflangToRedirectRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.httpCount).toBe(1);
    });

    it('should pass when all hreflang URLs use HTTPS and no crawl data is available', async () => {
      const context = createContext(`
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
        </head></html>
      `);
      const result = await hreflangToRedirectRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should warn when a crawled hreflang target returned a 3xx', async () => {
      const site = makeSiteWithPages({
        'https://example.com/en/': { statusCode: 200 },
        'https://example.com/fr/': { statusCode: 301 },
      });
      const context = createContext(
        `
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
        </head></html>
      `,
        'https://example.com/en/',
        {},
        site
      );
      const result = await hreflangToRedirectRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.redirectCount).toBe(1);
      const redirecting = result.details?.redirectingUrls as Array<{
        href: string;
        statusCode: number;
      }>;
      expect(redirecting[0].statusCode).toBe(301);
    });

    it('should apply the crawl redirect check even when the current page is HTTP', async () => {
      const site = makeSiteWithPages({
        'http://example.com/fr/': { statusCode: 302 },
      });
      const context = createContext(
        `
        <html><head>
          <link rel="alternate" hreflang="fr" href="http://example.com/fr/">
        </head></html>
      `,
        'http://example.com/en/',
        {},
        site
      );
      const result = await hreflangToRedirectRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.redirectCount).toBe(1);
    });

    it('should pass when crawled hreflang targets did not redirect', async () => {
      const site = makeSiteWithPages({
        'https://example.com/en/': { statusCode: 200 },
        'https://example.com/fr/': { statusCode: 200 },
      });
      const context = createContext(
        `
        <html><head>
          <link rel="alternate" hreflang="en" href="https://example.com/en/">
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
        </head></html>
      `,
        'https://example.com/en/',
        {},
        site
      );
      const result = await hreflangToRedirectRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should combine the protocol heuristic and crawl redirects in one warning', async () => {
      const site = makeSiteWithPages({
        'https://example.com/fr/': { statusCode: 301 },
      });
      const context = createContext(
        `
        <html><head>
          <link rel="alternate" hreflang="fr" href="https://example.com/fr/">
          <link rel="alternate" hreflang="de" href="http://example.com/de/">
        </head></html>
      `,
        'https://example.com/en/',
        {},
        site
      );
      const result = await hreflangToRedirectRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.httpCount).toBe(1);
      expect(result.details?.redirectCount).toBe(1);
    });
  });

  describe('i18n-hreflang-incoming-invalid', () => {
    it('should report unmeasured without crawl state', async () => {
      const context = createContext('<html><head></head></html>');
      const result = await hreflangIncomingInvalidRule.run(context);
      expect(result.weight).toBe(0);
    });

    it('should fail when another page targets this URL with an invalid code', async () => {
      const site = makeSiteWithPages({
        'https://example.com/en/': { statusCode: 200 },
        'https://example.com/fr/': {
          statusCode: 200,
          hreflangOut: { english: 'https://example.com/en/' },
        },
      });
      const context = createContext('<html><head></head></html>', 'https://example.com/en/', {}, site);
      const result = await hreflangIncomingInvalidRule.run(context);
      expect(result.status).toBe('fail');
      const invalid = result.details?.invalid as Array<{ source: string; hreflang: string }>;
      expect(invalid).toEqual([
        { source: 'https://example.com/fr/', hreflang: 'english' },
      ]);
    });

    it('should flag codes with malformed separators', async () => {
      const site = makeSiteWithPages({
        'https://example.com/en/': { statusCode: 200 },
        'https://example.com/fr/': {
          statusCode: 200,
          hreflangOut: { en_US: 'https://example.com/en/' },
        },
      });
      const context = createContext('<html><head></head></html>', 'https://example.com/en/', {}, site);
      const result = await hreflangIncomingInvalidRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.incomingCount).toBe(1);
    });

    it('should pass when incoming annotations use valid codes', async () => {
      const site = makeSiteWithPages({
        'https://example.com/en/': { statusCode: 200 },
        'https://example.com/fr/': {
          statusCode: 200,
          hreflangOut: { 'en-GB': 'https://example.com/en/' },
        },
        'https://example.com/de/': {
          statusCode: 200,
          hreflangOut: { en: 'https://example.com/en/' },
        },
      });
      const context = createContext('<html><head></head></html>', 'https://example.com/en/', {}, site);
      const result = await hreflangIncomingInvalidRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.incomingCount).toBe(2);
    });

    it('should not flag an incoming x-default annotation', async () => {
      const site = makeSiteWithPages({
        'https://example.com/en/': { statusCode: 200 },
        'https://example.com/fr/': {
          statusCode: 200,
          hreflangOut: { 'x-default': 'https://example.com/en/' },
        },
      });
      const context = createContext('<html><head></head></html>', 'https://example.com/en/', {}, site);
      const result = await hreflangIncomingInvalidRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should pass when no other crawled page annotates this URL', async () => {
      const site = makeSiteWithPages({
        'https://example.com/en/': { statusCode: 200 },
        'https://example.com/fr/': {
          statusCode: 200,
          hreflangOut: { fr: 'https://example.com/fr/' },
        },
      });
      const context = createContext('<html><head></head></html>', 'https://example.com/en/', {}, site);
      const result = await hreflangIncomingInvalidRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.incomingCount).toBe(0);
    });

    it('should ignore the page\'s own annotations - those are the outgoing side', async () => {
      const site = makeSiteWithPages({
        'https://example.com/en/': {
          statusCode: 200,
          hreflangOut: { english: 'https://example.com/en/' },
        },
      });
      const context = createContext('<html><head></head></html>', 'https://example.com/en/', {}, site);
      const result = await hreflangIncomingInvalidRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.incomingCount).toBe(0);
    });
  });
});

describe('i18n-hreflang-region (advisory)', () => {
  /** A page with one alternate under test, a self-reference and x-default */
  const page = (code: string) =>
    createContext(
      '<html lang="en"><head>' +
        `<link rel="alternate" hreflang="${code}" href="https://example.com/other/">` +
        '<link rel="alternate" hreflang="en" href="https://example.com/en/">' +
        '<link rel="alternate" hreflang="x-default" href="https://example.com/en/">' +
        '</head></html>'
    );

  it.each(['en-UK', 'en-uk', 'en-EU', 'en-AA', 'en-QZ', 'en-XA', 'en-ZZ', 'en-JJ'])('flags the region of %s', (code) => {
    expect(hreflangRegionIssue(code)).not.toBeNull();
  });

  it.each(['en-GB', 'en-gb', 'sq-XK', 'zh-Hant', 'zh-Hans-US', 'x-default', 'en', 'de-CH'])('accepts %s', (code) => {
    expect(hreflangRegionIssue(code)).toBeNull();
  });

  it('leaves codes that are not hreflang codes to i18n-hreflang', () => {
    expect(hreflangRegionIssue('es-419')).toBeNull();
    expect(hreflangRegionIssue('english')).toBeNull();
  });

  it('names GB for UK, in either case', async () => {
    for (const code of ['en-UK', 'en-uk']) {
      const result = await hreflangRegionRule.run(page(code));
      expect(result.status).toBe('warn');
      expect(result.message).toContain('en-GB');
    }
  });

  it('says to drop the region for EU', async () => {
    const result = await hreflangRegionRule.run(page('en-EU'));
    expect(result.status).toBe('warn');
    expect(result.message).toMatch(/drop the region and write en$/);
  });

  it('calls a private-use region what it is', async () => {
    const result = await hreflangRegionRule.run(page('en-AA'));
    expect(result.message).toContain('private use');
  });

  it('passes a page whose regions are all countries, and counts every code', async () => {
    const result = await hreflangRegionRule.run(page('sq-XK'));
    expect(result.status).toBe('pass');
    expect(result.details?.checked).toBe(3);
  });

  it('is not measured on a page without hreflang', async () => {
    const result = await hreflangRegionRule.run(createContext('<html><head></head></html>'));
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('not-applicable');
  });

  it('never fails, and lists each wrong code with its fix', async () => {
    const context = createContext(
      '<html><head>' +
        '<link rel="alternate" hreflang="en-UK" href="https://example.com/uk/">' +
        '<link rel="alternate" hreflang="en-EU" href="https://example.com/eu/">' +
        '</head></html>'
    );
    const result = await hreflangRegionRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.message).toMatch(/^2 hreflang codes/);
    expect((result.details?.codes as unknown[]).length).toBe(2);
    expect(hreflangRegionRule.advisory).toBe(true);
  });

  it('leaves the scored hreflang checks as they were for en-UK', async () => {
    expect(isHreflangCode('en-UK')).toBe(true);
    const outgoing = await hreflangRule.run(page('en-UK'));
    expect(outgoing.status).toBe('pass');

    const site = makeSiteWithPages({
      'https://example.com/en/': { statusCode: 200 },
      'https://example.com/uk/': { statusCode: 200, hreflangOut: { 'en-UK': 'https://example.com/en/' } },
    });
    const incoming = await hreflangIncomingInvalidRule.run(
      createContext('<html><head></head></html>', 'https://example.com/en/', {}, site)
    );
    expect(incoming.status).toBe('pass');
    expect(incoming.details?.incomingCount).toBe(1);
  });
});
