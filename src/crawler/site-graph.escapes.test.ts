import { describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createTestContext } from '../testing/test-context.js';
import { Crawler } from './crawler.js';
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

  it('requests a page linked in both spellings once, as it was linked first', async () => {
    const asked: string[] = [];
    const server = http.createServer((request, response) => {
      if (request.method === 'GET' && request.url!.includes('%')) asked.push(request.url!);
      response.writeHead(request.url === '/robots.txt' ? 404 : 200, { 'content-type': 'text/html' });
      response.end('<title>t</title><a href="/%c3%bc">a</a> <a href="/%C3%BC">b</a> <a href="/%C3%B6">c</a>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const pages = await new Crawler({ maxPages: 10 }).crawl(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
      expect(asked.sort()).toEqual(['/%C3%B6', '/%c3%bc']);
      expect(pages).toHaveLength(3);
    } finally {
      server.close();
    }
  });
});
