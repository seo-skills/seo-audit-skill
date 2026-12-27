/**
 * The site-wide link graph of the pages a crawl returned.
 */
import { onlyRedirects } from '../pages/redirect-pages.js';
import { withUpperCaseEscapes } from '../rules/url-text.js';
import type { UrlObservation, DiscoverySource, SitePageInfo, SiteContext, InboundEdge } from '../types.js';
import type { CrawledPage } from './crawl-types.js';
import type { CrawlLanding } from './landing.js';
import type { CrawlScope } from './scope.js';

/** What a crawl holds once it is over, as the graph is built from it */
export interface CrawledSite {
  results: readonly CrawledPage[];
  /** Normalised entry URL, the root of the depth measurement */
  entryUrl: string;
  /** Where the start URL landed; null when it never answered */
  landing: CrawlLanding | null;
  scope: CrawlScope;
  /** A URL as its page key */
  normalizeUrl: (url: string) => string;
  /** One page's record, as the crawl took it */
  infoOf: (page: CrawledPage) => SitePageInfo;
  /** Kept by reference: with a wider scope its depths are shortened here */
  depthByUrl: Map<string, number>;
  discoverySourceByUrl: Map<string, Set<DiscoverySource>>;
  formStatus: Map<string, UrlObservation>;
  /** Page keys no link from the start page led the crawl to */
  unreached: ReadonlySet<string>;
}

/**
 * Build the site-wide link graph from the pages just crawled.
 *
 * Unlike discovery, this includes nofollow links and links the URL filter
 * excluded from crawling: a page that is linked is not orphaned regardless
 * of whether we chose to follow the link. Self-links are ignored so a page
 * cannot be its own inbound reference.
 *
 * @returns The graph, shared by reference across every page's context
 */
export function buildSiteGraph(crawl: CrawledSite): SiteContext {
  const inboundLinksByUrl = new Map<string, Set<string>>();
  const outboundLinksByUrl = new Map<string, Set<string>>();
  const inboundEdgesByUrl = new Map<string, InboundEdge[]>();
  const pages = new Map<string, SitePageInfo>();
  const redirectTargetByUrl = new Map<string, string>();
  let pageCount = 0;

  // A crawl that moved to where its start URL landed has one start page
  // with two URLs: the one requested, and the one that served it, which is
  // the one its own canonical, the other pages' links and hreflang
  // alternates, and the sitemap name. The serving URL is its key here and
  // the requested one folds into it, so every record and lookup agrees.
  const startKey = crawl.landing?.adopted ? crawl.normalizeUrl(crawl.landing.landed) : crawl.entryUrl;
  // Keys stay as the pages were linked. A URL that differs from a crawled one
  // only in the case of its escapes (`%c3`, `%C3`) is that page: RFC 3986, 2.1
  const crawled = new Set<string>();
  const byEscapes = new Map<string, string>();
  const keyOf = (url: string): string => {
    let key = crawl.normalizeUrl(url);
    if (key.includes('%') && !crawled.has(key)) key = byEscapes.get(withUpperCaseEscapes(key)) ?? key;
    return key === crawl.entryUrl ? startKey : key;
  };
  for (const page of crawl.results) {
    const key = crawl.normalizeUrl(page.url);
    crawled.add(key);
    if (key.includes('%') && !byEscapes.has(withUpperCaseEscapes(key))) byEscapes.set(withUpperCaseEscapes(key), key);
  }

  for (const page of crawl.results) {
    const from = keyOf(page.url);
    // Where this URL's redirects ended, so an alias can be folded into it
    const chain = page.context?.redirectChain;
    if (chain && chain.length > 1) {
      const final = keyOf(chain[chain.length - 1].url);
      if (final !== from) redirectTargetByUrl.set(from, final);
    }
    // Recorded for every result, including failed fetches (statusCode 0):
    // sitemap cross-reference rules need to see those too. Cheap primitives
    // only — no HTML is retained.
    pages.set(from, crawl.infoOf(page));

    // A page that redirected off the host is not the site's, and a file is none: no page, no links
    if (page.error || page.offHost || page.notHtml) continue;
    pageCount++;

    const targets = new Set<string>();

    for (const link of page.context.links) {
      if (!link.isInternal) continue;

      const to = keyOf(link.href);
      if (to === from) continue;
      if (!crawl.scope.covers(to)) continue;

      targets.add(to);
      let inbound = inboundLinksByUrl.get(to);
      if (!inbound) {
        inbound = new Set<string>();
        inboundLinksByUrl.set(to, inbound);
      }
      inbound.add(from);

      let edges = inboundEdgesByUrl.get(to);
      if (!edges) {
        edges = [];
        inboundEdgesByUrl.set(to, edges);
      }
      edges.push({
        from,
        nofollow: link.isNoFollow,
        anchor: link.text.trim() || (link.imageAlt ?? ''),
        chrome: link.inChrome === true,
      });
    }

    outboundLinksByUrl.set(from, targets);
  }

  if (crawl.scope.wide) shortenDepths(crawl.depthByUrl, inboundEdgesByUrl);
  const unreached = unreachedKeys(crawl.unreached, inboundLinksByUrl);

  const site: SiteContext = {
    entryUrl: startKey,
    ...(crawl.landing && { origin: crawl.landing.origin }),
    pageCount,
    depthByUrl: crawl.depthByUrl,
    inboundLinksByUrl,
    outboundLinksByUrl,
    pages,
    discoverySourceByUrl: crawl.discoverySourceByUrl,
    inboundEdgesByUrl,
    redirectTargetByUrl,
    formStatus: crawl.formStatus,
    normalize: keyOf,
    ...(unreached.size > 0 && { unreached }),
  };
  // A page counts once, whatever URLs of the crawl lead to it
  for (const page of crawl.results) if (!page.error && !page.offHost && onlyRedirects({ url: page.url, site })) site.pageCount--;
  return site;
}

/**
 * The page keys no crawled page the links lead to links to. A sitemap page
 * that such a page does link to (with a nofollow link, which the crawl does
 * not follow) is reached, and so is what it links to.
 */
function unreachedKeys(found: ReadonlySet<string>, inbound: ReadonlyMap<string, ReadonlySet<string>>): Set<string> {
  const unreached = new Set(found);
  for (let changed = unreached.size > 0; changed; ) {
    changed = false;
    for (const key of unreached) {
      for (const from of inbound.get(key) ?? []) {
        if (unreached.has(from)) continue;
        unreached.delete(key);
        changed = true;
        break;
      }
    }
  }
  return unreached;
}

/**
 * Hosts take turns by their delays, not by depth, so a page may be found
 * first over a longer way. Once every link is known, each page's depth is
 * the shortest one along followed links.
 */
function shortenDepths(depthByUrl: Map<string, number>, edges: ReadonlyMap<string, readonly InboundEdge[]>): void {
  const outbound = new Map<string, string[]>();
  for (const [to, inbound] of edges) {
    if (!depthByUrl.has(to)) continue;
    for (const { from, nofollow } of inbound) {
      if (nofollow || !depthByUrl.has(from)) continue;
      const targets = outbound.get(from);
      if (targets) targets.push(to);
      else outbound.set(from, [to]);
    }
  }
  const levels: string[][] = [];
  for (const [key, depth] of depthByUrl) (levels[depth] ??= []).push(key);
  for (let depth = 0; depth < levels.length; depth++) {
    for (const from of levels[depth] ?? []) {
      if (depthByUrl.get(from) !== depth) continue;
      for (const to of outbound.get(from) ?? []) {
        if (depthByUrl.get(to)! <= depth + 1) continue;
        depthByUrl.set(to, depth + 1);
        (levels[depth + 1] ??= []).push(to);
      }
    }
  }
}
