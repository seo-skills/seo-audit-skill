/**
 * What a crawl could not do, said once it is over.
 */
import { stripUserinfo } from './url-filter.js';
import type { CrawledPage, CrawlReport, CrawlHostReport } from './crawl-types.js';
import { OFF_HOST_SAMPLE, NOT_HTML_SAMPLE } from './crawl-limits.js';
import { notHtmlAnswers } from './site-page-info.js';
import { type CrawlScope, hostOf } from './scope.js';
import type { HostPacing } from './host-pacing.js';
import type { CrawledHosts } from './crawled-hosts.js';

export function emptyReport(): CrawlReport {
  return {
    rateLimitedPages: [],
    rateLimitedHosts: [],
    notFetched: [],
    pastLimit: 0,
    abandonedHosts: [],
    crawlDelay: null,
    stoppedByDeadline: false,
    stoppedByMemory: false,
    loops: 0,
    robotsBlocked: 0,
    robotsBlockedSample: [],
    offHost: 0,
    offHostSample: [],
  };
}

/** What a crawl holds when it ends, as its report is closed from it */
export interface EndedCrawl {
  results: readonly CrawledPage[];
  maxPages: number;
  /** Forms queued and never fetched, the hosts at their page limit aside */
  left: readonly string[];
  /** How many forms each host at its page limit held back */
  heldBack: ReadonlyMap<string, number>;
  /** Hosts of the same domain the crawl does not cover, with the pages and links that name them */
  outOfScope: ReadonlyMap<string, { pages: number; links: number }>;
  /** Whether no link from the start page led the crawl to this page */
  isUnreached: (page: CrawledPage) => boolean;
  scope: CrawlScope;
  pacing: HostPacing;
  hosts: CrawledHosts;
}

/**
 * Close the report: what was queued and never requested, per-host counts.
 *
 * A link left in the queue is a gap only when something cut the crawl
 * short: the time limit, the heap limit, or its host given up. A crawl that stopped at its
 * page limit found more links than it had pages to spend, and is complete.
 */
export function closeReport(report: CrawlReport, crawl: EndedCrawl): void {
  const { results, left, pacing } = crawl;
  // Counted from the results, where a loop that a working form of the same
  // page replaced no longer stands
  report.loops = results.filter((page) => page.redirectLoop).length;
  const offHost = results.filter((page) => page.offHost);
  report.offHost = offHost.length;
  report.offHostSample = offHost.slice(0, OFF_HOST_SAMPLE).map((page) => stripUserinfo(page.url));
  const files = results.filter((page) => page.notHtml);
  report.notHtml = files.length;
  report.notHtmlSample = notHtmlAnswers(files.slice(0, NOT_HTML_SAMPLE));
  for (const url of left) {
    if (report.stoppedByDeadline || report.stoppedByMemory || pacing.known(hostOf(url))?.abandoned) {
      report.notFetched.push(url);
    }
  }
  if (results.length >= crawl.maxPages) report.pastLimit = left.length;
  if (crawl.scope.wide) report.hosts = hostReports(crawl);
  report.outOfScope = [...crawl.outOfScope]
    .map(([host, seen]) => ({ host, ...seen, ...(crawl.scope.isExcluded(host) && { excluded: true }) }))
    .sort((a, b) => b.pages - a.pages || b.links - a.links || a.host.localeCompare(b.host));
  report.sitemapPages = results.filter(crawl.isUnreached).length;
  // Coverage is measured against what the crawl would have fetched: no more
  // than the pages its budget had left, however many links were queued
  const budget = Math.max(0, crawl.maxPages - results.length);
  if (report.notFetched.length > budget) report.notFetched.length = budget;
  for (const [host, state] of pacing.states()) {
    if (state.rateLimitedPages > 0) {
      report.rateLimitedHosts.push({ host, pages: state.rateLimitedPages, lastRetryAfterS: state.lastRetryAfterS });
    }
    if (state.abandoned) report.abandonedHosts.push(host);
  }
}

/** What each covered host gave, the hosts named in `hosts` that no page led to included */
function hostReports({ results, heldBack, scope, pacing, hosts }: EndedCrawl): CrawlHostReport[] {
  const pages = new Map<string, number>(hosts.hostNames().map((host) => [host, 0]));
  for (const page of results) {
    if (page.offHost || page.notHtml) continue;
    const host = hosts.hostOfPage(page);
    pages.set(host, (pages.get(host) ?? 0) + 1);
  }
  const seen = new Set([...pages.keys()].map((host) => new URL(`http://${host}`).hostname));
  for (const name of scope.named) if (!seen.has(name) && scope.includes(name)) pages.set(name, 0);
  return [...pages]
    .map(([host, count]) => {
      const delay = pacing.crawlDelayOf(host);
      const robots = hosts.robotsOf(host);
      return {
        host,
        pages: count,
        ...(delay > 0 && { crawlDelayMs: delay }),
        ...(robots?.outcome === 'error' && { robotsTxtProblem: robots.problem ?? `HTTP ${robots.status}` }),
        ...(heldBack.has(host) && { notCrawled: heldBack.get(host)! }),
      };
    })
    .sort((a, b) => b.pages - a.pages);
}
