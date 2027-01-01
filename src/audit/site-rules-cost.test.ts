/**
 * What the rules that read the whole crawl cost. Each runs once a page, so
 * one that walks every other page each time makes a crawl's cost grow with
 * the square of its size: +6 s at 2,000 pages, from three rules. Entries read
 * are counted instead of seconds, which no busy machine can change.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { AuditContext, DiscoverySource, InboundEdge, SiteContext, SitemapEntry } from '../types.js';
import { loadAllRules } from '../rules/loader.js';
import type { UrlService } from '../net/url-service.js';
import { getRuleById } from '../rules/registry.js';
import { createTestSite } from '../testing/test-context.js';
import { SITE_ON_SOME_PAGES, SITE_RULES } from './site-rules.js';

let reads = 0;

/** A map that counts the entries walked; a lookup by key is free */
class CountingMap<K, V> extends Map<K, V> {
  private *counted<T>(entries: Iterable<T>): Generator<T> {
    for (const entry of entries) {
      reads++;
      yield entry;
    }
  }
  override [Symbol.iterator]() {
    return this.counted(super.entries()) as unknown as MapIterator<[K, V]>;
  }
  override entries() {
    return this[Symbol.iterator]();
  }
  override keys() {
    return this.counted(super.keys()) as unknown as MapIterator<K>;
  }
  override values() {
    return this.counted(super.values()) as unknown as MapIterator<V>;
  }
  override forEach(each: (value: V, key: K, map: Map<K, V>) => void) {
    for (const [key, value] of this) each(value, key, this);
  }
}

/** A list that counts the entries walked, by whatever method; the length is free */
const countingList = <T>(list: T[]): T[] =>
  new Proxy(list, {
    get(target, name, self) {
      if (typeof name === 'string' && /^\d+$/.test(name)) reads++;
      return Reflect.get(target, name, self);
    },
  });

const HOST = 'https://example.com';
const page = (i: number, of: number) => `<html lang="en"><head><title>Page ${i} | Brand</title>
<link rel="canonical" href="/p/${i}"><link rel="alternate" hreflang="en" href="/p/${i}"><link rel="alternate" hreflang="de" href="/p/${(i + 1) % of}">
<script type="application/ld+json">{"@type":"Organization","@id":"${HOST}/#org","name":"Brand","telephone":"+1 555 0100","address":"1 Main St"}</script>
</head><body><h1>Page ${i}</h1><p>${`Words of page ${i} that nobody else has. `.repeat(20)}</p></body></html>`;

async function crawlOf(size: number): Promise<AuditContext[]> {
  const pages = Array.from({ length: size }, (_, i) => ({ url: `${HOST}/p/${i}`, html: page(i, size) }));
  // One URL in ten redirects to a page
  for (let i = 0; i < size; i += 10) pages.push({ url: `${HOST}/old/${i}`, html: page(i, size), redirectsTo: `${HOST}/p/${i}` } as (typeof pages)[number]);
  const { site, contexts } = await createTestSite(pages);
  const links: InboundEdge[] = [{ from: `${HOST}/p/0`, nofollow: false, anchor: 'Read', chrome: false }];
  const keys = [...site.pages!.keys()];
  const shared: SiteContext = Object.assign(site, {
    pages: new CountingMap(site.pages),
    inboundLinksByUrl: new CountingMap(keys.slice(1).map((key) => [key, new Set([`${HOST}/p/0`])])),
    inboundEdgesByUrl: new CountingMap(keys.slice(1).map((key) => [key, links])),
    discoverySourceByUrl: new CountingMap(keys.map((key) => [key, new Set<DiscoverySource>(['link', 'sitemap'])])),
  });
  // A tenth of the sitemap was not crawled, and one URL nobody links to
  const listed = countingList([...keys, ...Array.from({ length: size / 10 }, (_, i) => `${HOST}/unread/${i}`)]);
  const entries = countingList(listed.map((loc) => ({ loc, lastmod: '2026-01-01' })) as SitemapEntry[]);
  const sitemap = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${keys.map((loc) => `<url><loc>${loc}</loc></url>`).join('')}</urlset>`;
  const robots = { url: `${HOST}/robots.txt`, origin: HOST, status: 200, outcome: 'ok', content: 'User-agent: *\nDisallow: /private\n' } as AuditContext['robotsTxt'];
  return [...contexts.values()].map((context) =>
    Object.assign(context, { site: shared, urls: noNetwork, sitemapUrls: listed, sitemapEntries: entries, sitemapContent: sitemap, sitemapComplete: true, robotsTxt: robots })
  );
}

/** Entries of the crawl each rule read, all pages together */
async function readsPerRule(size: number): Promise<Map<string, number>> {
  const contexts = await crawlOf(size);
  const cost = new Map<string, number>();
  for (const id of SITE_RULES) {
    reads = 0;
    for (const context of contexts) {
      try {
        await getRuleById(id)!.run(context);
      } catch {
        // A rule that needs an answer from the network has none here
      }
    }
    cost.set(id, reads);
  }
  return cost;
}

/** Requests go nowhere: only what a rule reads of the crawl is of interest */
const noNetwork = new Proxy({} as UrlService, {
  get: () => () => {
    throw new Error('no requests in this test');
  },
});

describe('the rules that read the whole crawl', () => {
  beforeAll(() => loadAllRules());

  it('cost four times as much for four times the pages, not sixteen', async () => {
    const small = await readsPerRule(20);
    const large = await readsPerRule(80);
    const grew = [...large].filter(([id, cost]) => cost > 6 * Math.max(small.get(id)!, 22)).map(([id, cost]) => `${id}: ${small.get(id)} -> ${cost}`);
    expect(grew, 'work over the whole crawl belongs in oncePerCrawl()').toEqual([]);
    // The rules this was found in do read the crawl here
    for (const id of ['content-title-pattern', 'i18n-hreflang-incoming-invalid', 'crawl-hreflang-incoming-conflict', 'crawl-isolated-url', 'schema-entity-split', 'crawl-sitemap-non-canonical', 'crawl-sitemap-duplicate-urls']) {
      expect(small.get(id), id).toBeLessThanOrEqual(8 * 22);
    }
  });

  it('read it once for all copies of a page, however many ask where their canonical leads', async () => {
    const walked = async (size: number): Promise<number> => {
      const copy = (path: string) => ({ url: `${HOST}${path}`, html: `<html lang="en"><head><title>Lamps</title><link rel="canonical" href="/start-page"></head><body><h1>Lamps</h1><p>Two lamps.</p></body></html>` });
      const { site, contexts } = await createTestSite([copy('/'), ...Array.from({ length: size }, (_, i) => copy(`/copy-${i}`))]);
      site.pages = new CountingMap(site.pages);
      reads = 0;
      for (const id of SITE_ON_SOME_PAGES) for (const context of contexts.values()) await getRuleById(id)!.run(context);
      return reads;
    };
    expect(await walked(20)).toBe(21);
    expect(await walked(80)).toBe(81);
  });
});
