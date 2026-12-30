import { crawlOf, oncePerCrawl, pageOutcome, pageStatus } from '../../site/groups.js';
import { addressesOf, landingKey, redirectsTo } from '../../site/redirect-aliases.js';
import type { AuditContext, SiteContext, SitePageInfo } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';

/**
 * Shared helpers for crawl-mode rules that cross-reference per-page crawl
 * state (`SiteContext.pages`) — canonical targets, hreflang targets and
 * robots.txt disallowed flags that only exist once a crawl has fetched the
 * other side of the relationship.
 */

/**
 * The crawl record for the page currently being audited, when present.
 */
export function getOwnPageInfo(context: AuditContext): SitePageInfo | undefined {
  const site = context.site;
  if (!site?.pages) return undefined;
  return site.pages.get(site.normalize(context.url));
}

/**
 * The page's canonical target as an absolute URL.
 *
 * Prefers the crawl record (already resolved by the crawler); falls back to
 * parsing the tag from the current page. Returns undefined when no canonical
 * is declared, null when one was declared but could not be resolved.
 */
export function resolveCanonical(context: AuditContext): string | null | undefined {
  const info = getOwnPageInfo(context);
  if (info && info.canonical !== undefined) return info.canonical;

  const href = context.$('link[rel="canonical"]').attr('href');
  if (!href) return undefined;
  try {
    return new URL(href, baseUrlOf(context)).href;
  } catch {
    return null;
  }
}

/**
 * The page's outgoing hreflang annotations (code → absolute target URL).
 *
 * Prefers the crawl record; falls back to parsing the tags from the current
 * page. Unresolvable hrefs are dropped, matching the crawler's behaviour.
 */
export function resolveHreflangOut(context: AuditContext): Record<string, string> {
  const info = getOwnPageInfo(context);
  if (info) return info.hreflangOut;

  const out: Record<string, string> = {};
  context.$('link[rel="alternate"][hreflang]').each((_, el) => {
    const code = context.$(el).attr('hreflang');
    const href = context.$(el).attr('href');
    if (!code || !href) return;
    try {
      out[code.toLowerCase()] = new URL(href, baseUrlOf(context)).href;
    } catch {
      // Unresolvable target - other rules report invalid hreflang URLs.
    }
  });
  return out;
}

/** An hreflang annotation, seen from the page it names */
export interface IncomingHreflang {
  /** Key of the page that carries it */
  source: string;
  /** As written there */
  code: string;
  /** The source only redirects: its record repeats the annotations of the page it leads to */
  repeated: boolean;
}

const hreflangByTarget = oncePerCrawl((site) => {
  const incoming = new Map<string, IncomingHreflang[]>();
  for (const [source, info] of site.pages ?? []) {
    const annotations = Object.entries(info.hreflangOut);
    if (annotations.length === 0) continue;
    const repeated = redirectsTo(site, source) !== undefined;
    for (const [code, url] of annotations) {
      const target = site.normalize(url);
      const known = incoming.get(target);
      if (known) known.push({ source, code, repeated });
      else incoming.set(target, [{ source, code, repeated }]);
    }
  }
  return incoming;
});

/** The hreflang annotations of the crawl's pages that name a URL, its own included, in crawl order */
export function incomingHreflang(site: SiteContext, url: string): readonly IncomingHreflang[] {
  return hreflangByTarget(site).get(site.normalize(url)) ?? [];
}

/**
 * Look another URL up in the crawl's per-page records.
 */
export function lookupPage(site: SiteContext, url: string): SitePageInfo | undefined {
  return site.pages?.get(site.normalize(url));
}

/** Per crawl and source: how many annotation targets were found and crawled */
const annotationCounts = new WeakMap<object, Map<string, { found: number; crawled: number }>>();

/**
 * How many URLs the crawl found as targets of `source` annotations
 * (`hreflang` alternates or rel=next/prev), and how many of them it fetched.
 * Undefined without the crawl's discovery records.
 */
export function annotationTargets(
  site: SiteContext,
  source: 'hreflang' | 'pagination'
): { found: number; crawled: number } | undefined {
  const discovery = site.discoverySourceByUrl;
  if (!discovery) return undefined;
  let counts = annotationCounts.get(crawlOf(site));
  if (!counts) {
    counts = new Map();
    annotationCounts.set(crawlOf(site), counts);
  }
  let entry = counts.get(source);
  if (!entry) {
    entry = { found: 0, crawled: 0 };
    for (const [url, sources] of discovery) {
      if (!sources.has(source)) continue;
      entry.found++;
      if (site.pages?.has(url)) entry.crawled++;
    }
    counts.set(source, entry);
  }
  return entry;
}

/**
 * Whether two URLs are the same page under the crawl's normalisation.
 */
export function isSameUrl(site: SiteContext, a: string, b: string): boolean {
  return site.normalize(a) === site.normalize(b);
}

/** Upper bound when following canonical targets across pages */
const MAX_CANONICAL_HOPS = 10;

/** The record that speaks for the page a URL leads to, and that page's key */
function landing(site: SiteContext, url: string): { key: string; info: SitePageInfo | undefined } {
  const speaker = addressesOf(site, url).find((address) => site.pages?.has(address) && redirectsTo(site, address) === undefined);
  return { key: landingKey(site, url), info: speaker === undefined ? undefined : site.pages?.get(speaker) };
}

/**
 * The outcome of following a page's canonical target through the crawl's
 * per-page records.
 */
export type CanonicalWalk =
  | { kind: 'none' }
  | { kind: 'self' }
  | { kind: 'ok'; target: string }
  | { kind: 'unknown'; target: string }
  | {
      kind: 'chain';
      target: string;
      targetCanonical: string;
      /** False when the chain left the crawled set before reaching a final destination */
      resolved: boolean;
      /** The status of the page the chain leads to, when that is an error */
      endStatus?: number;
    }
  /** The target answered with an error: there is no page there, and what the error page names as canonical is not its answer */
  | { kind: 'dead'; target: string; info: SitePageInfo }
  | { kind: 'loop'; path: string[] };

/**
 * Follow this page's canonical through `site.pages`.
 *
 * - `none`/`self`: no canonical declared, or it points back at this page.
 * - `ok`: the target was crawled and is a final canonical destination
 *   (self-referencing or undeclared).
 * - `unknown`: the chain leaves the crawled set before any verdict.
 * - `chain`: the immediate target canonicalises onward to a different URL;
 *   `resolved` tells whether the chain reached a final destination inside
 *   the crawled set.
 * - `dead`: the immediate target answered with an error.
 * - `loop`: following targets returns to a page already visited.
 *
 * Each URL stands for the page it leads to: a canonical that redirects back to
 * the page naming it is `self`, and one that redirects elsewhere is read at
 * the page it ends at. That the canonical redirects at all is
 * crawl-canonical-redirect's finding.
 */
export function walkCanonical(context: AuditContext): CanonicalWalk {
  const site = context.site;
  if (!site?.pages) return { kind: 'unknown', target: '' };

  const canonical = resolveCanonical(context);
  if (!canonical) return { kind: 'none' };
  // A canonical naming the URL the page was served from is self-referencing
  const start = landingKey(site, finalUrlOf(context));
  if (landingKey(site, canonical) === start) return { kind: 'self' };

  const path: string[] = [context.url, canonical];
  const visited = new Set<string>([start]);
  let current = canonical;
  // Set when the immediate target canonicalises onward; a loop discovered
  // further along still takes precedence over this verdict.
  let chain: { target: string; targetCanonical: string } | null = null;

  for (let hop = 0; hop < MAX_CANONICAL_HOPS; hop++) {
    const { key, info } = landing(site, current);
    if (visited.has(key)) {
      return { kind: 'loop', path };
    }
    visited.add(key);

    if (!info) {
      return chain
        ? { kind: 'chain', ...chain, resolved: false }
        : { kind: 'unknown', target: current };
    }
    if (pageOutcome(info) === 'error') {
      return chain
        ? { kind: 'chain', ...chain, resolved: true, endStatus: pageStatus(info)! }
        : { kind: 'dead', target: current, info };
    }
    const next = info.canonical;
    if (!next || landingKey(site, next) === key) {
      return chain
        ? { kind: 'chain', ...chain, resolved: true }
        : { kind: 'ok', target: current };
    }
    if (hop === 0) {
      chain = { target: current, targetCanonical: next };
    }
    current = next;
    path.push(current);
  }

  return { kind: 'loop', path };
}
