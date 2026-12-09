import { describe, it, expect } from 'vitest';
import { cacheLifetimeSeconds, decodedSize, isPrivateCache, sameSite } from './resources.js';
import type { AssetInfo } from '../types.js';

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
