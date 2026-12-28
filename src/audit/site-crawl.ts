/**
 * The crawl of a site: its pages, each host's robots.txt and sitemaps, and
 * the link graph they make.
 */
import type { SiteContext, SitemapFetchResult } from '../types.js';
import { closeBrowser, Crawler, fetchPage, type CrawledPage } from '../crawler/index.js';
import type { CrawledHost, CrawlerOptions } from '../crawler/crawl-types.js';
import type { CrawlLanding } from '../crawler/landing.js';
import type { RobotsSnapshot } from '../crawler/robots.js';
import { CrawlScope } from '../crawler/scope.js';
import { fetchSitemap } from '../crawler/sitemap.js';
import { planSitemapChecks, sitemapCheckCap, summarizeSitemapChecks } from '../crawler/sitemap-checks.js';
import { stripUserinfo } from '../crawler/url-filter.js';
import type { UrlService } from '../net/url-service.js';
import { AuditError } from '../shared/errors.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import { markSitemapDiscoverySources } from './coverage-counts.js';
import { readRobots, type SiteFiles } from './page-context.js';
import { crawlRenderer } from './page-render.js';

/** What a crawl of several hosts knows about one: its own files, and the shared link graph seen from it */
export interface HostSite extends SiteFiles {
  site: SiteContext;
}

/** A finished crawl */
export interface CrawledSite {
  /** Every URL the crawl fetched, in crawl order */
  crawledPages: CrawledPage[];
  /** Where the start URL led */
  landing: CrawlLanding | null;
  /** The files of the crawl's own origin */
  robots: RobotsSnapshot;
  sitemapData: SitemapFetchResult;
  site: SiteContext;
  /** By host, when the crawl's scope is wider than one */
  hostSites: Map<string, HostSite> | undefined;
}

/** What to crawl, and how far */
export interface CrawlRequest {
  url: string;
  maxPages: number;
  concurrency: number;
  /** When the crawl's time limit ends it, in ms since the epoch */
  deadline?: number;
}

export class SiteCrawl {
  readonly crawler: Crawler;
  /** How many sitemap URLs the crawl did not reach are checked at most */
  readonly sitemapCap: number;
  private readonly scope: CrawlScope;
  /** Each host's sitemaps, read once: before the crawl's last pages when it has slots left for them, else after it */
  private readonly sitemaps = new Map<string, Promise<SitemapFetchResult>>();

  constructor(
    private readonly request: CrawlRequest,
    private readonly options: ResolvedAuditorOptions,
    urls: UrlService,
    onPageReady: NonNullable<CrawlerOptions['onPageReady']>
  ) {
    const { maxPages, concurrency, deadline } = request;
    const { answers, includeSubdomains, hosts, excludeHosts } = options;
    this.sitemapCap = sitemapCheckCap(maxPages);
    this.scope = new CrawlScope({ includeSubdomains, hosts, excludeHosts });
    if (this.scope.wide) urls.internalHost = (host) => this.scope.includes(host);
    const render = options.measureCwv ? crawlRenderer(options) : undefined;
    this.crawler = new Crawler({
      maxPages,
      concurrency,
      timeout: options.timeout,
      respectRobots: options.respectRobots,
      urlFilter: options.urlFilter,
      delayMs: options.delayMs,
      perHostDelayMs: options.perHostDelayMs,
      ...(options.perHostConcurrency !== undefined && { perHostConcurrency: options.perHostConcurrency }),
      // A staging crawl ignores robots.txt, its Crawl-delay included.
      respectCrawlDelay: options.respectCrawlDelay && !options.staging,
      maxRetryAfterMs: options.maxRetryAfterMs,
      ...(deadline !== undefined && { deadline }),
      // The sitemap checks after the pages get their share of the time limit
      ...(options.checkSitemapUrls && { reservedChecks: this.sitemapCap }),
      ...(options.onCrawlDelay && { onCrawlDelay: options.onCrawlDelay }),
      ...(options.onWaiting && { onWaiting: options.onWaiting }),
      ...(options.onStatusChecks && { onStatusChecks: options.onStatusChecks }),
      ...(options.signal && { signal: options.signal }),
      loadRobots: (origin) => readRobots(origin, options),
      // Status checks beside the page fetches share the run's answers
      urlService: urls,
      onProgress: (progress) =>
        options.onCrawlProgress(progress.currentUrl ? { ...progress, currentUrl: stripUserinfo(progress.currentUrl) } : progress),
      onPageStart: (pageUrl) => options.onPageStart(stripUserinfo(pageUrl)),
      onPageReady,
      scope: this.scope,
      maxPagesPerHost: options.maxPagesPerHost,
      ...(options.crawlSitemapUrls &&
        options.checkSitemapUrls && {
          sitemapPages: async (hosts: CrawledHost[]) => {
            const urls: string[] = [];
            for (const host of hosts) {
              const plan = planSitemapChecks(
                await this.sitemapOf(host),
                Infinity,
                (url) => this.crawler.mayRequest(url),
                (url) => this.crawler.hasObserved(url),
                (url) => this.crawler.asRequested(url)
              );
              urls.push(...plan.selected);
            }
            return urls;
          },
        }),
      ...(answers && {
        isAnswered: (pageUrl) => answers.has(pageUrl),
        ...(answers.nextPage && { nextAnswered: () => answers.nextPage!() }),
        fetchPage: (pageUrl, timeout, options) => answers.page(pageUrl, () => fetchPage(pageUrl, timeout, options)),
      }),
      renderPage: render && (answers ? (pageUrl) => answers.render(pageUrl, () => render(pageUrl)) : render),
    });
    urls.pace = this.crawler.pace;
    // The status checks after the pages wait too. Images asked meanwhile on
    // other hosts hold nothing up
    urls.onRefused = ({ host, waitMs, status }) => {
      if (urls.isSite(`https://${host}/`)) options.onWaiting?.({ host, waitMs, reason: 'rate-limited', status });
    };
  }

  /**
   * Discover and fetch a host's sitemap(s), once.
   *
   * Delegates to the sitemap module, which follows sitemap indexes,
   * decompresses gzipped sitemaps and reads every `Sitemap:` line in
   * robots.txt rather than only the first.
   */
  private sitemapOf({ origin, robots }: Pick<CrawledHost, 'origin' | 'robots'>): Promise<SitemapFetchResult> {
    let reading = this.sitemaps.get(origin);
    if (!reading) {
      reading = fetchSitemap(origin, robots?.outcome === 'ok' ? robots.content : undefined, this.options.signal, (asked) =>
        this.crawler.pace.turn(asked)
      );
      this.sitemaps.set(origin, reading);
    }
    return reading;
  }

  /**
   * Crawl the site and read what its pages have in common.
   *
   * @param onSiteFiles - Told the origin's robots.txt and sitemaps when they
   *        are read, before the sitemap's URLs are checked
   */
  async run(onSiteFiles: (files: SiteFiles) => void): Promise<CrawledSite> {
    const { crawler, options } = this;
    const { url, maxPages, concurrency } = this.request;
    // Crawl the site. The browser is closed whatever happens, including a
    // cancellation: a leaked Chromium outlives the process that started it.
    let crawledPages: CrawledPage[];
    try {
      crawledPages = await crawler.crawl(url, maxPages, concurrency);
    } finally {
      if (options.measureCwv && !options.browserFetcher) {
        await closeBrowser();
      }
    }

    if (crawledPages.length === 0) {
      throw new AuditError('no-pages', `The crawl of ${url} found no pages to audit`);
    }

    // The crawl's origin, settled when its start page answered: where the
    // start URL landed when that is the same site, else the start URL's own
    const landing = crawler.getLanding();
    const origin = landing?.origin ?? new URL(url).origin;
    const robots = crawler.getRobotsSnapshot() ?? (await readRobots(origin, options));
    const sitemapData = await this.sitemapOf({ origin, robots });

    // Build the site graph once, then share it by reference with every page so
    // rules can answer cross-page questions (inbound links, click depth).
    const site = crawler.buildSiteContext();
    onSiteFiles({ robots, sitemap: sitemapData });
    if (!this.scope.wide) {
      markSitemapDiscoverySources(site, sitemapData);
      await this.checkSitemapOnlyUrls(site, sitemapData, this.sitemapCap);
      return { crawledPages, landing, robots, sitemapData, site, hostSites: undefined };
    }
    // Every host with its own robots.txt, sitemap and sitemap checks. The
    // link graph is one: a host's view of the crawl shares all of it
    const hostSites = new Map<string, HostSite>();
    for (const host of crawler.crawledHosts()) {
      const own = host.origin === origin;
      const read = own ? robots : (host.robots ?? (await readRobots(host.origin, options)));
      const sitemap = await this.sitemapOf({ origin: host.origin, robots: read });
      markSitemapDiscoverySources(site, sitemap);
      hostSites.set(host.host, { robots: read, sitemap, site: own ? site : { ...site, origin: host.origin } });
    }
    let left = this.sitemapCap;
    let waiting = hostSites.size;
    for (const { site: view, sitemap } of hostSites.values()) {
      await this.checkSitemapOnlyUrls(view, sitemap, Math.ceil(left / waiting--));
      left -= view.sitemapChecks?.checked ?? 0;
    }
    return { crawledPages, landing, robots, sitemapData, site, hostSites };
  }

  /**
   * Check the first response of sitemap URLs the crawl did not reach: on its
   * origin, allowed by its URL patterns and robots.txt, at most `cap`, shared
   * across the child sitemaps, spaced like page requests and stopped by the
   * crawl's time limit. The answers go to `site.sitemapStatusByUrl`, never
   * `site.pages`: they are statuses, not pages. With the switch off nothing
   * is requested, and the summary says so.
   */
  private async checkSitemapOnlyUrls(
    site: SiteContext,
    sitemap: SitemapFetchResult,
    cap: number
  ): Promise<void> {
    if (sitemap.urls.length === 0) return;
    if (!this.options.checkSitemapUrls) {
      site.sitemapChecks = { enabled: false, eligible: 0, cap: 0, checked: 0, notChecked: 0, perSitemap: [], unread: [] };
      return;
    }
    const plan = planSitemapChecks(
      sitemap,
      cap,
      (url) => this.crawler.mayRequest(url),
      (url) => this.crawler.hasObserved(url),
      (url) => this.crawler.asRequested(url)
    );
    const { observed, givenUp } = await this.crawler.checkStatuses(plan.selected, { kind: 'sitemap-urls' });
    site.sitemapStatusByUrl = observed;
    site.sitemapChecks = summarizeSitemapChecks(plan, new Set(observed.keys()), givenUp);
  }
}
