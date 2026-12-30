import { describe, expect, it } from 'vitest';
import { createTestContext } from '../testing/test-context.js';
import { buildSiteGraph, type CrawledSite } from './site-graph.js';
import { buildSitePageInfo } from './site-page-info.js';

const at = (path: string) => `https://shop.test${path}`;

/** A crawl whose queue gave each page the depth stated, as `[path, queue depth, links, where it redirects]` */
function depths(pages: Array<[path: string, queued: number | undefined, links: string[], redirectsTo?: string]>, nofollow: string[] = []) {
  const results = pages.map(([path, , links, to]) => ({
    url: at(path),
    context: createTestContext('<h1>Page</h1>', {
      url: at(path),
      links: links.map((href) => ({ href: at(href), text: 'x', isInternal: true, isNoFollow: nofollow.includes(href) })),
      ...(to && { finalUrl: at(to), redirectChain: [{ url: at(path), statusCode: 302 }, { url: at(to), statusCode: 200 }] }),
    }),
  }));
  const site = buildSiteGraph({
    results,
    entryUrl: at('/'),
    landing: null,
    scope: { wide: false, covers: () => true },
    normalizeUrl: (url: string) => url,
    infoOf: (page: (typeof results)[number]) => buildSitePageInfo(page, false),
    depthByUrl: new Map(pages.flatMap(([path, queued]) => (queued === undefined ? [] : [[at(path), queued] as const]))),
    discoverySourceByUrl: new Map(),
    formStatus: new Map(),
    unreached: new Set(),
  } as unknown as CrawledSite);
  return Object.fromEntries([...site.depthByUrl].map(([url, depth]) => [new URL(url).pathname, depth]));
}

describe('the click depth of a finished crawl', () => {
  it('has none for a page only an annotation or a nofollow link names, nor for the pages behind it', () => {
    expect(depths([['/', 0, ['/a', '/members']], ['/a', 1, []], ['/de', 1, ['/de/a']], ['/de/a', 2, []], ['/members', 1, []]], ['/members'])).toEqual({ '/': 0, '/a': 1 });
  });

  it('counts a redirect as no click', () => {
    // The queue found /login over /a and /b before it knew where /account leads
    const found = depths([['/', 0, ['/a', '/account']], ['/account', 1, ['/help'], '/login'], ['/a', 1, ['/b']], ['/b', 2, ['/login']], ['/login', 3, ['/help']], ['/help', 4, []]]);
    expect(found).toEqual({ '/': 0, '/a': 1, '/account': 1, '/login': 1, '/b': 2, '/help': 2 });
  });
});
