/**
 * The site-wide link graph of the pages a crawl returned.
 */
import { stripUserinfo } from './url-filter.js';
import { onlyRedirects } from '../pages/redirect-pages.js';
import { withUpperCaseEscapes } from '../rules/url-text.js';
import type { AuditContext, UrlObservation, DiscoverySource, SitePageInfo, SiteContext, InboundEdge } from '../types.js';
import { findMissingFiles } from '../site/missing-files.js';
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
  /** The queue's depths. Kept by reference: clicks along followed links take their place here */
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
    const info = crawl.infoOf(page);
    pages.set(from, page.url === from ? info : { ...info, address: stripUserinfo(page.url) });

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

  measureDepths(crawl.depthByUrl, {
    start: [startKey, crawl.entryUrl],
    pages: pages.keys(),
    edges: inboundEdgesByUrl,
    redirects: redirectTargetByUrl,
  });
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
  const read: AuditContext[] = [];
  for (const page of crawl.results) {
    if (page.error || page.offHost) continue;
    if (onlyRedirects({ url: page.url, site })) site.pageCount--;
    else if (!page.notHtml) read.push(page.context);
  }
  const missingFiles = findMissingFiles(read);
  if (missingFiles.size > 0) site.missingFiles = missingFiles;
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
 * Clicks from the start page to each page of the crawl, over followed links
 * alone. A URL that redirects is as far as the page it leads to. What a crawl
 * found another way (an hreflang alternate, a rel=next, a canonical, the
 * sitemap) has a place in its queue and no way to click there, so it gets no
 * depth. Hosts take turns by their delays, so the way a page was found first
 * need not be the shortest either.
 *
 * `depthByUrl` is rewritten: until now it held the queue's own order.
 */
function measureDepths(
  depthByUrl: Map<string, number>,
  { start, pages, edges, redirects }: {
    /** Every key of the start page */
    start: readonly string[];
    pages: Iterable<string>;
    edges: ReadonlyMap<string, readonly InboundEdge[]>;
    redirects: ReadonlyMap<string, string>;
  }
): void {
  const known = new Set([...depthByUrl.keys(), ...pages, ...start]);
  const outbound = new Map<string, string[]>();
  for (const [to, inbound] of edges) {
    if (!known.has(to)) continue;
    for (const { from, nofollow } of inbound) {
      if (nofollow) continue;
      const targets = outbound.get(from);
      if (targets) targets.push(to);
      else outbound.set(from, [to]);
    }
  }
  depthByUrl.clear();
  const reached: string[] = [];
  const reach = (first: string, depth: number) => {
    for (let key: string | undefined = first; key !== undefined && known.has(key) && !depthByUrl.has(key); key = redirects.get(key)) {
      depthByUrl.set(key, depth);
      reached.push(key);
    }
  };
  for (const key of start) reach(key, 0);
  // The list grows while it is read: pages come in order of their distance
  for (const from of reached) for (const to of outbound.get(from) ?? []) reach(to, depthByUrl.get(from)! + 1);
}
