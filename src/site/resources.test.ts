import { describe, it, expect } from 'vitest';
import {
  cacheLifetimeSeconds,
  decodedSize,
  isPrivateCache,
  resourceFlags,
  sameSite,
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

describe('small facts', () => {
  it('isPrivateCache reads the private directive only', () => {
    expect(isPrivateCache(asset({ headers: { 'cache-control': 'private, max-age=3600' } }))).toBe(true);
    expect(isPrivateCache(asset({ headers: { 'cache-control': 'public, max-age=3600' } }))).toBe(false);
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
        protocol: 'http/1.1',
        headers: { 'cache-control': 'private' },
        redirectChain: [{ url: 'http://example.com/huge.js', statusCode: 301 }],
      })
    );
    expect(flags.sort()).toEqual(['http1', 'over-2mb', 'private-cache', 'redirected', 'short-cache', 'uncompressed']);
  });

  it('flags nothing on a well-served file', () => {
    expect(
      resourceFlags(
        asset({ decodedBytes: 90_000, protocol: 'h2', headers: { 'cache-control': 'public, max-age=31536000', 'content-encoding': 'br' } })
      )
    ).toEqual([]);
  });

  it('does not apply the 2 MB limit to images', () => {
    const flags = resourceFlags(
      asset({ resourceType: 'image', decodedBytes: 5_000_000, protocol: 'h2', headers: { 'cache-control': 'max-age=86400' } })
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
      { url: 'https://example.com/b', ledger: ledger(), assets: [shared, asset({ url: 'https://example.com/ok.js', headers: { 'cache-control': 'max-age=86400' } })] },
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
