import { describe, it, expect } from 'vitest';
import {
  cacheLifetimeSeconds,
  decodedSize,
  isPrivateCache,
  parseHttpDate,
  resourceFlags,
  sameSite,
  slowHttp1Origins,
  summarizeResources,
  STORED_URL_CHARS,
  type ResourcePage,
} from './resources.js';
import type { AssetInfo, ResourceLedger } from '../types.js';

function asset(overrides: Partial<AssetInfo> = {}): AssetInfo {
  return {
    url: 'https://example.com/app.js',
    resourceType: 'script',
    statusCode: 200,
    headers: {},
    redirectChain: [],
    redirectLoop: false,
    ...overrides,
  };
}

function ledger(overrides: Partial<ResourceLedger> = {}): ResourceLedger {
  return {
    totals: { requests: 10, transferBytes: 50_000, decodedBytes: 120_000 },
    byType: { script: { requests: 4, transferBytes: 30_000, decodedBytes: 90_000 } },
    failedRequests: 1,
    origins: ['https://example.com'],
    rows: 9,
    droppedRows: 0,
    ...overrides,
  };
}

const NOW = Date.parse('2026-12-08T00:00:00Z');

/** The page the fixture files load on */
const PAGE = { url: 'https://example.com/' };

describe('cacheLifetimeSeconds', () => {
  it('reads max-age, which overrides Expires', () => {
    expect(
      cacheLifetimeSeconds(asset({ headers: { 'cache-control': 'public, max-age=600', expires: 'Wed, 08 Dec 2027 00:00:00 GMT' } }))
    ).toBe(600);
  });

  it('reads Expires minus Date when there is no max-age', () => {
    const headers = { expires: 'Tue, 08 Dec 2026 02:00:00 GMT', date: 'Tue, 08 Dec 2026 00:00:00 GMT' };
    expect(cacheLifetimeSeconds(asset({ headers }), 0)).toBe(7200);
  });

  it('measures Expires from the run when the response carried no Date', () => {
    expect(cacheLifetimeSeconds(asset({ headers: { expires: 'Tue, 08 Dec 2026 00:30:00 GMT' } }), NOW)).toBe(1800);
  });

  it('treats an Expires that is not a date as already expired', () => {
    expect(cacheLifetimeSeconds(asset({ headers: { expires: '0' } }), NOW)).toBe(0);
    // A number of seconds is not an HTTP-date either (RFC 9111 §5.3), though
    // a lenient date parser reads it as the year 3600
    const date = 'Tue, 08 Dec 2026 00:00:00 GMT';
    expect(cacheLifetimeSeconds(asset({ headers: { expires: '3600', date } }), NOW)).toBe(0);
    expect(cacheLifetimeSeconds(asset({ headers: { expires: '-1', date } }), NOW)).toBe(0);
  });

  it('measures from the run when the Date header is not a date', () => {
    const headers = { expires: 'Tue, 08 Dec 2026 01:00:00 GMT', date: 'yesterday' };
    expect(cacheLifetimeSeconds(asset({ headers }), NOW)).toBe(3600);
  });

  it('gives no-store and no-cache a lifetime of 0, and no headers -1', () => {
    expect(cacheLifetimeSeconds(asset({ headers: { 'cache-control': 'no-store, max-age=600' } }))).toBe(0);
    expect(cacheLifetimeSeconds(asset({ headers: { 'cache-control': 'no-cache' } }))).toBe(0);
    expect(cacheLifetimeSeconds(asset())).toBe(-1);
  });

  it('does not read s-maxage as max-age', () => {
    expect(cacheLifetimeSeconds(asset({ headers: { 'cache-control': 's-maxage=86400' } }))).toBe(-1);
  });
});

describe('parseHttpDate', () => {
  const instant = Date.UTC(1994, 10, 6, 8, 49, 37);

  it('reads the three forms RFC 9110 names, all in UTC', () => {
    expect(parseHttpDate('Sun, 06 Nov 1994 08:49:37 GMT')).toBe(instant);
    expect(parseHttpDate('Sunday, 06-Nov-94 08:49:37 GMT', NOW)).toBe(instant);
    expect(parseHttpDate('Sun Nov  6 08:49:37 1994')).toBe(instant);
  });

  it('allows any letter case and a one-digit day', () => {
    expect(parseHttpDate('sun, 6 nov 1994 08:49:37 GMT')).toBe(instant);
  });

  it('reads a two-digit year more than 50 years ahead as the last century', () => {
    expect(parseHttpDate('Monday, 01-Jan-76 00:00:00 GMT', NOW)).toBe(Date.UTC(2076, 0, 1));
    expect(parseHttpDate('Friday, 01-Jan-77 00:00:00 GMT', NOW)).toBe(Date.UTC(1977, 0, 1));
  });

  it('refuses anything else', () => {
    for (const value of ['0', '-1', '3600', '2026-12-08T00:00:00Z', 'Sun, 31 Feb 2027 00:00:00 GMT', 'Sun, 06 Nov 1994 25:00:00 GMT', '']) {
      expect(parseHttpDate(value), value).toBeNull();
    }
  });
});

describe('small facts', () => {
  it('isPrivateCache reads the plain private directive, without no-store', () => {
    expect(isPrivateCache(asset({ headers: { 'cache-control': 'private, max-age=3600' } }))).toBe(true);
    expect(isPrivateCache(asset({ headers: { 'cache-control': 'public, max-age=3600' } }))).toBe(false);
    // Nobody may keep it at all: a deliberate choice, which neither rule judges
    expect(isPrivateCache(asset({ headers: { 'cache-control': 'private, no-cache, no-store, must-revalidate' } }))).toBe(false);
    // Only the named field is kept from shared caches
    expect(isPrivateCache(asset({ headers: { 'cache-control': 'private="Set-Cookie", max-age=3600' } }))).toBe(false);
  });

  it('decodedSize prefers the browser count, else content-length of an uncompressed response', () => {
    expect(decodedSize(asset({ decodedBytes: 900, headers: { 'content-length': '300' } }))).toBe(900);
    expect(decodedSize(asset({ headers: { 'content-length': '300' } }))).toBe(300);
    expect(decodedSize(asset({ headers: { 'content-length': '300', 'content-encoding': 'br' } }))).toBeNull();
  });

  it('sameSite treats subdomains and co.uk sites as one site', () => {
    expect(sameSite('https://cdn.example.com/a.js', 'https://www.example.com/')).toBe(true);
    expect(sameSite('https://shop.example.co.uk/a.js', 'https://example.co.uk/')).toBe(true);
    expect(sameSite('https://other.co.uk/a.js', 'https://example.co.uk/')).toBe(false);
  });
});

describe('resourceFlags', () => {
  it('flags what the resource rules report', () => {
    const flags = resourceFlags(
      asset({
        url: 'https://example.com/huge.js',
        decodedBytes: 3 * 1024 * 1024,
        transferBytes: 3 * 1024 * 1024 + 300,
        protocol: 'http/1.1',
        headers: { 'cache-control': 'private' },
        redirectChain: [
          { url: 'http://example.com/huge.js', statusCode: 301 },
          { url: 'https://www.example.com/huge.js', statusCode: 301 },
        ],
      }),
      { url: 'https://example.com/', slowOrigins: new Set(['https://example.com']) }
    );
    // private opts out of the cache-lifetime check, so no short-cache flag
    expect(flags.sort()).toEqual(['http1', 'over-2mb', 'private-cache', 'redirected', 'uncompressed']);
  });

  it('flags a lifetime under 30 days, media included, and not a file that opts out', () => {
    expect(resourceFlags(asset({ protocol: 'h2', headers: { 'cache-control': 'max-age=86400' } }), PAGE)).toEqual(['short-cache']);
    expect(resourceFlags(asset({ resourceType: 'media', protocol: 'h2', headers: {} }), PAGE)).toEqual(['short-cache']);
    expect(resourceFlags(asset({ protocol: 'h2', headers: { 'cache-control': 'no-cache' } }), PAGE)).toEqual([]);
  });

  it('flags HTTP/1.1 only on an origin perf-http2 reports', () => {
    const served = (url: string) => asset({ url, protocol: 'http/1.1', headers: { 'cache-control': 'max-age=31536000', 'content-encoding': 'br' } });
    const six = Array.from({ length: 6 }, (_, i) => served(`https://static.example.com/${i}.js`));
    const pageUrl = 'https://www.example.com/';
    expect([...slowHttp1Origins(pageUrl, six).entries()]).toEqual([['https://static.example.com', 6]]);
    // Five files, another site's files, and localhost: perf-http2 passes them
    expect(slowHttp1Origins(pageUrl, six.slice(1)).size).toBe(0);
    expect(slowHttp1Origins('https://www.other.net/', six).size).toBe(0);
    const local = Array.from({ length: 7 }, (_, i) => served(`http://localhost:8080/${i}.js`));
    expect(slowHttp1Origins('http://localhost:8080/', local).size).toBe(0);

    expect(resourceFlags(six[0], { url: pageUrl, slowOrigins: new Set(slowHttp1Origins(pageUrl, six).keys()) })).toEqual(['http1']);
    expect(resourceFlags(six[0], { url: pageUrl, slowOrigins: new Set(slowHttp1Origins(pageUrl, six.slice(1)).keys()) })).toEqual([]);
  });

  it("flags private caching on the site's own files only, as perf-private-static-cache does", () => {
    const privateFile = { 'cache-control': 'private, max-age=86400' };
    expect(resourceFlags(asset({ url: 'https://cdn.example.com/a.js', headers: privateFile }), PAGE)).toEqual(['private-cache']);
    expect(resourceFlags(asset({ url: 'https://widgets.other.net/a.js', headers: privateFile }), PAGE)).toEqual([]);
  });

  it('flags a redirect chain of two hops or a loop, not a single hop', () => {
    const cached = { 'cache-control': 'max-age=31536000' };
    const hop = { url: 'http://example.com/a.js', statusCode: 301 };
    expect(resourceFlags(asset({ headers: cached, redirectChain: [hop] }), PAGE)).toEqual([]);
    expect(resourceFlags(asset({ headers: cached, redirectChain: [hop, hop] }), PAGE)).toEqual(['redirected']);
    expect(resourceFlags(asset({ statusCode: 302, redirectChain: [hop], redirectLoop: true }), PAGE)).toEqual(['redirected']);
  });

  it('holds only delivered files the network count saw to the 2 MB limit, as perf-download-weight does', () => {
    const big = { decodedBytes: 3 * 1024 * 1024, headers: { 'cache-control': 'max-age=31536000', 'content-encoding': 'br' } };
    expect(resourceFlags(asset({ ...big, transferBytes: 900_000 }), PAGE)).toEqual(['over-2mb']);
    // A row from a worker or a frame on another site has no transfer size or protocol
    expect(resourceFlags(asset(big), PAGE)).toEqual([]);
  });

  it('flags nothing on a well-served file', () => {
    expect(
      resourceFlags(
        asset({ decodedBytes: 90_000, protocol: 'h2', headers: { 'cache-control': 'public, max-age=31536000', 'content-encoding': 'br' } }),
        PAGE
      )
    ).toEqual([]);
  });

  it('does not apply the 2 MB limit to images', () => {
    const flags = resourceFlags(
      asset({ resourceType: 'image', decodedBytes: 5_000_000, protocol: 'h2', headers: { 'cache-control': 'max-age=31536000' } }),
      PAGE
    );
    expect(flags).toEqual([]);
  });
});

describe('summarizeResources', () => {
  it('is undefined when no page reported a ledger', () => {
    expect(summarizeResources([{ url: 'https://example.com/', assets: [asset()] }])).toBeUndefined();
  });

  it('adds the pages up and lists a flagged file once with its page count', () => {
    const shared = asset({ url: 'https://example.com/shared.js', headers: {} });
    const summary = summarizeResources([
      { url: 'https://example.com/', ledger: ledger(), assets: [shared] },
      { url: 'https://example.com/b', ledger: ledger(), assets: [shared, asset({ url: 'https://example.com/ok.js', headers: { 'cache-control': 'max-age=31536000' } })] },
    ])!;
    expect(summary.pages).toBe(2);
    expect(summary.totals).toEqual({ requests: 20, transferBytes: 100_000, decodedBytes: 240_000 });
    expect(summary.byType.script.requests).toBe(8);
    expect(summary.failedRequests).toBe(2);
    expect(summary.pageTotals.map((p) => p.url)).toEqual(['https://example.com/', 'https://example.com/b']);
    expect(summary.flagged).toHaveLength(1);
    expect(summary.flagged[0]).toMatchObject({ url: 'https://example.com/shared.js', pages: 2, firstPage: 'https://example.com/', flags: ['short-cache'] });
    expect(summary.dropped).toEqual({ pageTotals: 0, flagged: 0 });
  });

  it('counts a page once when it lists the same file twice', () => {
    const file = asset({ url: 'https://example.com/shared.js' });
    const summary = summarizeResources([
      { url: 'https://example.com/', ledger: ledger(), assets: [file, { ...file }] },
      { url: 'https://example.com/b', ledger: ledger(), assets: [file, { ...file }] },
    ])!;
    expect(summary.flagged).toHaveLength(1);
    expect(summary.flagged[0].pages).toBe(2);
  });

  it('cuts long URLs', () => {
    const long = `https://example.com/${'a'.repeat(1000)}.js`;
    const summary = summarizeResources([{ url: long, ledger: ledger(), assets: [asset({ url: long })] }])!;
    expect(summary.pageTotals[0].url).toHaveLength(STORED_URL_CHARS);
    expect(summary.flagged[0].url).toHaveLength(STORED_URL_CHARS);
  });

  it('fills the budget with totals first, then page rows, then flagged files, and counts what it left out', () => {
    const pages: ResourcePage[] = Array.from({ length: 200 }, (_, i) => ({
      url: `https://example.com/page-${i}`,
      ledger: ledger(),
      assets: Array.from({ length: 20 }, (_, j) => asset({ url: `https://example.com/p${i}/f${j}.js` })),
    }));
    const summary = summarizeResources(pages, { budgetBytes: 30_000 })!;
    const bytes = Buffer.byteLength(JSON.stringify(summary));
    expect(bytes).toBeLessThanOrEqual(30_000);
    expect(summary.totals.requests).toBe(2000);
    expect(summary.pageTotals.length + summary.dropped.pageTotals).toBe(200);
    expect(summary.flagged.length + summary.dropped.flagged).toBe(4000);
    expect(summary.dropped.flagged).toBeGreaterThan(0);
  });

  it('counts a file left out once, however many pages load it', () => {
    const shared = Array.from({ length: 50 }, (_, j) => asset({ url: `https://example.com/shared/f${j}.js` }));
    const pages: ResourcePage[] = Array.from({ length: 30 }, (_, i) => ({ url: `https://example.com/page-${i}`, ledger: ledger(), assets: shared }));
    const summary = summarizeResources(pages, { budgetBytes: 8_000 })!;
    expect(summary.dropped.flagged).toBeGreaterThan(0);
    expect(summary.flagged.length + summary.dropped.flagged).toBe(50);
    // A file that fitted still counts every page that loads it
    expect(summary.flagged.every((f) => f.pages === 30)).toBe(true);
  });
});
