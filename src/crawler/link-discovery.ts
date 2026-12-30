/**
 * What a fetched page tells the crawl about other URLs: its links, its
 * canonical, its redirect hops, its hreflang alternates and rel=next/prev.
 * Each is noted as discovered, and handed to the queue when the crawl may
 * fetch it.
 */
import type { DiscoverySource, AuditContext } from '../types.js';
import { type UrlFilter, stripUserinfo, baseUrlOf } from './url-filter.js';
import type { RobotsMatcher } from './robots.js';
import type { CrawlReport } from './crawl-types.js';
import { ROBOTS_BLOCKED_SAMPLE } from './crawl-limits.js';
import { type CrawlScope, bareHost, withoutPort } from './scope.js';
import type { PageQueue } from './page-queue.js';

const NON_HTML_EXTENSIONS = [
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.zip', '.rar', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z',
  // Installers and disk images: a download page links one per system, each tens of megabytes
  '.exe', '.msi', '.pkg', '.dmg', '.deb', '.rpm', '.apk', '.iso',
  '.jpg', '.jpeg', '.png', '.gif', '.svg', '.webp', '.ico',
  '.mp3', '.mp4', '.avi', '.mov', '.wmv',
  '.css', '.js', '.json', '.xml',
];

/**
 * Check if URL points to a non-HTML resource
 */
export function isNonHtmlResource(url: string): boolean {
  try {
    const urlObj = new URL(url);
    const pathname = urlObj.pathname.toLowerCase();
    // Cloudflare's own endpoints on every host it serves: the address a hidden
    // e-mail link leads to, image resizing, challenges. None is a page
    if (pathname.startsWith('/cdn-cgi/')) return true;
    return NON_HTML_EXTENSIONS.some(ext => pathname.endsWith(ext));
  } catch {
    return false;
  }
}

export class LinkDiscovery {
  /** How each normalised URL was discovered (link, canonical, redirect, entry) */
  readonly sourceByUrl: Map<string, Set<DiscoverySource>> = new Map();
  /** Hosts of the same domain the crawl does not cover, with the pages and links that name them */
  readonly outOfScope = new Map<string, { pages: number; links: number }>();
  /** Robots-blocked link targets already counted */
  private robotsBlockedSeen = new Set<string>();
  private report!: CrawlReport;

  /** @param matcherFor - The robots.txt rules for a URL; null when there are none to obey */
  constructor(
    private readonly scope: CrawlScope,
    private readonly urlFilter: UrlFilter,
    private readonly queue: PageQueue,
    private readonly matcherFor: (url: string) => RobotsMatcher | null
  ) {}

  /** A new crawl starts; `report` is where it counts what robots.txt kept out */
  reset(report: CrawlReport): void {
    this.outOfScope.clear();
    this.sourceByUrl.clear();
    this.robotsBlockedSeen.clear();
    this.report = report;
  }

  /**
   * Record one discovery source for a normalised URL; sources accumulate.
   */
  recordSource(normalizedUrl: string, source: DiscoverySource): void {
    let sources = this.sourceByUrl.get(normalizedUrl);
    if (!sources) {
      sources = new Set<DiscoverySource>();
      this.sourceByUrl.set(normalizedUrl, sources);
    }
    sources.add(source);
  }

  /** Count a linked URL robots.txt keeps the crawl from, once */
  noteRobotsBlocked(form: string): void {
    if (this.robotsBlockedSeen.has(form)) return;
    this.robotsBlockedSeen.add(form);
    this.report.robotsBlocked = (this.report.robotsBlocked ?? 0) + 1;
    const sample = (this.report.robotsBlockedSample ??= []);
    if (sample.length < ROBOTS_BLOCKED_SAMPLE) sample.push(stripUserinfo(form));
  }

  /**
   * The crawl would fetch this linked form: allowed by the include and
   * exclude patterns, and by robots.txt for the form as requested (a
   * `Disallow: /x/` keeps `/x/` out and lets `/x` in).
   */
  private mayFetch(form: string, key: string): boolean {
    if (!this.urlFilter.shouldCrawl(key)) return false;
    // On a host whose robots.txt is not read yet, the crawl judges it when its turn comes
    const matcher = this.matcherFor(form);
    if (matcher && !matcher.isAllowed(form)) {
      this.noteRobotsBlocked(form);
      return false;
    }
    return true;
  }

  /**
   * Discover and queue new URLs from page links
   */
  fromLinks(context: AuditContext): void {
    const parentDepth = this.queue.depthOfPage(context);
    const elsewhere = new Set<string>();

    for (const link of context.links) {
      // Only follow internal links
      if (!link.isInternal) {
        this.noteOutOfScope(link.href, elsewhere);
        continue;
      }

      // Requested as linked; deduplicated by its page key
      const form = this.urlFilter.requestForm(link.href);
      const normalizedUrl = this.urlFilter.normalizeUrl(form);

      // A page of a covered host: `ttps://example.com/` names the host and
      // is still no page to fetch
      if (!this.scope.covers(normalizedUrl)) {
        continue;
      }

      // Skip non-HTML resources
      if (isNonHtmlResource(normalizedUrl)) {
        continue;
      }

      // Found via an anchor — this counts even for nofollow links and URLs the
      // filters below exclude from crawling: discovered is not the same as
      // followed. Isolated-URL rules key on the absence of this source.
      this.recordSource(normalizedUrl, 'link');

      // Skip nofollow links
      if (link.isNoFollow) {
        continue;
      }

      // Include/exclude patterns and robots.txt, and say how many robots kept out
      if (!this.mayFetch(form, normalizedUrl)) {
        continue;
      }

      this.queue.queueForm(form, normalizedUrl, parentDepth === undefined ? undefined : parentDepth + 1);
    }
  }

  /**
   * Count a link to another host of the start host's domain, which the crawl
   * does not cover. `onPage` holds the hosts this page has named already.
   */
  private noteOutOfScope(href: string, onPage: Set<string>): void {
    const domain = this.scope.domain;
    // Most external links do not hold the name at all, and need no parsing
    if (domain === null || !href.includes(domain)) return;
    let target: URL;
    try {
      target = new URL(href);
    } catch {
      return;
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return;
    const host = target.hostname;
    if (!this.scope.underDomain(host) || this.scope.includes(target.host) || bareHost(host) === bareHost(withoutPort(this.scope.start))) return;
    let seen = this.outOfScope.get(host);
    if (!seen) this.outOfScope.set(host, (seen = { pages: 0, links: 0 }));
    seen.links++;
    if (!onPage.has(host)) seen.pages++;
    onPage.add(host);
  }

  /**
   * Record discovery sources declared by the page itself: its canonical tag
   * and, when the fetch tracked them, its redirect hops.
   *
   * Internal canonical targets are also queued for crawling — a deliberate,
   * conservative crawl-scope expansion: a canonical is a strong
   * page-equivalence signal, and without it the "URL reachable only via
   * canonical" hints could never fire. Guardrails: http(s) only, same domain,
   * URL filter and robots.txt applied, and the queue is still capped by
   * maxPages (workers stop dequeuing once the cap is hit). Redirect targets
   * are recorded but NOT queued: the fetch already followed the redirect, so
   * re-fetching the target would duplicate work.
   */
  fromPageSignals(context: AuditContext): void {
    const canonicalHref = context.$('link[rel="canonical"]').first().attr('href');
    if (canonicalHref !== undefined) {
      try {
        const canonicalUrl = new URL(canonicalHref, baseUrlOf(context)).href;
        if (this.scope.covers(canonicalUrl) && !isNonHtmlResource(canonicalUrl)) {
          const form = this.urlFilter.requestForm(canonicalUrl);
          const normalizedCanonical = this.urlFilter.normalizeUrl(form);
          // A page that names itself was found some other way
          if (normalizedCanonical !== this.urlFilter.normalizeUrl(context.url)) this.recordSource(normalizedCanonical, 'canonical');

          if (this.mayFetch(form, normalizedCanonical)) {
            // A canonical declares page equivalence, so the target sits at the
            // same click distance as the page that points at it.
            this.queue.queueForm(form, normalizedCanonical, this.queue.depthOfPage(context));
          }
        }
      } catch {
        // An unresolvable canonical is a per-page finding, not recorded here.
      }
    }

    this.fromRedirects(context);
  }

  /**
   * Now that the fetch records the chain, every URL a redirect pointed AT was
   * discovered by that redirect. The first entry is the URL originally
   * requested — it was reached some other way (entry, link, sitemap), so
   * skipping it keeps a page fetched without any redirect from claiming to
   * have discovered itself.
   */
  fromRedirects(context: AuditContext): void {
    if (!context.redirectChain) return;
    for (const hop of context.redirectChain.slice(1)) {
      if (!this.scope.covers(hop.url)) continue;
      this.recordSource(this.urlFilter.normalizeUrl(hop.url), 'redirect');
    }
  }

  /**
   * Note the same-host targets of the page's hreflang alternates and its
   * rel=next/prev links as discovered, and set them aside for the crawl:
   * they are fetched within `max_pages`, after the URLs found by links at
   * the same depth (see `PageQueue`). URL patterns and robots.txt apply as
   * to a link.
   */
  fromAnnotations(context: AuditContext): void {
    const parentDepth = this.queue.depthOfPage(context);
    const base = baseUrlOf(context);
    context.$('link[rel][href]').each((_, el) => {
      const element = context.$(el);
      const rel = (element.attr('rel') ?? '').toLowerCase().split(/\s+/);
      const source: DiscoverySource | null =
        rel.includes('alternate') && element.attr('hreflang') !== undefined
          ? 'hreflang'
          : rel.includes('next') || rel.includes('prev') || rel.includes('previous')
            ? 'pagination'
            : null;
      if (!source) return;
      let url: string;
      try {
        url = new URL(element.attr('href') ?? '', base).href;
      } catch {
        return;
      }
      if (!this.scope.covers(url) || isNonHtmlResource(url)) return;
      const form = this.urlFilter.requestForm(url);
      const key = this.urlFilter.normalizeUrl(form);
      if (key !== this.urlFilter.normalizeUrl(context.url)) this.recordSource(key, source);
      if (this.queue.isKnown(key)) return;
      if (!this.mayFetch(form, key)) return;
      // From a page no link leads to: by now every link's page has had its turn
      if (parentDepth === undefined) return this.queue.queueForm(form, key, undefined);
      this.queue.holdAnnotated(form, key, parentDepth + 1);
    });
  }
}
