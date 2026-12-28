import { describe, it, expect } from 'vitest';
import { MAX_SITEMAP_CHECKS, planSitemapChecks, sitemapCheckCap, summarizeSitemapChecks } from './sitemap-checks.js';
import { atOrigin } from '../site/address-scheme.js';
import { countedChecks, crawlDelayNotice } from './preflight.js';
import type { RobotsSnapshot } from './robots.js';
import type { SitemapFetchResult } from '../types.js';

const S = 'https://example.com';

/** A sitemap read from an index with these children, each listing its URLs */
function sitemap(children: Record<string, string[]>, unread: string[] = []): Pick<SitemapFetchResult, 'urls' | 'documents' | 'urlSources' | 'gaps'> {
  const urls: string[] = [];
  const urlSources = new Map<string, string[]>();
  const documents = [{ url: `${S}/sitemap.xml`, isIndex: true }];
  for (const [child, list] of Object.entries(children)) {
    documents.push({ url: child, isIndex: false });
    for (const url of list) {
      urls.push(url);
      urlSources.set(url, [...(urlSources.get(url) ?? []), child]);
    }
  }
  return {
    urls,
    documents,
    urlSources,
    gaps: unread.map((url) => ({ kind: 'unread', url })),
  } as unknown as Pick<SitemapFetchResult, 'urls' | 'documents' | 'urlSources' | 'gaps'>;
}

const list = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${S}/${prefix}/${i}`);
const yes = () => true;
const no = () => false;

describe('sitemapCheckCap', () => {
  it('is max_pages, never more than 500', () => {
    expect(sitemapCheckCap(10)).toBe(10);
    expect(sitemapCheckCap(500)).toBe(500);
    expect(sitemapCheckCap(5000)).toBe(MAX_SITEMAP_CHECKS);
  });
});

describe('planSitemapChecks', () => {
  it('asks for an http:// listing once, under the scheme of the crawl', () => {
    const file = `${S}/a.xml`;
    const plain = S.replace('https:', 'http:');
    const plan = planSitemapChecks(sitemap({ [file]: [`${plain}/a`, `${S}/a`, `${plain}/b`] }), 10, yes, (url) => url === `${S}/b`, (url) => atOrigin(url, S));
    expect(plan.selected).toEqual([`${S}/a`]);
    expect(plan.perSitemap).toEqual([{ sitemap: file, urls: [`${S}/a`] }]);
  });

  it('takes one URL from each child sitemap in turn, in the order they were read', () => {
    const plan = planSitemapChecks(sitemap({ [`${S}/a.xml`]: list('a', 50), [`${S}/b.xml`]: list('b', 2) }), 5, yes, no);
    expect(plan.selected).toEqual([`${S}/a/0`, `${S}/b/0`, `${S}/a/1`, `${S}/b/1`, `${S}/a/2`]);
    expect(plan.eligible).toBe(52);
    expect(plan.perSitemap.map((p) => [p.sitemap, p.urls.length])).toEqual([
      [`${S}/a.xml`, 50],
      [`${S}/b.xml`, 2],
    ]);
  });

  it('leaves out what the crawl may not request or already observed, and counts a URL once', () => {
    const shared = `${S}/shared`;
    const plan = planSitemapChecks(
      sitemap({ [`${S}/a.xml`]: [`${S}/seen`, `${S}/out`, shared], [`${S}/b.xml`]: [shared, `${S}/new`] }),
      10,
      (url) => !url.endsWith('/out'),
      (url) => url.endsWith('/seen')
    );
    expect(plan.selected).toEqual([shared, `${S}/new`]);
    // Counted under the first sitemap that lists it
    expect(plan.perSitemap.map((p) => p.urls)).toEqual([[shared], [`${S}/new`]]);
  });

  it('plans nothing when the cap is 0 or nothing is eligible, and names unread children', () => {
    expect(planSitemapChecks(sitemap({ [`${S}/a.xml`]: list('a', 3) }), 0, yes, no).selected).toEqual([]);
    const plan = planSitemapChecks(sitemap({ [`${S}/a.xml`]: list('a', 3) }, [`${S}/c.xml`]), 10, no, no);
    expect(plan).toMatchObject({ selected: [], eligible: 0, unread: [`${S}/c.xml`] });
  });

  it('summarizes what was checked per sitemap, and what the time limit left', () => {
    const plan = planSitemapChecks(sitemap({ [`${S}/a.xml`]: list('a', 3), [`${S}/b.xml`]: list('b', 3) }), 4, yes, no);
    const summary = summarizeSitemapChecks(plan, new Set([`${S}/a/0`, `${S}/b/0`, `${S}/a/1`]));
    expect(summary).toEqual({
      enabled: true,
      eligible: 6,
      cap: 4,
      checked: 3,
      notChecked: 1,
      givenUp: 0,
      perSitemap: [
        { sitemap: `${S}/a.xml`, eligible: 3, checked: 2 },
        { sitemap: `${S}/b.xml`, eligible: 3, checked: 1 },
      ],
      unread: [],
    });
    // URLs skipped on a host the crawl gave up on are not the time limit's
    expect(summarizeSitemapChecks(plan, new Set([`${S}/a/0`]), 2)).toMatchObject({ checked: 1, notChecked: 1, givenUp: 2 });
  });
});

describe('the Crawl-delay estimate', () => {
  const robots: RobotsSnapshot = { origin: S, outcome: 'ok', status: 200, url: `${S}/robots.txt`, content: 'User-agent: *\nCrawl-delay: 2\n' };

  it('counts the status checks after the pages', () => {
    expect(crawlDelayNotice(robots, 10, 0)?.projectedMs).toBe(9 * 2000);
    // 10 pages, up to 10 other linked forms and up to 10 sitemap URLs
    expect(crawlDelayNotice(robots, 10, 0, 20)?.projectedMs).toBe(29 * 2000);
  });

  it('names each kind of check it counts', () => {
    expect(countedChecks({ formChecks: 10, sitemapChecks: 10 })).toBe('10 link-form checks and 10 sitemap URL checks');
    expect(countedChecks({ formChecks: 10 })).toBe('10 link-form checks');
    expect(countedChecks({ sitemapChecks: 4 })).toBe('4 sitemap URL checks');
    expect(countedChecks({})).toBe('');
  });
});
