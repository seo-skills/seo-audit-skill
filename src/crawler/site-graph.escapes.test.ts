import { describe, expect, it } from 'vitest';
import { createTestContext } from '../testing/test-context.js';
import { buildSiteGraph, type CrawledSite } from './site-graph.js';
import { buildSitePageInfo } from './site-page-info.js';
import { createUrlFilter } from './url-filter.js';

/** `/ü` as WordPress links it, and as a browser writes it */
const LOWER = 'https://example.com/%c3%bc';
const UPPER = 'https://example.com/%C3%BC';

function graph(urls: string[], linked: string) {
  const filter = createUrlFilter();
  const results = urls.map((url) => ({
    url,
    depth: 0,
    context: createTestContext('<h1>Page</h1>', { url, links: url.endsWith('/') ? [{ href: linked, text: 'U', isInternal: true, isNoFollow: false }] : [] }),
  }));
  return buildSiteGraph({
    results,
    entryUrl: 'https://example.com/',
    landing: null,
    scope: { wide: false, covers: () => true },
    normalizeUrl: (url: string) => filter.normalizeUrl(url),
    infoOf: (page: (typeof results)[number]) => buildSitePageInfo(page, false),
    depthByUrl: new Map(),
    discoverySourceByUrl: new Map(),
    formStatus: new Map(),
    unreached: new Set(),
  } as unknown as CrawledSite);
}

describe('%c3 and %C3 are one address', () => {
  it('finds a crawled page by either spelling, under the key it was crawled as', () => {
    const site = graph(['https://example.com/', LOWER], UPPER);
    expect(site.normalize(UPPER)).toBe(LOWER);
    expect(site.pages?.has(site.normalize(UPPER))).toBe(true);
    expect([...site.inboundLinksByUrl.keys()]).toEqual([LOWER]);
  });

  it('keeps the two records of a crawl that fetched both, and a URL it never saw as written', () => {
    const site = graph(['https://example.com/', LOWER, UPPER], LOWER);
    expect([...site.pages!.keys()]).toEqual(['https://example.com/', LOWER, UPPER]);
    expect(site.normalize('https://example.com/%c3%a4')).toBe('https://example.com/%c3%a4');
  });
});
