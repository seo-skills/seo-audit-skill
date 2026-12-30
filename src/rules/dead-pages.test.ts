/**
 * A URL that answers an error is no page to improve. The rules that ask for
 * more or better links to a page, or hold it to its neighbours, used to advise
 * just that for a 404 the site links to.
 */
import { describe, expect, it } from 'vitest';
import './loader.js';
import { getRuleById } from './registry.js';
import { createTestContext } from '../testing/test-context.js';
import { buildSitePageInfo } from '../crawler/crawler.js';
import type { AuditContext, InboundEdge, SiteContext } from '../types.js';

const HOME = 'https://example.com/';
const DEAD = 'https://example.com/guide?page=2';
/** A page of no series: page 2 of a list is linked by its number, from the pager, by design */
const DEAD_GUIDE = 'https://example.com/old-guide';
const HTML = (title: string, words: number) =>
  `<html><head><title>${title}</title></head><body><main><p>${'word '.repeat(words)}</p></main></body></html>`;

/** A crawl in which every rule here has something to say about `/guide?page=2` when it is a page */
function crawl(statusCode: number, edges: Array<Partial<InboundEdge>>, more: Partial<SiteContext> = {}, dead = DEAD): AuditContext {
  const contexts = [
    createTestContext(HTML('Home | Shop', 300), { url: HOME }),
    ...[1, 2, 3, 4, 5].map((n) => createTestContext(HTML(`Page ${n} | Shop`, 300), { url: `https://example.com/docs-${n}` })),
    createTestContext(HTML('Not found', 5), { url: dead, statusCode }),
  ];
  const site: SiteContext = {
    entryUrl: HOME,
    pageCount: contexts.length,
    depthByUrl: new Map([[dead, 9]]),
    inboundLinksByUrl: new Map(edges.length > 0 ? [[dead, new Set([HOME])]] : []),
    outboundLinksByUrl: new Map(),
    inboundEdgesByUrl: new Map([[dead, edges.map((edge) => ({ from: HOME, nofollow: false, anchor: 'The blog', chrome: false, ...edge }))]]),
    discoverySourceByUrl: new Map([[dead, new Set(['sitemap'] as const)]]),
    pages: new Map(contexts.map((context) => [context.url, buildSitePageInfo({ url: context.url, context }, false)])),
    normalize: (url) => url,
    ...more,
  } as SiteContext;
  for (const context of contexts) context.site = site;
  return contexts[contexts.length - 1]!;
}

const CASES: Array<[string, Array<Partial<InboundEdge>>, string?]> = [
  ['links-weak-inbound', [{}]],
  ['links-orphan-pages', []],
  ['links-chrome-inbound', [{ chrome: true }], DEAD_GUIDE],
  ['links-inbound-low-quality', [{ nofollow: true }]],
  ['links-inbound-anchor-text', [{ anchor: 'click here' }], DEAD_GUIDE],
  ['links-inbound-mixed-follow', [{}, { nofollow: true }]],
  ['links-inbound-all-nofollow', [{ nofollow: true }]],
  ['links-depth', [{}]],
  ['crawl-isolated-url', []],
  ['crawl-pagination-isolated', []],
  ['content-title-pattern', [{}]],
  ['content-thin-vs-site', [{}], DEAD_GUIDE],
];

describe('rules that ask to improve a page', () => {
  it.each(CASES)('%s judges a page and not a 404', async (id, edges, dead) => {
    const rule = getRuleById(id)!;
    expect(['warn', 'fail']).toContain((await rule.run(crawl(200, edges, {}, dead))).status);
    for (const status of [403, 404, 500]) {
      expect(await rule.run(crawl(status, edges, {}, dead)), String(status)).toMatchObject({
        status: 'not-measured',
        message: `Not judged: the page returned HTTP ${status}`,
        reason: 'not-compared',
      });
    }
    expect((await rule.run(crawl(0, edges, {}, dead))).message).toBe('Not judged: the page could not be fetched');
  });

  it('leave error pages out of what the site usually does', async () => {
    const page = crawl(200, [{}], {}, DEAD_GUIDE);
    const site = page.site!;
    // Six short 404s would halve the median, and make the short page look usual
    for (let n = 0; n < 6; n++) {
      const url = `https://example.com/gone-${n}`;
      site.pages!.set(url, buildSitePageInfo({ url, context: createTestContext(HTML('Not found - Server', 5), { url, statusCode: 404 }) }, false));
    }
    expect((await getRuleById('content-thin-vs-site')!.run(page)).details).toMatchObject({ median: 300 });
    expect((await getRuleById('content-title-pattern')!.run(page)).details).toMatchObject({ dominant: 'shop', dominantCount: 6 });
  });

  it('do not list an unlinked sitemap URL that answered an error as one to link to', async () => {
    const run = (status: number) => {
      const context = crawl(status, [], { unreached: new Set([DEAD]) });
      context.sitemapUrls = [HOME, DEAD];
      return getRuleById('crawl-sitemap-orphan-urls')!.run(context);
    };
    expect(await run(200)).toMatchObject({ status: 'warn', details: { orphanUrls: [DEAD] } });
    expect(await run(404)).toMatchObject({ status: 'pass', details: { orphanCount: 0, unlinkedErrorUrls: 1 } });
    // One that could not be read may well be a page
    expect(await run(0)).toMatchObject({ status: 'warn', details: { orphanUrls: [DEAD] } });
  });
});
