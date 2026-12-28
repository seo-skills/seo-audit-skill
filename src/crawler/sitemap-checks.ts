/**
 * Which sitemap URLs a crawl checks after its pages: the ones on its origin
 * it would request and did not, up to a cap, shared out across the child
 * sitemaps so no section goes unsampled while another has URLs left.
 */
import type { SitemapCheckSummary, SitemapFetchResult } from '../types.js';

/** The most sitemap URLs one crawl checks, whatever `max_pages` says */
export const MAX_SITEMAP_CHECKS = 500;

/** How many sitemap URLs a crawl of `maxPages` pages checks at most */
export function sitemapCheckCap(maxPages: number): number {
  return Math.min(MAX_SITEMAP_CHECKS, maxPages);
}

export interface SitemapCheckPlan {
  /** The URLs to check, in the order to check them */
  selected: string[];
  /** Eligible URLs per child sitemap, in the order the sitemaps were read */
  perSitemap: Array<{ sitemap: string; urls: string[] }>;
  eligible: number;
  cap: number;
  /** Child sitemaps listed and not read */
  unread: string[];
}

/**
 * Plan the checks.
 *
 * A URL is eligible when the crawl would request it (`mayRequest`: its
 * origin, URL patterns and robots.txt) and did not (`observed`). Each is
 * counted under the first sitemap that lists it. Selection takes one URL
 * from each sitemap in turn, in the order the sitemaps were read and the
 * order each lists its URLs, so every run picks the same URLs and a long
 * first sitemap does not use up the cap before the second is sampled.
 * `asRequested` writes a listed URL under the scheme the crawl asks its host on.
 */
export function planSitemapChecks(
  sitemap: Pick<SitemapFetchResult, 'urls' | 'documents' | 'urlSources' | 'gaps'>,
  cap: number,
  mayRequest: (url: string) => boolean,
  observed: (url: string) => boolean,
  asRequested: (url: string) => string = (url) => url
): SitemapCheckPlan {
  const order = sitemap.documents.filter((doc) => !doc.isIndex).map((doc) => doc.url);
  const bySitemap = new Map<string, string[]>(order.map((url) => [url, []]));
  const seen = new Set<string>();
  for (const listed of sitemap.urls) {
    const url = asRequested(listed);
    if (seen.has(url)) continue;
    seen.add(url);
    if (!mayRequest(url) || observed(url)) continue;
    const source = sitemap.urlSources?.get(listed)?.[0] ?? order[0] ?? '';
    let list = bySitemap.get(source);
    if (!list) {
      list = [];
      bySitemap.set(source, list);
    }
    list.push(url);
  }

  const perSitemap = [...bySitemap].map(([url, urls]) => ({ sitemap: url, urls }));
  const selected: string[] = [];
  for (let round = 0; selected.length < cap; round++) {
    let took = false;
    for (const { urls } of perSitemap) {
      if (round >= urls.length) continue;
      selected.push(urls[round]);
      took = true;
      if (selected.length >= cap) break;
    }
    if (!took) break;
  }

  return {
    selected,
    perSitemap,
    eligible: perSitemap.reduce((sum, entry) => sum + entry.urls.length, 0),
    cap,
    unread: sitemap.gaps.flatMap((gap) => (gap.kind === 'unread' ? [gap.url] : [])),
  };
}

/**
 * The summary a crawl keeps once the planned checks ran (or were cut short).
 * `givenUp` of the planned URLs were skipped because their host was given
 * up; the rest that were not checked, the time limit left.
 */
export function summarizeSitemapChecks(plan: SitemapCheckPlan, checked: ReadonlySet<string>, givenUp = 0): SitemapCheckSummary {
  return {
    enabled: true,
    eligible: plan.eligible,
    cap: plan.cap,
    checked: checked.size,
    notChecked: plan.selected.length - checked.size - givenUp,
    givenUp,
    perSitemap: plan.perSitemap.map(({ sitemap, urls }) => ({
      sitemap,
      eligible: urls.length,
      checked: urls.filter((url) => checked.has(url)).length,
    })),
    unread: plan.unread,
  };
}

/**
 * "Checked 3 of 10 sitemap URLs the crawl did not reach before the time
 * limit", or null when every planned check ran. Names what cut them short:
 * the time limit, a host the crawl had given up on, or both.
 */
export function checksCutShort(checks: SitemapCheckSummary): string | null {
  const givenUp = checks.givenUp ?? 0;
  if (!checks.enabled || (checks.notChecked === 0 && givenUp === 0)) return null;
  const head = `Checked ${checks.checked} of ${checks.checked + checks.notChecked + givenUp} sitemap URLs the crawl did not reach`;
  if (givenUp === 0) return `${head} before the time limit`;
  const host = `${givenUp} on a host the crawl gave up on after repeated failures`;
  return checks.notChecked === 0 ? `${head}; ${host}` : `${head}; ${checks.notChecked} not checked before the time limit, ${host}`;
}
