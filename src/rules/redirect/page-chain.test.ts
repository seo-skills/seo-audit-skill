/**
 * In a crawl, a hop from one linked form of a page to another form of the
 * same page key (`/a` to `/a/`) is the crawler's choice of form, not a
 * redirect of the page's own: the redirect rules judge the chain without it,
 * so the verdict does not depend on which form the crawl found first.
 */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { UrlFilter } from '../../crawler/url-filter.js';
import { redirectTypeRule } from './type.js';
import { brokenRedirectRule } from './broken.js';
import { pageRedirectChain } from './page-chain.js';
import type { SiteContext } from '../../types.js';

const filter = new UrlFilter();
const site = {
  entryUrl: 'https://example.com/',
  pageCount: 1,
  depthByUrl: new Map(),
  inboundLinksByUrl: new Map(),
  outboundLinksByUrl: new Map(),
  normalize: (url: string) => filter.normalizeUrl(url),
} as SiteContext;

const SLASH_HOP = [
  { url: 'https://example.com/a', statusCode: 302 },
  { url: 'https://example.com/a/', statusCode: 200 },
];

describe('the chain the redirect rules judge', () => {
  it('drops a leading same-key hop in a crawl, and keeps it for a single page', () => {
    expect(pageRedirectChain({ redirectChain: SLASH_HOP, site })).toEqual([SLASH_HOP[1]]);
    expect(pageRedirectChain({ redirectChain: SLASH_HOP })).toBe(SLASH_HOP);
  });

  it('keeps the start URL\'s own hop in a crawl: that form was the one asked for', async () => {
    const fromStart = { ...site, entryUrl: filter.normalizeUrl('https://example.com/a') } as SiteContext;
    expect(pageRedirectChain({ redirectChain: SLASH_HOP, site: fromStart })).toBe(SLASH_HOP);
    const start = createTestContext('<html></html>', { url: 'https://example.com/a', redirectChain: SLASH_HOP, site: fromStart });
    expect((await redirectTypeRule.run(start)).status).toBe('warn');
  });

  it('keeps a hop that changes letter case: the page key keeps it, and so does the rule that judges it', () => {
    const chain = [
      { url: 'https://example.com/About', statusCode: 301 },
      { url: 'https://example.com/about', statusCode: 200 },
    ];
    expect(pageRedirectChain({ redirectChain: chain, site })).toBe(chain);
  });

  it('keeps the hops after a same-key hop that lead to another page', () => {
    const chain = [
      { url: 'https://example.com/a', statusCode: 301 },
      { url: 'https://example.com/a/', statusCode: 302 },
      { url: 'https://example.com/b', statusCode: 404 },
    ];
    expect(pageRedirectChain({ redirectChain: chain, site })).toEqual(chain.slice(1));
  });
});

describe('redirect-type and redirect-broken on /a fetched for /a/', () => {
  it('read the page as reached directly in a crawl, as they do when /a/ was fetched first', async () => {
    const viaSlashHop = createTestContext('<html></html>', { url: 'https://example.com/a', redirectChain: SLASH_HOP, site });
    const direct = createTestContext('<html></html>', { url: 'https://example.com/a/', redirectChain: [SLASH_HOP[1]], site });
    for (const rule of [redirectTypeRule, brokenRedirectRule]) {
      const [a, b] = [await rule.run(viaSlashHop), await rule.run(direct)];
      expect(a.status).toBe('pass');
      expect(a.status).toBe(b.status);
      expect(a.message).toBe(b.message);
    }
  });

  it('still warn on the temporary hop in a single-page audit', async () => {
    const single = createTestContext('<html></html>', { url: 'https://example.com/a', redirectChain: SLASH_HOP });
    expect((await redirectTypeRule.run(single)).status).toBe('warn');
  });
});
