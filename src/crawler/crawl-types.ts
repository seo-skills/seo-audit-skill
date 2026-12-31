/**
 * What a crawl is told and what it reports: options, progress, pages, hosts.
 */
import { fetchPage as defaultFetchPage, type FetchPageOptions, type FetchResult } from './fetcher.js';
import type {
  CoreWebVitals,
  RenderDiagnostics,
  AssetInfo,
  ResourceLedger,
  NotHtmlAnswer,
  AuditContext,
} from '../types.js';
import type { UrlFilterOptions } from './url-filter.js';
import type { RobotsSnapshot } from './robots.js';
import type { UrlService } from '../net/url-service.js';
import type { CodeCoverage } from '../render/coverage.js';
import type { RenderProblem } from '../render/time-limit.js';
import { CrawlScope } from './scope.js';
import { HEAP_STOP_RATIO } from './crawl-limits.js';
import type { CrawlDelayNotice } from './preflight.js';

/**
 * Progress callback for reporting crawl status
 */
export type CrawlProgressCallback = (progress: CrawlProgress) => void;

/**
 * Progress information during crawl.
 *
 * `crawled` and `discovered` never decrease, so a progress bar built on them
 * cannot run backwards as workers finish out of order.
 */
export interface CrawlProgress {
  /** Number of URLs crawled so far */
  crawled: number;
  /** Crawled plus queued plus in-flight, capped at maxPages */
  total: number;
  /** Currently processing URL */
  currentUrl: string;
  /** Number of distinct URLs discovered so far */
  discovered: number;
  /** The crawl's page ceiling */
  maxPages: number;
  /** True on the final callback, after the queue has drained */
  done: boolean;
  /** The `crawled` pages by status; they add up to it. Absent from a caller that does not count them */
  byStatus?: StatusCounts;
}

/**
 * Pages by what their address answered first: a redirect is a `3xx`, wherever
 * it leads, and `none` is a page that gave no answer. `other` is a status that
 * is none of these. The page list groups them the same way.
 */
export type StatusCounts = Record<'2xx' | '3xx' | '4xx' | '5xx' | 'none' | 'other', number>;

/**
 * What a browser render contributes beyond the HTTP response.
 */
export interface PageRenderResult {
  /** Core Web Vitals measured during the render */
  cwv: CoreWebVitals;
  /**
   * The DOM after scripts have run.
   *
   * The JS-rendering rules compare this against the HTTP response, so without
   * it every one of them reports "rendered DOM not available" — on a crawl that
   * did render the page. Optional because a custom renderer need not return it.
   */
  html?: string;
  /** The address and the status of the page the browser showed, where the renderer tells */
  finalUrl?: string;
  statusCode?: number;
  /** Errors and failed requests observed during the render */
  diagnostics?: RenderDiagnostics;
  /** Per-subresource response data observed during the render */
  assets?: AssetInfo[];
  /** Totals of every request the render made */
  resourceLedger?: ResourceLedger;
  /** Render probe results by id */
  probes?: Record<string, unknown>;
  /** The phone-layout probes' results, when the render was asked for them */
  mobileProbes?: Record<string, unknown>;
  /** How much of each script and stylesheet the load used */
  coverage?: CodeCoverage;
  /** Why there is no render, when it did not finish; the rest is then empty */
  problem?: RenderProblem;
}

/**
 * Options for the Crawler
 */
export interface CrawlerOptions {
  /** Maximum pages to crawl */
  maxPages: number;
  /** Number of concurrent requests */
  concurrency: number;
  /** Request timeout in milliseconds */
  timeout: number;
  /** Progress callback, fired as pages start and once when the crawl ends */
  onProgress?: CrawlProgressCallback;
  /** Called with each URL as its fetch begins */
  onPageStart?: (url: string) => void;
  /**
   * Called with each page the crawl is done with, once its links are queued:
   * a page that answered 2xx, whose result nothing later replaces. `index`
   * is its place in what `crawl()` returns. Return true to keep its document
   * open past the call, and call `releasePage` when done with it; otherwise
   * the page is parked and parsed again when read.
   */
  onPageReady?: (page: CrawledPage, index: number) => boolean;
  /** Cancels the crawl: in-flight fetches abort and no new ones start */
  signal?: AbortSignal;
  /**
   * Fetches one page. Defaults to the HTTP fetcher; injectable so tests can
   * observe in-flight requests without a network.
   */
  fetchPage?: (url: string, timeout: number, options?: FetchPageOptions) => Promise<FetchResult>;
  /**
   * Renders a URL in a browser, returning what only a real render can observe.
   * Optional: when absent, pages are audited from their HTTP response alone.
   */
  renderPage?: (url: string) => Promise<PageRenderResult>;
  /** Whether `fetchPage` answers this URL without a request (a continued run): it then waits for no delay */
  isAnswered?: (url: string) => boolean;
  /** URL filter options for include/exclude patterns and query param handling */
  urlFilter?: Partial<UrlFilterOptions>;
  /**
   * Whether to obey the site's robots.txt. Defaults to true, matching the
   * config default that previously had no effect.
   */
  respectRobots?: boolean;
  /**
   * Minimum gap between the start of any two requests, in milliseconds.
   * `crawler.delay_ms`, which was schema'd, defaulted, range-validated and
   * never read: a config asking for a 2s gap crawled at full speed.
   *
   * Defaults to 0 here rather than to the config's 100, so a Crawler built
   * directly (tests, embedders) is not silently slowed down. The CLI passes
   * the configured value.
   */
  delayMs?: number;
  /** Same, but per host. `crawler.per_host_delay_ms`, equally unread. */
  perHostDelayMs?: number;
  /**
   * Most requests in flight to one host at once (`crawler.per_host_concurrency`).
   * Unlimited when unset, so a directly-built Crawler keeps its behaviour.
   */
  perHostConcurrency?: number;
  /**
   * Honour the robots.txt `Crawl-delay` of the group that governs this
   * crawler, capped at {@link MAX_CRAWL_DELAY_MS}. Defaults to true; has no
   * effect when robots.txt is not respected.
   */
  respectCrawlDelay?: boolean;
  /** Longest `Retry-After` honoured, in milliseconds (`crawler.max_retry_after_ms`) */
  maxRetryAfterMs?: number;
  /** First backoff when a 429 or 503 carries no `Retry-After` (doubles after) */
  backoffBaseMs?: number;
  /**
   * Stop starting new requests at this time (epoch ms) and return what was
   * fetched. The crawl ends "with gaps"; it is not cancelled.
   */
  deadline?: number;
  /**
   * Status checks the run makes after the page crawl besides the crawl's own
   * form checks (sitemap URLs the crawl did not reach). Counted in the
   * Crawl-delay estimate, and given their share of `deadline`: page fetches
   * stop early enough to leave it.
   */
  reservedChecks?: number;
  /**
   * Stop starting pages once the old generation, with room kept for scoring
   * each page fetched, passes this share of its limit, and return what was
   * fetched, rather than die with nothing to show. Default
   * {@link HEAP_STOP_RATIO}; 1 or more turns it off.
   */
  heapStopRatio?: number;
  /** Told when the crawl waits on a host: a rate limit or a Crawl-delay */
  onWaiting?: (waiting: CrawlWaiting) => void;
  /** Told once, before the first page, when a Crawl-delay applies */
  onCrawlDelay?: (delay: CrawlDelayNotice) => void;
  /** Told as the status checks after the page crawl start, advance and end */
  onStatusChecks?: (progress: StatusCheckProgress) => void;
  /**
   * Reads robots.txt for the origin the crawl settles on, once. Defaults to
   * {@link loadRobotsSnapshot}; a caller that already read it (the MCP
   * preflight) hands its reading back so the file is requested once a run.
   */
  loadRobots?: (siteUrl: string) => Promise<RobotsSnapshot>;
  /**
   * The run's request service. With one, the crawl checks the other forms
   * its pages were linked in (`/a` beside the `/a/` it fetched) and tells the
   * service what each URL it fetched answered, for the rules to read. A
   * crawl without one (`seomator crawl`, which judges nothing) makes no
   * checks.
   */
  urlService?: UrlService;
  /**
   * Which hosts the crawl covers. Default: the one it settles on. A wider
   * scope gives each host its own robots.txt, Crawl-delay and request
   * spacing, and shares `maxPages` between them.
   */
  scope?: CrawlScope;
  /** With a wider scope, the most pages one host may take (`crawler.max_pages_per_host`); 0 or absent: no limit of its own */
  maxPagesPerHost?: number;
  /**
   * Asked once the pages found by links are done and page slots are left:
   * sitemap URLs to fetch as pages, best first. `hosts` are the hosts crawled
   * so far; it is asked again when their pages led to new ones. URLs the
   * crawl knows already, or may not request, are skipped here.
   */
  sitemapPages?: (hosts: CrawledHost[]) => Promise<string[]>;
  /** The page a continued run got next the first time, when it has one left; see `isAnswered` */
  nextAnswered?: () => string | undefined;
}

/** A crawl's options with the defaults a directly-built `Crawler` runs on */
export function crawlerOptions(options: Partial<CrawlerOptions>): CrawlerOptions {
  return {
    maxPages: options.maxPages ?? 10,
    concurrency: options.concurrency ?? 3,
    timeout: options.timeout ?? 30000,
    onProgress: options.onProgress,
    onPageStart: options.onPageStart,
    onPageReady: options.onPageReady,
    signal: options.signal,
    fetchPage: options.fetchPage ?? defaultFetchPage,
    renderPage: options.renderPage,
    isAnswered: options.isAnswered,
    urlFilter: options.urlFilter,
    respectRobots: options.respectRobots ?? true,
    // 0, not the config's 100/200: only the CLI passes the configured value,
    // so a directly-built Crawler keeps its old speed.
    delayMs: options.delayMs ?? 0,
    perHostDelayMs: options.perHostDelayMs ?? 0,
    perHostConcurrency: options.perHostConcurrency,
    respectCrawlDelay: options.respectCrawlDelay ?? true,
    maxRetryAfterMs: options.maxRetryAfterMs ?? 120_000,
    backoffBaseMs: options.backoffBaseMs ?? 5_000,
    deadline: options.deadline,
    onWaiting: options.onWaiting,
    onCrawlDelay: options.onCrawlDelay,
    onStatusChecks: options.onStatusChecks,
    loadRobots: options.loadRobots,
    urlService: options.urlService,
    reservedChecks: options.reservedChecks,
    heapStopRatio: options.heapStopRatio ?? HEAP_STOP_RATIO,
    maxPagesPerHost: options.maxPagesPerHost,
    sitemapPages: options.sitemapPages,
    nextAnswered: options.nextAnswered,
  };
}

/** One host of a crawl, with the robots.txt that governs it */
export interface CrawledHost {
  /** As in a URL: with its port when that is not the scheme's own */
  host: string;
  origin: string;
  /** Null when robots.txt was not read (a crawl that ignores it) */
  robots: RobotsSnapshot | null;
}

/** A host's part in a crawl that covers several, for its coverage */
export interface CrawlHostReport {
  host: string;
  /** Results on this host: pages it served, and URLs of it that failed */
  pages: number;
  /** The Crawl-delay applied to it, in milliseconds */
  crawlDelayMs?: number;
  /** Its robots.txt could not be read, so it was crawled as if there were none */
  robotsTxtProblem?: string;
  /** URLs found on it and not requested because it had used its `max_pages_per_host` */
  notCrawled?: number;
}

/** A host under the start host's registrable domain that pages link to and the crawl did not cover */
export interface OutOfScopeHost {
  host: string;
  /** Crawled pages with a link to it */
  pages: number;
  /** Links to it on those pages */
  links: number;
  /** Left out by `exclude_hosts`, so including subdomains would not add it */
  excluded?: boolean;
}

/** The crawl is waiting on a host */
export interface CrawlWaiting {
  host: string;
  /** How long the wait is, in milliseconds */
  waitMs: number;
  reason: 'rate-limited';
  /** The status that caused it */
  status: number;
}

/**
 * Where the status checks after the page crawl stand. They can take minutes
 * under a Crawl-delay, with no page moving, so they report on their own.
 */
export interface StatusCheckProgress {
  /** Other forms pages linked an audited page in, or sitemap URLs the crawl did not reach */
  kind: 'link-forms' | 'sitemap-urls';
  /** Checks answered or given up so far */
  checked: number;
  /** Checks planned */
  total: number;
  /** True on the last call; `checked` stays below `total` when the time limit cut them */
  done: boolean;
}

/** What a crawl could not do, for the run summary and the coverage line */
export interface CrawlReport {
  /** Pages still rate-limited after their retries */
  rateLimitedPages: string[];
  /** Per host: pages it rate-limited, and the last Retry-After it sent (seconds) */
  rateLimitedHosts: Array<{ host: string; pages: number; lastRetryAfterS: number | null }>;
  /** Queued pages never requested: their host was given up, or the time limit hit */
  notFetched: string[];
  /** URLs found and never requested because the crawl had reached `maxPages`; 0 when it had not */
  pastLimit?: number;
  /** Hosts given up after repeated failures */
  abandonedHosts: string[];
  /** The Crawl-delay honoured, when one applied */
  crawlDelay: CrawlDelayNotice | null;
  /** The crawl stopped at its time limit */
  stoppedByDeadline: boolean;
  /** The crawl stopped starting pages near the heap limit */
  stoppedByMemory?: boolean;
  /** URLs that redirect in a loop: fetched, no page to audit */
  loops?: number;
  /** Internal URLs found as links that robots.txt kept the crawl from */
  robotsBlocked?: number;
  /** The first {@link ROBOTS_BLOCKED_SAMPLE} of them, in the order found, credentials removed */
  robotsBlockedSample?: string[];
  /** Linked URLs whose redirects left the crawl's host: fetched, not scored */
  offHost?: number;
  /** The first {@link OFF_HOST_SAMPLE} of them, in crawl order, credentials removed */
  offHostSample?: string[];
  /** Linked URLs that answered with a file, not an HTML page: listed, not scored */
  notHtml?: number;
  /** The first {@link NOT_HTML_SAMPLE} of them, in crawl order, credentials removed */
  notHtmlSample?: NotHtmlAnswer[];
  /** Other linked forms of audited pages whose first response was checked */
  formChecks?: number;
  /** How many such forms there were */
  formChecksEligible?: number;
  /** Every host covered, most pages first; only with a scope wider than one host */
  hosts?: CrawlHostReport[];
  /** Hosts of the same registrable domain that were linked and not covered, most linking pages first */
  outOfScope?: OutOfScopeHost[];
  /** Pages found only through the sitemap, or through a page that was */
  sitemapPages?: number;
}

/**
 * Result of crawling a single page
 */
export interface CrawledPage {
  /** The URL that was crawled */
  url: string;
  /** AuditContext for the page */
  context: AuditContext;
  /** Any error that occurred */
  error?: string;
  /** The site was still rate-limiting this page after its retries */
  rateLimited?: boolean;
  /**
   * The URL redirects in a loop: there is no page, only the loop. Only
   * `redirect-loop` is run for it; it counts as attempted, not measured.
   */
  redirectLoop?: boolean;
  /**
   * The URL redirects off the crawl's host: the page it lands on is another
   * site's. It is not rendered, scored or read for links; the context holds
   * the redirect only.
   */
  offHost?: boolean;
  /**
   * The URL answered with a file (JSON, a feed, an image), not an HTML page:
   * listed with its status, type and size, not rendered, scored or read for
   * links.
   */
  notHtml?: boolean;
}
