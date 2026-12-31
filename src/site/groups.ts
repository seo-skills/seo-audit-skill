/**
 * Cross-page comparisons over the finished crawl.
 *
 * Duplicate checks used to keep module-level registries filled as pages were
 * scored, so the first page of a duplicate group passed and only the later
 * ones were flagged, and the answer depended on scoring order. Everything
 * here reads `site.pages`, which is complete before scoring starts, so every
 * member of a group is flagged and the order pages are scored in cannot
 * change a verdict.
 */

import type { RuleOptionSpec, RuleOptionValues, SiteContext, SitePageInfo } from '../types.js';
import { canonicalLanding, landingKey, redirectsTo } from './redirect-aliases.js';
import { findNearDuplicates, MIN_SHINGLES, type NearDuplicateAnalysis } from './near-duplicates.js';

/** Which pages a duplicate check compares */
export interface EligibilityOptions {
  /** Compare later pages of a series too (they repeat the first page's title by design) */
  includePaginated?: boolean;
  /** Compare noindex, robots-blocked and canonicalised pages too */
  includeNonIndexable?: boolean;
}

export type Eligibility = { eligible: true } | { eligible: false; reason: string };

/**
 * How a crawled page's fetch ended, for cross-page checks.
 *
 * `unknown` covers a page that could not be fetched (status 0) or that the
 * site rate-limited: a check must not read either as "broken" or "missing".
 */
export function pageOutcome(info: Pick<SitePageInfo, 'statusCode'> & { rateLimited?: boolean }): 'ok' | 'error' | 'unknown' {
  if (info.rateLimited || info.statusCode === 0) return 'unknown';
  return info.statusCode >= 200 && info.statusCode < 300 ? 'ok' : 'error';
}

/**
 * A crawled page's HTTP status, when the crawl learned it. `null` for a page
 * that timed out or that the site kept rate-limiting: its status says nothing
 * about the page. Cross-page rules read status through this or
 * `pageOutcome()`, never from `SitePageInfo.statusCode` (a test enforces it).
 */
export function pageStatus(info: Pick<SitePageInfo, 'statusCode'> & { rateLimited?: boolean }): number | null {
  return pageOutcome(info) === 'unknown' ? null : info.statusCode;
}

/** The address of a page as the crawl asked for it, from its key: the one that opens it */
export const addressOf = (site: SiteContext, key: string): string => site.pages?.get(key)?.address ?? key;

/**
 * Whether the server turned the crawl's request down: bot protection, or a 401,
 * 403 or 429. A visitor and a search engine may get the page all the same, so
 * a check may say it could not verify the URL, and not that the URL is broken.
 */
export function refusedToCrawl(info: Pick<SitePageInfo, 'statusCode'> & { botProtected?: boolean }): boolean {
  return info.botProtected === true || isRefusal(info.statusCode);
}

/** A status that refuses the one who asks and says nothing about the page */
export const isRefusal = (status: number): boolean => status === 401 || status === 403 || status === 429;

/**
 * Why there is no page here to improve: the URL answered with an error, or the
 * crawl never learned what it answers. `undefined` for a page, and for a URL
 * the crawl has no record of.
 *
 * A check that asks for more links to a page, or for a better title than its
 * neighbours', asks nobody for a 404: what is wrong there is the links that
 * lead to it, which `links-broken-internal` names.
 */
export function noPageHere(site: SiteContext, url: string): string | undefined {
  const info = site.pages?.get(site.normalize(url));
  if (!info || pageOutcome(info) === 'ok') return undefined;
  const status = pageStatus(info);
  return status === null ? 'the page could not be fetched' : `the page returned HTTP ${status}`;
}

/**
 * The canonical a page names when that is another page, as declared. Undefined
 * for a page without one, and for one that names itself, be it in another form
 * of its page key or under a URL that redirects to it.
 */
export function canonicalElsewhere(site: SiteContext, url: string): string | undefined {
  const key = site.normalize(url);
  const canonical = site.pages?.get(key)?.canonical;
  return canonical && canonicalLanding(site, canonical) !== landingKey(site, key) ? canonical : undefined;
}

/**
 * Whether a page takes part in duplicate comparisons, and why not.
 *
 * Mirrors what a search engine would index: a page that returned 200, is not
 * kept out of the index, names itself (or nothing) as canonical, and is not a
 * later page of a series. A page outside that set is not compared at all. Nor
 * is a URL that only redirects: its record repeats the page it leads to.
 */
export function pageEligibility(site: SiteContext, url: string, options: EligibilityOptions = {}): Eligibility {
  const key = site.normalize(url);
  const info = site.pages?.get(key);
  if (!info) return { eligible: false, reason: 'not in the crawl records' };

  const outcome = pageOutcome(info);
  if (outcome === 'unknown') return { eligible: false, reason: 'the page could not be fetched' };
  if (outcome === 'error') return { eligible: false, reason: `the page returned HTTP ${info.statusCode}` };

  const page = redirectsTo(site, key);
  if (page !== undefined) return { eligible: false, reason: `redirects to ${page}` };

  if (!options.includeNonIndexable) {
    if (info.noindex) return { eligible: false, reason: 'noindex' };
    if (info.disallowed) return { eligible: false, reason: 'blocked by robots.txt' };
    const canonical = canonicalElsewhere(site, key);
    if (canonical !== undefined) return { eligible: false, reason: `canonicalised to ${canonical}` };
  }
  if (!options.includePaginated && info.isPaginated) {
    return { eligible: false, reason: 'a later page of a paginated series' };
  }
  return { eligible: true };
}

/** The fields compared by exact value */
export type GroupField = 'title' | 'description' | 'exactContent' | 'h1' | 'ogTitle' | 'ogDescription' | 'twitterTitle' | 'twitterDescription';

/** Trim, collapse whitespace, ignore case */
/** How the duplicate checks compare text: case and runs of whitespace aside */
export function textKey(value: string | undefined): string | undefined {
  const key = value?.toLowerCase().replace(/\s+/g, ' ').trim();
  return key ? key : undefined;
}

function keyOf(field: GroupField, info: SitePageInfo): string | undefined {
  switch (field) {
    case 'title':
      return textKey(info.title);
    case 'description':
      return textKey(info.description);
    case 'ogTitle':
      return textKey(info.ogTitle);
    case 'ogDescription':
      return textKey(info.ogDescription);
    case 'twitterTitle':
      return textKey(info.twitterTitle);
    case 'twitterDescription':
      return textKey(info.twitterDescription);
    case 'h1':
      // Exact text, as the H1 check has always compared it
      return info.h1?.trim() || undefined;
    case 'exactContent':
      return info.contentHash;
  }
}

/**
 * What stands for a crawl in a per-crawl memo. A crawl of several hosts gives
 * each host its own view of one link graph; the graph's maps are shared, so
 * work over the whole graph is done once and not once a host.
 */
export function crawlOf(site: SiteContext): object {
  return site.pages ?? site;
}

/**
 * Work over the whole crawl, done when the first page asks and shared by the
 * rest. A rule runs once a page: whatever it reads of every other page goes
 * through this, or the cost of a crawl grows with the square of its pages.
 * The result is shared, so callers must not change it.
 */
export function oncePerCrawl<T>(compute: (site: SiteContext) => T): (site: SiteContext) => T {
  const known = new WeakMap<object, { value: T }>();
  return (site) => {
    let entry = known.get(crawlOf(site));
    if (!entry) known.set(crawlOf(site), (entry = { value: compute(site) }));
    return entry.value;
  };
}

/**
 * Work over a list every page of a run shares, such as the sitemap's URLs,
 * done once per list. `given` is what else the work reads: another one starts
 * it over.
 */
export function oncePerList<L extends object, G, T>(compute: (list: L, given: G) => T): (list: L, given: G) => T {
  const known = new WeakMap<L, { given: G; value: T }>();
  return (list, given) => {
    let entry = known.get(list);
    if (!entry || entry.given !== given) known.set(list, (entry = { given, value: compute(list, given) }));
    return entry.value;
  };
}

/** Per-crawl memo: key → URLs, for each field and eligibility setting */
const groupCache = new WeakMap<object, Map<string, Map<string, string[]>>>();

function eligibilityKey(options: EligibilityOptions): string {
  return `${options.includePaginated ? 'p' : '-'}${options.includeNonIndexable ? 'n' : '-'}`;
}

function groupsFor(site: SiteContext, field: GroupField, options: EligibilityOptions): Map<string, string[]> {
  let perSite = groupCache.get(crawlOf(site));
  if (!perSite) groupCache.set(crawlOf(site), (perSite = new Map()));
  const cacheKey = `${field}:${eligibilityKey(options)}`;
  const cached = perSite.get(cacheKey);
  if (cached) return cached;

  const groups = new Map<string, string[]>();
  for (const [url, info] of site.pages ?? []) {
    if (!pageEligibility(site, url, options).eligible) continue;
    const key = keyOf(field, info);
    if (key === undefined) continue;
    const urls = groups.get(key);
    if (urls) urls.push(url);
    else groups.set(key, [url]);
  }
  for (const urls of groups.values()) urls.sort();
  perSite.set(cacheKey, groups);
  return groups;
}

/**
 * The other eligible pages sharing this page's value for `field`, sorted.
 *
 * @returns An empty list for a unique value; undefined when the page has no
 *          value for the field
 */
export function duplicatesOf(
  site: SiteContext,
  url: string,
  field: GroupField,
  options: EligibilityOptions = {}
): string[] | undefined {
  const key = site.normalize(url);
  const info = site.pages?.get(key);
  if (!info) return undefined;
  const value = keyOf(field, info);
  if (value === undefined) return undefined;
  const group = groupsFor(site, field, options).get(value) ?? [];
  return group.filter((other) => other !== key);
}

/** For each page, the pages its own hreflang tags name, each under the address it ends at */
const hreflangTargets = oncePerCrawl((site) => {
  const targets = new Map<string, Set<string>>();
  for (const [url, info] of site.pages ?? []) {
    const named = Object.values(info.hreflangOut);
    if (named.length === 0) continue;
    // An address that redirects speaks for the page it leads to
    const key = landingKey(site, url);
    const known = targets.get(key) ?? new Set<string>();
    for (const to of named) known.add(landingKey(site, to));
    targets.set(key, known);
  }
  return targets;
});

/**
 * Whether one of two pages names the other as its version for another language
 * or region. A search engine shows a searcher one of the two, so they do not
 * compete with each other however alike they look.
 */
export function areAlternates(site: SiteContext, a: string, b: string): boolean {
  const [one, two] = [landingKey(site, a), landingKey(site, b)];
  const targets = hreflangTargets(site);
  return targets.get(one)?.has(two) === true || targets.get(two)?.has(one) === true;
}

const nearCache = new WeakMap<object, Map<string, NearDuplicateAnalysis>>();

/**
 * Near-duplicate pairs among eligible pages, computed once per crawl and
 * shared by every page's check.
 */
export function nearDuplicateAnalysis(
  site: SiteContext,
  options: EligibilityOptions,
  above: number
): NearDuplicateAnalysis {
  let perSite = nearCache.get(crawlOf(site));
  if (!perSite) nearCache.set(crawlOf(site), (perSite = new Map()));
  const cacheKey = `${eligibilityKey(options)}:${above}`;
  const cached = perSite.get(cacheKey);
  if (cached) return cached;

  const pages = [];
  for (const [url, info] of site.pages ?? []) {
    if (!info.shingles || info.shingles.length < MIN_SHINGLES) continue;
    if (!pageEligibility(site, url, options).eligible) continue;
    pages.push({ url, shingles: info.shingles, ...(info.proseShingles && { prose: info.proseShingles }) });
  }
  const analysis = findNearDuplicates(pages, above);
  perSite.set(cacheKey, analysis);
  return analysis;
}

/** At most this many URLs are listed in a finding; the total is always given */
export const MAX_LISTED_URLS = 20;

/** The options every duplicate check declares, so a project can widen the comparison */
export const ELIGIBILITY_RULE_OPTIONS: Record<string, RuleOptionSpec> = {
  include_paginated: {
    type: 'boolean',
    default: false,
    description: 'Also compare later pages of a series, which repeat the first page by design',
  },
  include_non_indexable: {
    type: 'boolean',
    default: false,
    description: 'Also compare noindex, robots-blocked and canonicalised pages',
  },
};

/** Read the eligibility options a rule received */
export function eligibilityFrom(options: RuleOptionValues): EligibilityOptions {
  return {
    includePaginated: options.include_paginated === true,
    includeNonIndexable: options.include_non_indexable === true,
  };
}

/** A capped list of URLs for a finding's details, with the total */
export function listedUrls(urls: string[]): { urls: string[]; total: number } {
  return { urls: urls.slice(0, MAX_LISTED_URLS), total: urls.length };
}
