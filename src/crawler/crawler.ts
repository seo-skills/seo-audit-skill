import * as cheerio from 'cheerio';
import { onlyRedirects } from '../pages/redirect-pages.js';
import { fetchPage as defaultFetchPage, createAuditContext, redirectFailureError, startPageProblem, type FetchPageOptions, type FetchResult } from './fetcher.js';
import { AuditError, rethrowIfAborted, throwIfAborted, waitUnlessAborted } from '../shared/errors.js';
import type { AssetInfo, AuditContext, CoreWebVitals, DiscoverySource, InboundEdge, NotHtmlAnswer, RenderDiagnostics, ResourceLedger, SiteContext, SitePageInfo, UrlObservation } from '../types.js';
import { summarizeSchemaNodes } from '../rules/schema/utils.js';
import { pageKindFrom } from '../rules/content/page-kind.js';
import { countWords, extractMainContent } from '../rules/content/utils/text-extractor.js';
import { UrlFilter, baseUrlOf, stripUserinfo, type UrlFilterOptions } from './url-filter.js';
import { RobotsMatcher, loadRobotsSnapshot, robotsMatcherFor, robotsUrl, type RobotsSnapshot } from './robots.js';
import { getUserAgent } from './user-agent.js';
import { DOCUMENT_TITLE } from '../rules/document-title.js';
import { netFetch } from '../net/fetch.js';
import { requestFailureWords } from '../net/failure-words.js';
import type { RequestPace, UrlFailure, UrlInfo, UrlService } from '../net/url-service.js';
import { KeyOutcomes } from './key-outcomes.js';
import { createHash } from 'node:crypto';
import { isNoindex, isNofollow, isPaginatedPage, readCanonical } from '../pages/indexability.js';
import { shingleText } from '../site/near-duplicates.js';
import { bodyText as visibleBodyText } from '../rules/content/utils/visible-text.js';
import type { CodeCoverage } from '../render/coverage.js';
import type { RenderProblem } from '../render/time-limit.js';
import { mainContentHash } from '../site/stable-text.js';
import { parkPage } from './park.js';
import { OldGenerationWatch, processOldGenerationLimit } from './heap.js';
import { Frontier } from './frontier.js';
import { fileSize, isHtmlAnswer } from './html-answer.js';
import { CrawlScope, bareHost, withoutPort } from './scope.js';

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
}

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
 * Put a render's results on a page's context: the rendered DOM, diagnostics,
 * assets and probes. The one place both the single-page and crawl paths do
 * it, so a field the renderer returns cannot be dropped by one of them.
 */
export function applyRender(context: AuditContext, render: PageRenderResult): void {
  if (render.html) {
    context.renderedHtml = render.html;
    context.rendered$ = cheerio.load(render.html);
  }
  if (render.diagnostics) context.renderDiagnostics = render.diagnostics;
  if (render.assets) context.assets = render.assets;
  if (render.resourceLedger) context.resourceLedger = render.resourceLedger;
  if (render.probes) context.probes = render.probes;
  if (render.mobileProbes) context.mobileProbes = render.mobileProbes;
  if (render.coverage) context.coverage = render.coverage;
  if (render.problem) context.renderProblem = render.problem;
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

/**
 * Where a crawl's start URL landed, and whether the crawl moved there.
 *
 * A start URL that redirects to the `www.` form of the same name (or back),
 * or from http to the https of the same host, is the same site: the crawl
 * follows it, and the internal links, robots.txt and Crawl-delay are the
 * landing origin's. Any other redirect leaves the crawl on the start URL's
 * host, with a warning, because no public-suffix list decides here which
 * other hosts belong to one site.
 */
export interface CrawlLanding {
  /** The start URL as requested */
  requested: string;
  /** Where its redirects ended */
  landed: string;
  /** The origin the crawl kept to */
  origin: string;
  /** The crawl moved to the landing origin */
  adopted: boolean;
  /** Said when the start URL redirected off the origin and the crawl did not follow */
  warning?: string;
}

/**
 * Whether a crawl that started at `requested` and landed on `landed` moves
 * to the landing origin: only between a name and its `www.` form, and from
 * http to https, never the other way and never to another port. A trailing
 * dot (`example.com.`, the fully qualified form) names the same host.
 */
export function adoptsLanding(requested: string, landed: string): boolean {
  let from: URL;
  let to: URL;
  try {
    from = new URL(requested);
    to = new URL(landed);
  } catch {
    return false;
  }
  if (from.origin === to.origin) return true;
  const upgrade = from.protocol === to.protocol || (from.protocol === 'http:' && to.protocol === 'https:');
  if (!upgrade || from.port !== to.port) return false;
  return bareHost(from.hostname) === bareHost(to.hostname);
}

/**
 * Settle where a crawl that starts at `requested` and lands on `landed` lives,
 * with the warning to give when the start URL redirected off its origin and
 * the crawl did not follow.
 */
export function crawlLanding(requested: string, landed: string): CrawlLanding {
  const adopted = adoptsLanding(requested, landed);
  const origin = new URL(adopted ? landed : requested).origin;
  const offOrigin = new URL(landed).origin !== new URL(requested).origin;
  return {
    requested,
    landed,
    origin,
    adopted,
    ...(offOrigin &&
      !adopted && {
        warning: `start URL redirected to ${stripUserinfo(landed)}; the crawl stays on ${stripUserinfo(origin)}; audit ${stripUserinfo(landed)} instead`,
      }),
  };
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

/** A robots.txt Crawl-delay the crawl will honour, and what it costs */
export interface CrawlDelayNotice {
  host: string;
  /** The delay applied, after the cap, in milliseconds */
  delayMs: number;
  /** The delay the site asked for, in milliseconds */
  requestedMs: number;
  capped: boolean;
  /** How long the crawl may take at this delay, in milliseconds */
  projectedMs: number;
  /** Link-form checks counted in `projectedMs`, when the run makes them */
  formChecks?: number;
  /** Sitemap URL checks counted in `projectedMs`, when the run makes them */
  sitemapChecks?: number;
}

/**
 * The status checks a Crawl-delay estimate counts, in words: "31 link-form
 * checks and 120 sitemap URL checks", or '' when it counts none.
 */
export function countedChecks(notice: Pick<CrawlDelayNotice, 'formChecks' | 'sitemapChecks'>): string {
  return [
    notice.formChecks ? `${notice.formChecks} link-form checks` : '',
    notice.sitemapChecks ? `${notice.sitemapChecks} sitemap URL checks` : '',
  ]
    .filter(Boolean)
    .join(' and ');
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

/** Retries per URL on 429 and 503 before it is recorded as rate-limited */
export const MAX_RATE_LIMIT_RETRIES = 3;
/** `crawler.per_host_delay_ms` when nobody set it: it spaces pages. A larger one was asked for, and spaces every request. */
const DEFAULT_PER_HOST_DELAY_MS = 200;

/** Most a robots.txt Crawl-delay is honoured for */
export const MAX_CRAWL_DELAY_MS = 10_000;
/** What one status check is assumed to take when no delay sets the pace */
const ASSUMED_CHECK_MS = 300;
/** Most a host's delay grows to while it keeps rate-limiting */
const MAX_ADAPTIVE_DELAY_MS = 60_000;
/** Consecutive failed pages (rate-limited or 5xx) before a host is given up */
export const HOST_FAILURE_LIMIT = 10;
/**
 * Share of the old generation's limit past which a crawl stops starting
 * pages, counting what scoring will keep. The rest is left for scoring's
 * working set (a few parsed pages at a time) and V8's own headroom.
 */
export const HEAP_STOP_RATIO = 0.85;
/**
 * Heap the end of a run adds for each crawled page. Rule results are not kept
 * as objects (see `result-ledger.ts`); what is left is the page's record, the
 * site-wide analysis, and the status checks of the links on it that were not
 * crawled. Measured at 0.045 to 0.06 MB a page where each page links to nine
 * uncrawled ones (1,200 to 3,000 pages, 128 to 256 MB heaps), and 0.02 MB
 * where every link was crawled. Twice the most is reserved.
 */
export const SCORING_BYTES_PER_PAGE = 0.1 * 1024 * 1024;
/**
 * The same for a site whose pages carry many links. The site graph holds an
 * edge for each one: 0.2 KB measured on 3,000 pages of 310 links. At 1,200
 * links a page it is past {@link SCORING_BYTES_PER_PAGE}, and a crawl of
 * 2,000 such pages in a 512 MB heap ran out of memory once its pages were in.
 * The larger of the two is reserved.
 */
export const GRAPH_BYTES_PER_LINK = 256;
const SCORING_BYTES_PER_PAGE_WITHOUT_LINKS = 0.04 * 1024 * 1024;

/** Heap to keep free for the end of a run over `pages` pages that hold `links` links */
export function scoringReserve(pages: number, links: number): number {
  return Math.max(pages * SCORING_BYTES_PER_PAGE, pages * SCORING_BYTES_PER_PAGE_WITHOUT_LINKS + links * GRAPH_BYTES_PER_LINK);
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

/** What the crawl knows about one host of a wider scope */
interface HostSite {
  origin: string;
  robots: RobotsSnapshot | null;
  matcher: RobotsMatcher | null;
  /** Settles once robots.txt was read */
  ready: Promise<void>;
}

/** A wait longer than this is not reserved in advance: the worker looks again, as another host may be ready sooner. A turn reserved far off holds up every host, since requests start in the order they were reserved */
const LOOK_AGAIN_AFTER_MS = 50;

/** How many robots-blocked URLs a report lists */
export const ROBOTS_BLOCKED_SAMPLE = 50;
/** How many off-host redirects a report lists */
export const OFF_HOST_SAMPLE = 50;
/** How many files a report lists */
export const NOT_HTML_SAMPLE = 50;

/** Per-host scheduling state */
interface HostState {
  /** No request to this host starts before this time */
  pausedUntil: number;
  /** Backoffs in a row, with no success between them, that speak for the host (see `backOff`) */
  consecutiveBackoffs: number;
  /** URLs that answered 503 in that row: each speaks for the host once */
  unavailableUrls: Set<string>;
  /** Extra delay added after repeated backoffs */
  extraDelayMs: number;
  /** Pages in a row that ended rate-limited or 5xx */
  consecutiveFailures: number;
  /** Given up: no further requests */
  abandoned: boolean;
  /** Page slots this host has taken */
  pages: number;
  /** Its robots.txt Crawl-delay, in a crawl of several hosts; the start host's is `Crawler.crawlDelayMs` */
  crawlDelayMs: number;
  inFlight: number;
  rateLimitedPages: number;
  lastRetryAfterS: number | null;
}

/**
 * Milliseconds a `Retry-After` header asks for: seconds, or an HTTP date.
 *
 * @returns null when the header is absent or unreadable
 */
/**
 * Why a run stopped on a page that stayed rate-limited. A 429 is the site
 * asking for fewer requests; a 503 is the site saying it cannot answer now,
 * so it gets its own wording.
 */
export function rateLimitedMessage(host: string, status: number, lastRetryAfterS: number | null): string {
  const requests = MAX_RATE_LIMIT_RETRIES + 1;
  const wait = lastRetryAfterS !== null ? `; it last asked to wait ${lastRetryAfterS} s` : '';
  const what =
    status === 503
      ? `${host} answered 503 Service Unavailable to all ${requests} requests${wait}. The site may be down or shedding load.`
      : `${host} is limiting how fast SEOmator can request pages (HTTP ${status} to all ${requests} requests${wait}).`;
  return `${what} Nothing was saved.`;
}

export function parseRetryAfter(value: string | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed) * 1000);
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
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

/**
 * Queue-based crawler with concurrency control
 */
export class Crawler {
  /** Page keys known to the crawl: queued, fetched, or the start page's landing */
  private visited: Set<string> = new Set();
  /** Forms to fetch for content, one per new page key, in the order found */
  private queue: Frontier;
  /**
   * Another linked form of a key whose result was an error page or no page.
   * Taken before the queue, and without a page slot: the key already has one.
   */
  private retryQueue: string[] = [];
  /** Per page key: its linked forms, which were fetched, where its result stands */
  private outcomes = new KeyOutcomes();
  /** What each exact URL requested or checked answered first; see `SiteContext.formStatus` */
  private formStatus = new Map<string, UrlObservation>();
  /** Fetches in flight for keys with no result yet: each will take a page slot */
  private newInFlight = 0;
  /**
   * Same-host targets of hreflang and rel=next/prev annotations, waiting
   * until no URL found by a link at their depth or above is left to fetch
   * (see {@link releaseAnnotated})
   */
  private annotated: Array<{ form: string; key: string; depth: number }> = [];
  /** Keys waiting in `annotated` */
  private annotatedKeys = new Set<string>();
  /** Depth of each form queued because something linked it (not released from `annotated`) */
  private linkDepth = new Map<string, number>();
  /** Depth of each such form being fetched */
  private linkInFlight = new Map<string, number>();
  /** Click distance from the entry URL, set when a URL is first discovered */
  private depthByUrl: Map<string, number> = new Map();
  /** How each normalised URL was discovered (link, canonical, redirect, entry) */
  private discoverySourceByUrl: Map<string, Set<DiscoverySource>> = new Map();
  /** Normalised entry URL, the root of the depth measurement */
  private entryUrl = '';
  private options: CrawlerOptions;
  private results: CrawledPage[] = [];
  /** Each fetched page's record for the site graph, taken before it was parked */
  private pageInfo = new WeakMap<CrawledPage, SitePageInfo>();
  /** Earliest time any next request may start (politeness scheduling) */
  private nextGlobalSlot = 0;
  /** Earliest time the next request to each host may start */
  private nextHostSlot = new Map<string, number>();
  private activeCount = 0;
  /** Links on the pages fetched so far; the site graph will hold them all */
  private linksSeen = 0;
  /** Idle workers waiting for a running page to finish */
  private progressWaiters: Array<() => void> = [];
  /** The memory guard's reading of the heap, while the queue runs */
  private heapWatch: OldGenerationWatch | undefined;
  private urlFilter: UrlFilter;
  /** Built once per crawl from the site's robots.txt; null when not applied. */
  private robots: RobotsMatcher | null = null;
  /** The crawl's one robots.txt reading, from the origin it settled on */
  private robotsSnapshot: RobotsSnapshot | null = null;
  /** Where the start URL landed; set once its fetch answered */
  private landing: CrawlLanding | null = null;
  /** Robots-blocked link targets already counted */
  private robotsBlockedSeen = new Set<string>();
  private readonly scope: CrawlScope;
  /** The hosts of a wider scope requested so far, by host */
  private sites = new Map<string, HostSite>();
  /** Page keys no link from the start page leads to: found in the sitemap, or on such a page */
  private unreached = new Set<string>();
  /** Forms queued from the sitemap: left unfetched, they are its status checks' again */
  private fromSitemap = new Set<string>();
  /** Hosts of the same domain the crawl does not cover, with the pages and links that name them */
  private outOfScope = new Map<string, { pages: number; links: number }>();
  private hosts = new Map<string, HostState>();
  /** Requests made per URL, for the rate-limit retry budget */
  private attempts = new Map<string, number>();
  /** The Crawl-delay applied to the entry host, in milliseconds */
  private crawlDelayMs = 0;
  /** When the current crawl started: its time limit's share for checks is measured from here */
  private startedAt = 0;
  private report: CrawlReport = Crawler.emptyReport();

  private static emptyReport(): CrawlReport {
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

  /** What the last crawl could not do */
  getReport(): CrawlReport {
    return this.report;
  }

  /** The last crawl's robots.txt reading; null before its start page answered */
  getRobotsSnapshot(): RobotsSnapshot | null {
    return this.robotsSnapshot;
  }

  /** Where the last crawl's start URL landed; null before it answered */
  getLanding(): CrawlLanding | null {
    return this.landing;
  }

  private hostOf(url: string): string {
    try {
      return new URL(url).host;
    } catch {
      return '';
    }
  }

  private hostState(host: string): HostState {
    let state = this.hosts.get(host);
    if (!state) {
      state = {
        pausedUntil: 0,
        consecutiveBackoffs: 0,
        unavailableUrls: new Set(),
        extraDelayMs: 0,
        consecutiveFailures: 0,
        abandoned: false,
        pages: 0,
        crawlDelayMs: 0,
        inFlight: 0,
        rateLimitedPages: 0,
        lastRetryAfterS: null,
      };
      this.hosts.set(host, state);
    }
    return state;
  }

  constructor(options: Partial<CrawlerOptions> = {}) {
    this.options = {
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
    this.scope = options.scope ?? new CrawlScope();
    this.queue = this.newQueue();

    // Initialize URL filter with provided options
    this.urlFilter = new UrlFilter(options.urlFilter);
  }

  /** The crawl's own host with its port, which its scope starts from */
  private get ownHost(): string {
    return this.scope.start;
  }

  private set ownHost(host: string) {
    this.scope.settle(host);
  }

  private newQueue(): Frontier {
    return new Frontier((url) => this.hostOf(url));
  }

  /**
   * Settle where the crawl lives, once the start URL has answered: the
   * landing origin when the redirect stayed within the site (see
   * {@link adoptsLanding}), else the start URL's. Then read that origin's
   * robots.txt, once, and apply its Crawl-delay.
   *
   * A robots.txt that is missing (4xx) or could not be read (5xx, timeout)
   * permits everything here, the same posture every other crawler takes;
   * the rules that judge robots.txt targets tell the two apart.
   */
  private async settleOrigin(startUrl: string, landed: string): Promise<void> {
    this.landing = crawlLanding(startUrl, landed);
    const { origin, adopted } = this.landing;
    this.ownHost = new URL(origin).host;
    // The page the start URL landed on is the start page: a link to it is
    // not a new page to fetch, and it is where the crawl entered the site
    if (adopted) {
      const landedKey = this.normalizeUrl(landed);
      if (!this.visited.has(landedKey)) {
        this.visited.add(landedKey);
        this.depthByUrl.set(landedKey, 0);
      }
      this.recordDiscoverySource(landedKey, 'entry');
    }

    if (!this.readsRobots()) {
      this.sites.set(this.hostOf(origin), { origin, robots: null, matcher: null, ready: Promise.resolve() });
      return;
    }
    this.robotsSnapshot = await this.readRobots(origin);
    this.robots = this.options.respectRobots ? robotsMatcherFor(this.robotsSnapshot, getUserAgent()) : null;
    this.sites.set(this.hostOf(origin), { origin, robots: this.robotsSnapshot, matcher: this.robots, ready: Promise.resolve() });
    this.applyCrawlDelay(origin);
    // The start page was requested before the delay was known: the next
    // request to this host still waits the delay out after it
    const host = new URL(origin).host;
    const hostDelay = Math.max(this.options.perHostDelayMs ?? 0, this.crawlDelayMs);
    if (hostDelay > 0) this.nextHostSlot.set(host, Math.max(this.nextHostSlot.get(host) ?? 0, Date.now() + hostDelay));
  }

  /**
   * A crawler that ignores robots.txt and was handed no reader has no use
   * for the file; an audit always hands one, since its rules read it
   */
  private readsRobots(): boolean {
    return this.options.loadRobots !== undefined || this.options.respectRobots === true;
  }

  private readRobots(origin: string): Promise<RobotsSnapshot> {
    if (this.options.loadRobots) return this.options.loadRobots(origin);
    return loadRobotsSnapshot(origin, {
      timeoutMs: this.options.timeout,
      ...(this.options.signal && { signal: this.options.signal }),
      ...(this.options.maxRetryAfterMs !== undefined && { maxRetryAfterMs: this.options.maxRetryAfterMs }),
      ...(this.options.backoffBaseMs !== undefined && { backoffBaseMs: this.options.backoffBaseMs }),
      onWait: (waitMs, status) => this.options.onWaiting?.({ host: new URL(origin).host, waitMs, reason: 'rate-limited', status }),
    });
  }

  /**
   * Get ready to request `url`'s host for the first time: read its own
   * robots.txt, in that host's turn, and note its Crawl-delay. Asked once a
   * host; later callers wait for the same reading.
   */
  private prepareHost(url: string): Promise<void> {
    const host = this.hostOf(url);
    let site = this.sites.get(host);
    if (!site) {
      const { origin } = new URL(url);
      const added: HostSite = { origin, robots: null, matcher: null, ready: Promise.resolve() };
      this.sites.set(host, added);
      if (this.readsRobots()) {
        added.ready = (async () => {
          await this.waitForTurn(robotsUrl(origin));
          added.robots = await this.readRobots(origin);
          if (this.options.respectRobots) added.matcher = robotsMatcherFor(added.robots, getUserAgent());
          const delay = added.matcher?.crawlDelaySeconds;
          const state = this.hostState(host);
          if (this.options.respectCrawlDelay && delay !== undefined && delay > 0) {
            state.crawlDelayMs = Math.min(Math.round(delay * 1000), MAX_CRAWL_DELAY_MS);
          }
          // The host's next request keeps its distance from this one
          const gap = Math.max(this.options.perHostDelayMs ?? 0, state.crawlDelayMs);
          if (gap > 0) this.nextHostSlot.set(host, Math.max(this.nextHostSlot.get(host) ?? 0, Date.now() + gap));
        })();
        // Whoever waits for it hears of a failure; nobody else has to
        added.ready.catch(() => {});
      }
      site = added;
    }
    return site.ready;
  }

  /**
   * A host first linked as `http:` answers on `https:`: its robots.txt was
   * read through that same redirect, so it is the https origin's from here on
   */
  private settleHostOrigin(landed: string): void {
    const site = this.sites.get(this.hostOf(landed));
    const { origin } = new URL(landed);
    if (!site || site.origin === origin || !origin.startsWith('https:')) return;
    site.origin = origin;
    if (site.robots) site.robots = { ...site.robots, origin, url: robotsUrl(origin) };
  }

  /** The robots.txt rules for a URL: its own host's; null when there are none to obey */
  private matcherFor(url: string): RobotsMatcher | null {
    if (!this.scope.wide) return this.robots;
    return this.sites.get(this.hostOf(url))?.matcher ?? null;
  }

  /** The host of a wider scope a page belongs to: the one that served it, or, for a page nothing served, the one asked */
  private hostOfPage(page: Pick<CrawledPage, 'url' | 'context'>): string {
    const served = this.hostOf(page.context?.finalUrl ?? page.url);
    return this.sites.has(served) ? served : this.hostOf(page.url);
  }

  /**
   * The host a page belongs to, with the robots.txt that governs it. Null
   * for a crawl of one host, whose pages all read {@link getRobotsSnapshot}.
   */
  siteOf(page: Pick<CrawledPage, 'url' | 'context'>): CrawledHost | null {
    if (!this.scope.wide) return null;
    const host = this.hostOfPage(page);
    const site = this.sites.get(host);
    return site ? { host, origin: site.origin, robots: site.robots } : null;
  }

  /** The hosts requested so far, the start host first */
  crawledHosts(): CrawledHost[] {
    return [...this.sites].map(([host, { origin, robots }]) => ({ host, origin, robots }));
  }

  /**
   * Crawl starting from a URL
   * @param startUrl - URL to start crawling from
   * @param maxPages - Override max pages (optional)
   * @param concurrency - Override concurrency (optional)
   * @returns Array of CrawledPage results
   */
  async crawl(
    startUrl: string,
    maxPages?: number,
    concurrency?: number
  ): Promise<CrawledPage[]> {
    // Reset state
    this.visited.clear();
    this.queue = this.newQueue();
    this.sites.clear();
    this.unreached.clear();
    this.fromSitemap.clear();
    this.outOfScope.clear();
    this.depthByUrl.clear();
    this.discoverySourceByUrl.clear();
    this.results = [];
    this.pageInfo = new WeakMap();
    this.activeCount = 0;
    this.linksSeen = 0;
    this.progressWaiters = [];
    this.hosts.clear();
    this.attempts.clear();
    this.crawlDelayMs = 0;
    this.report = Crawler.emptyReport();
    this.startedAt = Date.now();
    this.retryQueue = [];
    this.outcomes.clear();
    this.formStatus = new Map();
    this.newInFlight = 0;
    this.annotated = [];
    this.annotatedKeys.clear();
    this.linkDepth.clear();
    this.linkInFlight.clear();

    // Apply overrides
    if (maxPages !== undefined) {
      this.options.maxPages = maxPages;
    }
    if (concurrency !== undefined) {
      this.options.concurrency = concurrency;
    }

    // The start URL's host, until the start page answers and the crawl
    // settles on where it landed (see settleOrigin)
    try {
      const url = new URL(startUrl);
      this.ownHost = url.host;
    } catch {
      throw new Error(`Invalid start URL: ${startUrl}`);
    }
    this.robots = null;
    this.robotsSnapshot = null;
    this.landing = null;
    this.robotsBlockedSeen.clear();

    throwIfAborted(this.options.signal);

    // The start URL is requested as given (without its fragment and the
    // query parameters the page key drops); its key roots the depth measure
    const startForm = this.urlFilter.requestForm(startUrl);
    const normalizedStart = this.normalizeUrl(startForm);
    this.entryUrl = normalizedStart;
    this.depthByUrl.set(normalizedStart, 0);
    this.visited.add(normalizedStart);
    this.queue.push(startForm);
    this.linkDepth.set(startForm, 0);
    this.outcomes.queue(normalizedStart, startForm);
    this.recordDiscoverySource(normalizedStart, 'entry');

    // Process queue with concurrency control
    await this.processQueue();
    await this.crawlSitemapPages();

    // The other forms audited pages were linked in, asked what they answer
    await this.checkOtherForms();

    this.finishReport();
    this.reportProgress('', true);
    return this.results;
  }

  /**
   * Spend the page slots the links left on sitemap URLs nothing links to.
   *
   * Such a page keeps no depth, and is noted as unreached: the rules that ask
   * whether links lead to a page still answer that none does. A URL that gets
   * no slot, or whose turn the time limit takes, is left for the status check
   * the sitemap's URLs get anyway.
   */
  private async crawlSitemapPages(): Promise<void> {
    const list = this.options.sitemapPages;
    if (!list) return;
    while (this.results.length < this.options.maxPages && !this.report.stoppedByDeadline && !this.report.stoppedByMemory) {
      let queued = 0;
      for (const url of await list(this.crawledHosts())) {
        if (this.hasObserved(url) || !this.mayRequest(url) || this.isNonHtmlResource(url)) continue;
        const form = this.urlFilter.requestForm(url);
        const key = this.normalizeUrl(form);
        if (this.visited.has(key)) continue;
        this.fromSitemap.add(form);
        this.queueForm(form, key, undefined);
        queued++;
      }
      if (queued === 0) return;
      await this.processQueue();
    }
  }

  /**
   * Honour the site's Crawl-delay, capped, and say what it will cost.
   *
   * Applied to the crawl's host only: the crawl stays on that host, and the
   * delay is the site's request about its own server.
   */
  private applyCrawlDelay(startUrl: string): void {
    const seconds = this.robots?.crawlDelaySeconds;
    if (!this.options.respectCrawlDelay || seconds === undefined || seconds <= 0) return;
    const requestedMs = Math.round(seconds * 1000);
    const delayMs = Math.min(requestedMs, MAX_CRAWL_DELAY_MS);
    this.crawlDelayMs = delayMs;
    const spacing = Math.max(delayMs, this.options.perHostDelayMs ?? 0);
    const notice: CrawlDelayNotice = {
      host: this.hostOf(startUrl),
      delayMs,
      requestedMs,
      capped: requestedMs > delayMs,
      projectedMs: spacing * Math.max(0, this.options.maxPages - 1 + this.statusCheckAllowance()),
      ...(this.options.urlService && this.options.maxPages > 0 && { formChecks: this.options.maxPages }),
      ...(this.options.reservedChecks && { sitemapChecks: this.options.reservedChecks }),
    };
    this.report.crawlDelay = notice;
    this.options.onCrawlDelay?.(notice);
  }

  /**
   * Close the report: what was queued and never requested, per-host counts.
   *
   * A link left in the queue is a gap only when something cut the crawl
   * short: the time limit, the heap limit, or its host given up. A crawl that stopped at its
   * page limit found more links than it had pages to spend, and is complete.
   */
  private finishReport(): void {
    // Counted from the results, where a loop that a working form of the same
    // page replaced no longer stands
    this.report.loops = this.results.filter((page) => page.redirectLoop).length;
    const offHost = this.results.filter((page) => page.offHost);
    this.report.offHost = offHost.length;
    this.report.offHostSample = offHost.slice(0, OFF_HOST_SAMPLE).map((page) => stripUserinfo(page.url));
    const files = this.results.filter((page) => page.notHtml);
    this.report.notHtml = files.length;
    this.report.notHtmlSample = notHtmlAnswers(files.slice(0, NOT_HTML_SAMPLE));
    // A sitemap URL without a page slot is still status-checked: no gap
    const waiting = [...this.queue].filter((form) => !this.fromSitemap.has(form));
    const heldBack = new Map<string, number>();
    const left = [...waiting, ...this.annotated.filter((entry) => !this.visited.has(entry.key)).map((entry) => entry.form)].filter((form) => {
      if (!this.atHostLimit(form)) return true;
      const host = this.hostOf(form);
      heldBack.set(host, (heldBack.get(host) ?? 0) + 1);
      return false;
    });
    for (const url of left) {
      if (this.report.stoppedByDeadline || this.report.stoppedByMemory || this.hosts.get(this.hostOf(url))?.abandoned) {
        this.report.notFetched.push(url);
      }
    }
    if (this.results.length >= this.options.maxPages) this.report.pastLimit = left.length;
    if (this.scope.wide) this.report.hosts = this.hostReports(heldBack);
    this.report.outOfScope = [...this.outOfScope]
      .map(([host, seen]) => ({ host, ...seen, ...(this.scope.isExcluded(host) && { excluded: true }) }))
      .sort((a, b) => b.pages - a.pages || b.links - a.links || a.host.localeCompare(b.host));
    this.report.sitemapPages = this.results.filter((page) => this.unreached.has(this.normalizeUrl(page.url))).length;
    this.queue = this.newQueue();
    this.annotated = [];
    // Coverage is measured against what the crawl would have fetched: no more
    // than the pages its budget had left, however many links were queued
    const budget = Math.max(0, this.options.maxPages - this.results.length);
    if (this.report.notFetched.length > budget) this.report.notFetched.length = budget;
    for (const [host, state] of this.hosts) {
      if (state.rateLimitedPages > 0) {
        this.report.rateLimitedHosts.push({ host, pages: state.rateLimitedPages, lastRetryAfterS: state.lastRetryAfterS });
      }
      if (state.abandoned) this.report.abandonedHosts.push(host);
    }
  }

  /** What each covered host gave, the hosts named in `hosts` that no page led to included */
  private hostReports(heldBack: ReadonlyMap<string, number>): CrawlHostReport[] {
    const pages = new Map<string, number>([...this.sites.keys()].map((host) => [host, 0]));
    for (const page of this.results) {
      if (page.offHost || page.notHtml) continue;
      const host = this.hostOfPage(page);
      pages.set(host, (pages.get(host) ?? 0) + 1);
    }
    const seen = new Set([...pages.keys()].map((host) => new URL(`http://${host}`).hostname));
    for (const name of this.scope.named) if (!seen.has(name) && this.scope.includes(name)) pages.set(name, 0);
    return [...pages]
      .map(([host, count]) => {
        const delay = host === this.hostOf(this.landing?.origin ?? '') ? this.crawlDelayMs : (this.hosts.get(host)?.crawlDelayMs ?? 0);
        const robots = this.sites.get(host)?.robots;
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

  /** Whether a URL's host has used the pages one host may take */
  private atHostLimit(url: string): boolean {
    const limit = this.options.maxPagesPerHost;
    return this.scope.wide && !!limit && this.hostState(this.hostOf(url)).pages >= limit;
  }

  /**
   * Process the queue with concurrency control
   */
  private async processQueue(): Promise<void> {
    const workers: Promise<void>[] = [];
    // The memory guard reads the heap after each full collection, from here on
    this.heapWatch = new OldGenerationWatch();

    try {
      // Create worker promises
      for (let i = 0; i < this.options.concurrency; i++) {
        workers.push(this.worker());
      }

      // Wait for all workers to complete
      await Promise.all(workers);
    } finally {
      this.heapWatch.close();
      this.heapWatch = undefined;
    }
  }

  /**
   * Worker that processes URLs from the queue
   *
   * An empty queue only means the crawl is over when no request is still in
   * flight: a page being fetched can add links. So an idle worker waits for
   * a running page to finish and looks again, rather than leaving. Leaving
   * after a fixed pause made every crawl whose start page took longer than
   * that pause run one request at a time, whatever `concurrency` said.
   */
  private async worker(): Promise<void> {
    while (true) {
      throwIfAborted(this.options.signal);

      // Out of time: stop starting requests; what was fetched is kept. The
      // status checks after the page crawl keep their share of the limit
      if (this.options.deadline !== undefined && Date.now() >= this.options.deadline - this.checksReserveMs()) {
        this.report.stoppedByDeadline = true;
        break;
      }

      // Near the heap limit: stop starting pages; what was fetched is scored.
      // The start page is always fetched, so there is something to score.
      // Once one worker has seen it, none starts another page: a collection
      // can bring the next reading back under the line, and a crawl that went
      // on to its page limit would report a stop that never happened
      if (this.report.stoppedByMemory || (this.results.length > 0 && this.nearHeapLimit())) {
        this.report.stoppedByMemory = true;
        break;
      }

      // Nothing to start: at the page limit, or waiting on pages in flight
      // that may queue links (or another form of a page that failed)
      const next = this.getNextUrl();
      if (next) {
        if (this.scope.wide && this.landing && !(await this.admit(next))) continue;
        // A Crawl-delay or per-host delay can carry the wait into the share
        // kept for the status checks: the page goes back and the crawl stops
        // A page answered without a request takes no turn
        if (!this.options.isAnswered?.(next.url) && !(await this.pageTurn(next.url))) {
          this.putBack(next);
          this.report.stoppedByDeadline = true;
          break;
        }
        await this.processUrl(next.url, next.isNew);
        continue;
      }

      // Every host with a page left is waiting out a delay
      const waitMs = this.soonestPageMs();
      if (waitMs !== null) {
        const deadline = this.options.deadline;
        if (this.activeCount === 0 && deadline !== undefined && Date.now() + waitMs >= deadline - this.checksReserveMs()) {
          this.report.stoppedByDeadline = true;
          break;
        }
        await this.waitForProgress(waitMs);
        continue;
      }

      if (this.activeCount === 0) break;
      await this.waitForProgress();
    }
  }

  /**
   * Whether a page taken from the queue may be requested, once its host's
   * robots.txt is known. A link found before that file was read is judged
   * here, and gives its page slot back when the file keeps it out, or puts
   * the host's next request too far off to reserve.
   */
  private async admit(next: { url: string; isNew: boolean }): Promise<boolean> {
    await this.prepareHost(next.url);
    const matcher = this.matcherFor(next.url);
    if (!next.isNew) return true;
    if (!matcher || matcher.isAllowed(next.url)) {
      // The robots.txt just read may ask for a long delay: reserving that turn
      // now would hold every other host behind it (see `takePage`)
      if (this.options.isAnswered?.(next.url) || this.earliestStart(next.url) - Date.now() <= LOOK_AGAIN_AFTER_MS) return true;
      this.release(next);
      this.queue.unshift(next.url);
      return false;
    }
    this.noteRobotsBlocked(next.url);
    this.release(next);
    const key = this.normalizeUrl(next.url);
    this.depthByUrl.delete(key);
    this.unreached.delete(key);
    this.notifyProgress();
    return false;
  }

  /**
   * Wait for a page's turn. False when it would start inside the share of
   * the time limit kept for the status checks: a turn that late is not
   * taken, so its slot stays theirs, and a pause that runs into the share
   * ends the wait there.
   */
  private async pageTurn(url: string): Promise<boolean> {
    const deadline = this.options.deadline;
    if (deadline === undefined) {
      await this.waitForTurn(url);
      return true;
    }
    const stopAt = deadline - this.checksReserveMs();
    if (this.earliestStart(url) >= stopAt) return false;
    // A timer takes whole milliseconds, and the checks' share (half of the
    // limit, or a part of a check's time) need not be a whole number of them
    await this.waitForTurn(url, AbortSignal.timeout(Math.max(0, Math.ceil(stopAt - Date.now()))));
    return Date.now() < stopAt;
  }

  /** The soonest a request to this URL's host could start: the delays' slots and any pause */
  private earliestStart(url: string): number {
    const host = this.hostOf(url);
    return Math.max(Date.now(), this.nextGlobalSlot, this.nextHostSlot.get(host) ?? 0, this.hostState(host).pausedUntil);
  }

  /** Return a page taken from the queue unfetched, as `processUrl` releases one it fetched */
  private putBack(next: { url: string; isNew: boolean }): void {
    this.release(next);
    (next.isNew ? this.queue : this.retryQueue).unshift(next.url);
    this.notifyProgress();
  }

  /** Give back what taking a page from the queue took */
  private release(next: { url: string; isNew: boolean }): void {
    const state = this.hostState(this.hostOf(next.url));
    this.activeCount--;
    if (next.isNew) {
      this.newInFlight--;
      state.pages--;
    }
    this.linkInFlight.delete(next.url);
    state.inFlight--;
  }

  /**
   * Whether the old generation, as the last full collection left it, with
   * what scoring will keep for every page fetched or in flight, has passed
   * `heapStopRatio` of its limit (see `heap.ts`). What the end of a run holds
   * grows with the pages, not with the time left. Garbage does not count: V8 collects it
   * before the heap runs out. The last collection's reading may hold some,
   * so one over the line is confirmed by collecting before the crawl stops.
   */
  private nearHeapLimit(): boolean {
    const ratio = this.options.heapStopRatio ?? HEAP_STOP_RATIO;
    if (ratio >= 1 || !this.heapWatch) return false;
    const pages = this.results.length + this.activeCount;
    const room = processOldGenerationLimit() * ratio - scoringReserve(pages, this.linksSeen);
    return this.heapWatch.read() >= room && this.heapWatch.live() >= room;
  }

  /** Resolve when a page finishes (and may have queued links), the run is cancelled, or after `ms` */
  private waitForProgress(ms?: number): Promise<void> {
    return new Promise((resolve) => {
      const signal = this.options.signal;
      let timer: NodeJS.Timeout | undefined;
      const wake = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', wake);
        this.progressWaiters = this.progressWaiters.filter((waiter) => waiter !== wake);
        resolve();
      };
      this.progressWaiters.push(wake);
      signal?.addEventListener('abort', wake, { once: true });
      if (ms !== undefined) timer = setTimeout(wake, ms);
    });
  }

  /** Wake every idle worker */
  private notifyProgress(): void {
    const waiters = this.progressWaiters;
    this.progressWaiters = [];
    for (const wake of waiters) wake();
  }

  /**
   * The next form to fetch, and whether it is a new page key (which takes a
   * page slot) or another form of a key that already has a result.
   */
  private getNextUrl(): { url: string; isNew: boolean } | null {
    const retry = this.takeRetry();
    if (retry) return { url: retry, isNew: false };

    // Check max pages
    if (this.results.length + this.newInFlight >= this.options.maxPages) {
      return null;
    }

    this.releaseAnnotated();
    const url = this.takePage();
    if (!url) return null;
    this.newInFlight++;
    this.hostState(this.hostOf(url)).pages++;
    const depth = this.linkDepth.get(url);
    if (depth !== undefined) this.linkInFlight.set(url, depth);
    return { url, isNew: true };
  }

  /**
   * Take the next page off the queue: the first in line whose host has room,
   * or, with a wider scope, the front of the host that is next (see
   * {@link nextHost}).
   */
  private takePage(): string | null {
    if (!this.scope.wide) {
      const limit = this.options.perHostConcurrency ?? Infinity;
      for (;;) {
        const url = this.queue.takeFirst((host) => {
          const state = this.hostState(host);
          return state.abandoned || state.inFlight < limit;
        });
        if (url === undefined) return null;
        if (!this.hostState(this.hostOf(url)).abandoned) return this.claim(url);
        if (!this.fromSitemap.has(url)) this.report.notFetched.push(url);
      }
    }
    const next = this.nextHost();
    if (!next || next.startsAt - Date.now() > LOOK_AGAIN_AFTER_MS) return null;
    return this.claim(this.queue.take(next.host)!);
  }

  private claim(url: string): string {
    this.hostState(this.hostOf(url)).inFlight++;
    this.activeCount++;
    return url;
  }

  /**
   * Which host of a wider scope the next page comes from: the one whose
   * delays let it start soonest, so no host waits behind another's; then the
   * page fewest clicks from the start, then the host with fewest pages so
   * far, then the page found first. Null when none has a page to start.
   */
  private nextHost(): { host: string; startsAt: number } | null {
    const limit = this.options.perHostConcurrency ?? Infinity;
    const expected = this.options.nextAnswered?.();
    let best: { host: string; rank: number[] } | null = null;
    for (const { lane: host, next } of this.queue.fronts()) {
      const state = this.hostState(host);
      if (state.abandoned) {
        this.report.notFetched.push(...this.queue.drop(host).filter((url) => !this.fromSitemap.has(url)));
        continue;
      }
      if (state.inFlight >= limit || this.atHostLimit(next.url)) continue;
      if (next.url === expected) return { host, startsAt: 0 };
      const rank = [
        this.options.isAnswered?.(next.url) ? 0 : this.earliestStart(next.url),
        this.linkDepth.get(next.url) ?? Infinity,
        state.pages,
        next.order,
      ];
      const at = best ? rank.findIndex((value, index) => value !== best!.rank[index]) : 0;
      if (!best || (at !== -1 && rank[at]! < best.rank[at]!)) best = { host, rank };
    }
    return best && { host: best.host, startsAt: best.rank[0]! };
  }

  /** How long until some host of a wider scope can start a page; null when nothing waits on a delay alone */
  private soonestPageMs(): number | null {
    if (!this.scope.wide || this.results.length + this.newInFlight >= this.options.maxPages) return null;
    const next = this.nextHost();
    return next && Math.max(1, next.startsAt - Date.now());
  }

  /**
   * Move annotation targets into the queue once nothing found by a link at
   * their depth or above is queued or being fetched. A page's hreflang
   * alternates and rel=next/prev targets then take the page slots its links
   * left, whichever page answered first: a site with 30 locales does not
   * spend a 10-page crawl on translations of its home page. Each goes in
   * ahead of any deeper URL, so the queue stays in depth order.
   */
  private releaseAnnotated(): void {
    if (this.annotated.length === 0) return;
    const shallowest = this.annotated.reduce((min, entry) => Math.min(min, entry.depth), Infinity);
    let floor = Infinity;
    for (const depth of this.linkInFlight.values()) floor = Math.min(floor, depth);
    for (const form of this.queue) {
      if (this.options.maxPagesPerHost && this.atHostLimit(form)) continue;
      if (floor <= shallowest) return;
      const depth = this.linkDepth.get(form);
      if (depth !== undefined && depth < floor) floor = depth;
    }
    if (floor <= shallowest) return;

    const waiting: typeof this.annotated = [];
    for (const entry of this.annotated) {
      // Found by a link meanwhile: queued with that link
      if (this.visited.has(entry.key)) {
        this.annotatedKeys.delete(entry.key);
        continue;
      }
      if (entry.depth >= floor) {
        waiting.push(entry);
        continue;
      }
      this.annotatedKeys.delete(entry.key);
      this.visited.add(entry.key);
      this.depthByUrl.set(entry.key, entry.depth);
      this.outcomes.addForm(entry.key, entry.form);
      this.outcomes.queue(entry.key, entry.form);
      this.queue.insertBefore(entry.form, (form) => (this.depthByUrl.get(this.normalizeUrl(form)) ?? 0) > entry.depth);
    }
    this.annotated = waiting;
  }

  /**
   * The first URL of the retry queue whose host is not given up and has room
   * under the per-host limit, taken off it. URLs of a given-up host are dropped.
   */
  private takeRetry(): string | null {
    const limit = this.options.perHostConcurrency ?? Infinity;
    for (let index = 0; index < this.retryQueue.length; index++) {
      const candidate = this.retryQueue[index]!;
      const state = this.hostState(this.hostOf(candidate));
      if (!state.abandoned && state.inFlight >= limit) continue;
      this.retryQueue.splice(index, 1);
      if (!state.abandoned) return this.claim(candidate);
      index--;
    }
    return null;
  }

  /**
   * Back off a host that answered 429 or 503.
   *
   * Waits for its `Retry-After` (capped), or 5 s doubling to 60 s with 20%
   * jitter when it sent none. Every second backoff in a row also doubles
   * the host's delay for the rest of the run, so a crawl that keeps tripping
   * a rate limit slows down instead of hammering it. A 429 always counts
   * toward that. A 503 counts once per URL: one page that is down answers 503
   * to each of its retries, which says nothing about the host's other pages.
   */
  private backOff(url: string, status: number, retryAfter: string | undefined, attempt: number): number {
    const host = this.hostOf(url);
    const state = this.hostState(host);
    const requested = parseRetryAfter(retryAfter);
    if (requested !== null) state.lastRetryAfterS = Math.round(requested / 1000);
    const base = this.options.backoffBaseMs ?? 5_000;
    const fallback = Math.min(base * 2 ** (attempt - 1), MAX_ADAPTIVE_DELAY_MS) * (0.8 + Math.random() * 0.4);
    const waitMs = Math.round(requested !== null ? Math.min(requested, this.options.maxRetryAfterMs ?? 120_000) : fallback);

    state.pausedUntil = Math.max(state.pausedUntil, Date.now() + waitMs);
    const samePageAgain = status === 503 && state.unavailableUrls.has(url);
    if (status === 503) state.unavailableUrls.add(url);
    if (!samePageAgain && ++state.consecutiveBackoffs % 2 === 0) {
      state.extraDelayMs = Math.min(MAX_ADAPTIVE_DELAY_MS, Math.max(base, state.extraDelayMs * 2));
    }
    this.options.onWaiting?.({ host, waitMs, reason: 'rate-limited', status });
    return waitMs;
  }

  /** Count a page that ended badly against its host, and give the host up past the limit */
  private noteFailure(host: string): void {
    const state = this.hostState(host);
    state.consecutiveFailures++;
    if (state.consecutiveFailures >= HOST_FAILURE_LIMIT) state.abandoned = true;
  }

  private noteSuccess(host: string): void {
    const state = this.hostState(host);
    state.consecutiveFailures = 0;
    state.consecutiveBackoffs = 0;
    state.unavailableUrls.clear();
  }

  /**
   * Fetch one linked form for content and place its result under its page key.
   *
   * @param isNew - the key had no result yet, so this fetch takes a page slot
   */
  private async processUrl(url: string, isNew: boolean): Promise<void> {
    const host = this.hostOf(url);
    const key = this.normalizeUrl(url);
    // Only the start page's first fetch can end the run
    const isEntry = key === this.entryUrl && isNew;
    this.outcomes.startFetch(key, url);
    try {
      // Report progress
      this.reportProgress(url);
      this.options.onPageStart?.(url);

      // Fetch the page
      let fetchResult: FetchResult;
      try {
        fetchResult = await this.options.fetchPage!(url, this.options.timeout, {
          trackRedirects: true,
          keepRedirectFailure: true,
          ...(this.options.signal && { signal: this.options.signal }),
        });
      } catch (error) {
        // A page that failed to load is a finding; a cancelled run is not.
        rethrowIfAborted(error, this.options.signal);
        // A start page that cannot be loaded means the run could not happen,
        // as it does for a single page: scoring the failure read as a site
        // that got worse, not a job that is broken
        if (isEntry) throw error;
        this.observe(url, { status: 0, failure: 'network', finalStatus: 0 });
        this.settle(
          key,
          { url, context: this.createEmptyContext(url), error: requestFailureWords(error) },
          false,
          true
        );
        this.noteFailure(host);
        return;
      }

      // Redirects that never reach a page. At the start URL there is nothing
      // to crawl from, so the run stops naming the loop; anywhere else the
      // loop is a finding about that URL, and the crawl goes on.
      if (fetchResult.redirectFailure) {
        if (isEntry) throw redirectFailureError(url, fetchResult.redirectFailure);
        this.observeFetch(url, fetchResult, 0);
        if (fetchResult.redirectFailure.kind === 'too-many') {
          this.settle(key, { url, context: this.createEmptyContext(url), error: `${url} exceeded the redirect limit` }, false, true);
          this.noteFailure(host);
          return;
        }
        this.settle(key, { url, context: createAuditContext(url, fetchResult, {}), redirectLoop: true }, false, true);
        this.noteSuccess(host);
        return;
      }

      // A rate limit is the site asking us to slow down, not a client
      // error: wait and try again, and if it persists record the page as
      // rate-limited rather than score a 4xx we caused.
      if (fetchResult.statusCode === 429 || fetchResult.statusCode === 503) {
        const attempt = (this.attempts.get(url) ?? 0) + 1;
        this.attempts.set(url, attempt);
        if (attempt <= MAX_RATE_LIMIT_RETRIES) {
          this.backOff(url, fetchResult.statusCode, fetchResult.headers['retry-after'], attempt);
          (isNew ? this.queue : this.retryQueue).unshift(url);
          // Its slot is taken again with it
          if (isNew) this.hostState(host).pages--;
          this.outcomes.requeue(key);
          return;
        }
        const state = this.hostState(host);
        state.rateLimitedPages++;
        this.report.rateLimitedPages.push(url);
        this.observe(url, { status: fetchResult.statusCode, rateLimited: true, finalStatus: fetchResult.statusCode });
        // Says nothing about the page, so no other form is tried for it
        this.settle(
          key,
          {
            url,
            context: createAuditContext(url, fetchResult, {}),
            error: `rate-limited (HTTP ${fetchResult.statusCode}) after ${MAX_RATE_LIMIT_RETRIES} retries`,
            rateLimited: true,
          },
          false,
          false
        );
        this.noteFailure(host);
        if (isEntry) {
          throw new AuditError('rate-limited', rateLimitedMessage(host, fetchResult.statusCode, state.lastRetryAfterS));
        }
        return;
      }

      // A crawl that starts at an error page, or at something that is not a
      // page, has no site to judge: it ends as a single-page audit does
      if (isEntry) {
        const problem = startPageProblem(url, fetchResult);
        if (problem) throw problem;
      }

      if (fetchResult.statusCode >= 500) this.noteFailure(host);
      else this.noteSuccess(host);

      // The start page answered: settle the crawl's origin, robots.txt and
      // Crawl-delay before any of its links is queued
      const landed = fetchResult.finalUrl ?? fetchResult.redirectChain?.at(-1)?.url ?? url;
      if (isEntry && !this.landing) {
        await this.settleOrigin(url, landed);
      }

      // A URL whose redirects left the crawl's site lands on another site's
      // page: the redirect is recorded, the page is not rendered, scored or
      // read for links. The host's `www.` form and bare name are the same
      // site, as for the start URL. The start page decides the crawl's host
      // instead (see crawlLanding), so it is never one.
      if (!isEntry && !this.isSameSite(landed) && !(this.scope.wide && this.covers(landed))) {
        this.observeFetch(url, fetchResult, fetchResult.statusCode);
        const context = this.createEmptyContext(url);
        context.statusCode = fetchResult.statusCode;
        context.headers = fetchResult.headers;
        context.finalUrl = landed;
        if (fetchResult.redirectChain) context.redirectChain = fetchResult.redirectChain;
        const ok = fetchResult.statusCode >= 200 && fetchResult.statusCode < 300;
        this.settle(key, { url, context, offHost: true }, ok, fetchResult.statusCode >= 400);
        this.recordRedirectDiscovery(context);
        return;
      }

      // The page is the host's that served it, which a redirect may have
      // reached first: that host's robots.txt is read before anything uses it
      if (this.scope.wide && this.covers(landed)) {
        await this.prepareHost(landed);
        this.settleHostOrigin(landed);
      }

      // A file is not a page: a JSON answer has no title to miss. The start
      // page was turned away above when it is one, and an error answer is
      // judged as an error whatever it holds
      const answered2xx = fetchResult.statusCode >= 200 && fetchResult.statusCode < 300;
      if (!isEntry && answered2xx && !isHtmlAnswer(fetchResult.headers['content-type'], fetchResult.html)) {
        this.observeFetch(url, fetchResult, fetchResult.statusCode);
        const file: CrawledPage = { url, context: fileContext(this.createEmptyContext(url), fetchResult), notHtml: true };
        this.settle(key, file, true, false);
        this.recordRedirectDiscovery(file.context);
        this.pageInfo.set(file, this.buildPageInfo(file));
        parkPage(file.context);
        return;
      }

      // Render in a browser if a renderer was provided: the form fetched,
      // not the page key, which may be a URL nobody linked
      let render: PageRenderResult | undefined;
      if (this.options.renderPage) {
        try {
          render = await this.options.renderPage(url);
        } catch (error) {
          rethrowIfAborted(error, this.options.signal);
          // Rendering failed, continue with the HTTP response alone
        }
      }

      // Create audit context. Internal means the crawl's host, which is not
      // the page's own when the start URL redirected off the site.
      const context = createAuditContext(url, fetchResult, render?.cwv ?? {}, {
        originHost: this.ownHost,
        ...(this.scope.wide && { isInternalHost: this.isInternalHost }),
      });
      if (this.options.signal) {
        context.signal = this.options.signal;
      }
      if (render) applyRender(context, render);

      // Place the result under its key: an error page lets another linked
      // form of the same page be tried
      this.observeFetch(url, fetchResult, fetchResult.statusCode);
      const ok = fetchResult.statusCode >= 200 && fetchResult.statusCode < 300;
      const page: CrawledPage = { url, context };
      this.linksSeen += context.links.length;
      this.settle(key, page, ok, fetchResult.statusCode >= 400);

      // Discover new URLs from links
      this.discoverUrls(context);

      // Record canonical/redirect discovery (canonical targets also get queued)
      this.discoverFromPageSignals(context);

      // hreflang and rel=next/prev targets wait their turn
      this.discoverAnnotated(context);

      // The crawl has read what it needs from the document. Its record for
      // the site graph is taken now, and the page is parked until scoring
      // reads it again (see park.ts)
      this.pageInfo.set(page, this.buildPageInfo(page));
      const index = this.outcomes.get(key)?.result;
      const keepOpen = ok && index !== undefined && this.results[index] === page && this.options.onPageReady?.(page, index) === true;
      parkPage(context, { keepOpen });
    } finally {
      this.activeCount--;
      if (isNew) this.newInFlight--;
      this.linkInFlight.delete(url);
      this.hostState(host).inFlight--;
      this.notifyProgress();
    }
  }

  /**
   * Put a content fetch's result under its page key (see {@link KeyOutcomes})
   * and queue the key's next linked form when it should move on.
   */
  private settle(key: string, page: CrawledPage, ok: boolean, moveOn: boolean): void {
    const next = this.outcomes.finish(key, ok, moveOn, {
      push: () => this.results.push(page) - 1,
      replace: (index) => {
        this.results[index] = page;
      },
    });
    if (next) {
      this.retryQueue.push(next);
      this.outcomes.requeue(key);
    }
  }

  /**
   * Record what an exact URL answered first; the first observation stands.
   * The run's request service learns it too, so a rule that walks the URL's
   * redirects later reads this answer instead of asking again.
   */
  private observe(url: string, observation: UrlObservation, headers?: Record<string, string>): void {
    if (this.formStatus.has(url)) return;
    this.formStatus.set(url, observation);
    this.options.urlService?.recordFirstHop(url, {
      status: observation.status,
      ...(observation.location !== undefined && { location: observation.location }),
      ...(observation.failure !== undefined && { failure: observation.failure as UrlFailure }),
      ...(observation.rateLimited && { rateLimited: true }),
      ...(headers && { headers }),
    });
  }

  /**
   * Record a content fetch: each hop of its redirect chain is what that exact
   * URL answered first, so a form the fetch passed through (`/a/` reached
   * from `/a`) needs no check of its own. The requested form also keeps the
   * status the fetch ended on (`finalStatus`; 0 when it reached no page).
   */
  private observeFetch(url: string, fetchResult: FetchResult, finalStatus: number): void {
    const chain = fetchResult.redirectChain ?? [];
    if (chain.length === 0) {
      this.observe(url, { status: fetchResult.statusCode, finalStatus, ...headerFields(fetchResult.headers) }, fetchResult.headers);
      return;
    }
    chain.forEach((hop, index) => {
      const next = chain[index + 1];
      const last = index === chain.length - 1 && !fetchResult.redirectFailure;
      this.observe(
        hop.url,
        {
          status: hop.statusCode,
          ...(next && { location: next.url }),
          ...(hop.url === url && { finalStatus }),
          ...(last && headerFields(fetchResult.headers)),
        },
        last ? fetchResult.headers : undefined
      );
    });
    // A chain that does not start at the requested URL (never expected)
    this.observe(url, { status: chain[0].statusCode, finalStatus });
  }

  /**
   * How many status checks may follow the page crawl: the other linked forms
   * (at most `maxPages`, made only with a request service) and the run's
   * reserved checks.
   */
  private statusCheckAllowance(): number {
    return (this.options.urlService ? this.options.maxPages : 0) + (this.options.reservedChecks ?? 0);
  }

  /**
   * The share of the time limit the status checks after the page crawl may
   * need, so a crawl that fills its limit still leaves them their turn. One
   * check per gap the host asks for (the larger of `delay_ms`, the per-host
   * delay and Crawl-delay), or per {@link ASSUMED_CHECK_MS} spread over the
   * requests allowed in flight, whichever is longer. Never more than half the
   * limit: the pages come first.
   */
  private checksReserveMs(): number {
    const deadline = this.options.deadline;
    if (deadline === undefined) return 0;
    const half = Math.max(0, (deadline - this.startedAt) / 2);
    const parallel = Math.max(1, Math.min(this.options.concurrency, this.options.perHostConcurrency ?? this.options.concurrency));
    const perCheck = Math.max(
      this.options.delayMs ?? 0,
      this.options.perHostDelayMs ?? 0,
      this.crawlDelayMs,
      ASSUMED_CHECK_MS / parallel
    );
    const reserved = this.options.reservedChecks ?? 0;
    const upper = Math.min(half, (this.statusCheckAllowance()) * perCheck);
    // Far from the limit, the bound is enough; near it, count the forms known
    if (upper === 0 || Date.now() < deadline - upper) return upper;
    const forms = this.options.urlService
      ? Math.min(this.options.maxPages, this.outcomes.otherForms().filter((form) => !this.formStatus.has(form)).length)
      : 0;
    return Math.min(half, (forms + reserved) * perCheck);
  }

  /**
   * Whether the crawl would request this URL: on the origin it settled on,
   * allowed by the include and exclude patterns, and by robots.txt when it
   * obeys robots.txt. Asks nothing and counts nothing.
   */
  mayRequest(url: string): boolean {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    const origin = this.landing?.origin ?? (this.entryUrl ? new URL(this.entryUrl).origin : null);
    if (this.scope.wide) {
      // The same test, against the host's own origin
      if (this.sites.get(parsed.host)?.origin !== parsed.origin || !this.scope.includes(parsed.host)) return false;
    } else if (parsed.origin !== origin) return false;
    // A listed URL carrying credentials is not sent them
    if (parsed.username || parsed.password) return false;
    if (!this.urlFilter.shouldCrawl(this.normalizeUrl(url))) return false;
    return this.matcherFor(url)?.isAllowed(url) ?? true;
  }

  /** Whether the crawl already knows what this exact URL answered first */
  hasObserved(url: string): boolean {
    return this.formStatus.has(url);
  }

  /**
   * Ask each URL what it answers first (status, `Location`, headers), without
   * following redirects, through the run's request service (none without
   * one: every URL counts as not checked): a HEAD, confirmed
   * with GET when the HEAD fails. Each request waits its turn like a page
   * fetch, so Crawl-delay and the per-host delay space them too. Stops
   * starting requests at `deadline` (default: the crawl's time limit), and
   * stops a check still under way there (a 429 being waited out): it counts
   * as not checked.
   *
   * A check that got no answer is kept with its failure: it means "could not
   * verify", never "broken".
   *
   * With a `kind`, `onStatusChecks` is told when the checks start, after
   * each answer, and when they end.
   *
   * @returns the observations, how many URLs the time limit left unasked,
   *          and how many were skipped because their host was given up
   */
  async checkStatuses(
    urls: string[],
    options: { deadline?: number; kind?: StatusCheckProgress['kind'] } = {}
  ): Promise<{ observed: Map<string, UrlObservation>; notChecked: number; givenUp: number }> {
    const observed = new Map<string, UrlObservation>();
    const service = this.options.urlService;
    if (!service) return { observed, notChecked: urls.length, givenUp: 0 };
    const deadline = options.deadline ?? this.options.deadline;
    const stop = deadline === undefined ? undefined : AbortSignal.timeout(Math.max(0, deadline - Date.now()));
    // With several hosts, whichever may be asked soonest goes next: one with a
    // long Crawl-delay does not hold up the others' checks
    const byHost = this.scope.wide ? new Frontier((url) => this.hostOf(url)) : null;
    if (byHost) for (const url of urls) byHost.push(url);
    let next = 0;
    const takeNext = async (): Promise<string> => {
      if (!byHost) return urls[next - 1]!;
      for (;;) {
        const [soonest] = byHost
          .fronts()
          .map(({ lane, next: { url } }) => ({ lane, startsAt: this.hostState(lane).abandoned ? 0 : this.earliestStart(url) }))
          .sort((a, b) => a.startsAt - b.startsAt);
        const waitMs = soonest!.startsAt - Date.now();
        if (waitMs <= LOOK_AGAIN_AFTER_MS || stop?.aborted) return byHost.take(soonest!.lane)!;
        // Each worker has one URL to its name, so a front is always left
        await this.sleep(waitMs - LOOK_AGAIN_AFTER_MS / 2, stop);
        throwIfAborted(this.options.signal);
      }
    };
    let notChecked = 0;
    let givenUp = 0;
    const outOfTime = () => deadline !== undefined && Date.now() >= deadline;
    const kind = options.kind;
    const report = (done: boolean) => {
      if (kind && urls.length > 0) {
        this.options.onStatusChecks?.({ kind, checked: observed.size, total: urls.length, done });
      }
    };
    report(false);
    const worker = async () => {
      while (next < urls.length) {
        throwIfAborted(this.options.signal);
        if (outOfTime()) {
          notChecked += urls.length - next;
          next = urls.length;
          return;
        }
        next++;
        const url = await takeNext();
        if (this.hostState(this.hostOf(url)).abandoned) {
          givenUp++;
          continue;
        }
        await this.waitForTurn(url, stop);
        if (outOfTime()) {
          notChecked++;
          continue;
        }
        let info: UrlInfo;
        try {
          // A GET after a refused HEAD is a second request: it waits its turn too
          info = await service.firstHop(url, stop, () => this.waitForTurn(url, stop));
        } catch (error) {
          rethrowIfAborted(error, this.options.signal);
          if (!stop?.aborted) throw error;
          notChecked++;
          continue;
        }
        observed.set(url, observationOf(info));
        report(false);
      }
    };
    const workers = Math.max(1, Math.min(this.options.concurrency, urls.length));
    await Promise.all(Array.from({ length: workers }, worker));
    report(true);
    return { observed, notChecked, givenUp };
  }

  /**
   * Check the other forms audited pages were linked in (`/a` beside the
   * `/a/` that was fetched), at most `maxPages` requests a crawl, in the order
   * the pages were found. Their first responses join the observations, so a
   * rule judges the form a page linked whichever form the crawl fetched. A
   * form a content fetch already passed through (`/a/` reached from `/a`)
   * counts as checked without a request of its own.
   */
  private async checkOtherForms(): Promise<void> {
    const eligible = this.outcomes.otherForms();
    if (eligible.length === 0 || !this.options.urlService) return;
    const unobserved = eligible.filter((form) => !this.formStatus.has(form));
    const { observed } = await this.checkStatuses(unobserved.slice(0, this.options.maxPages), { kind: 'link-forms' });
    for (const [url, observation] of observed) this.formStatus.set(url, observation);
    this.report.formChecks = eligible.filter((form) => this.formStatus.has(form)).length;
    this.report.formChecksEligible = eligible.length;
  }

  /**
   * Build the site-wide link graph from the pages just crawled.
   *
   * Call after `crawl()`. Unlike discovery, this includes nofollow links and
   * links the URL filter excluded from crawling: a page that is linked is not
   * orphaned regardless of whether we chose to follow the link. Self-links are
   * ignored so a page cannot be its own inbound reference.
   *
   * @returns The graph, shared by reference across every page's context
   */
  buildSiteContext(): SiteContext {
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
    const startKey = this.landing?.adopted ? this.normalizeUrl(this.landing.landed) : this.entryUrl;
    const keyOf = (url: string): string => {
      const key = this.normalizeUrl(url);
      return key === this.entryUrl ? startKey : key;
    };

    for (const page of this.results) {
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
      pages.set(from, this.buildPageInfo(page));

      // A page that redirected off the host is not the site's, and a file is none: no page, no links
      if (page.error || page.offHost || page.notHtml) continue;
      pageCount++;

      const targets = new Set<string>();

      for (const link of page.context.links) {
        if (!link.isInternal) continue;

        const to = keyOf(link.href);
        if (to === from) continue;
        if (!this.covers(to)) continue;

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

    if (this.scope.wide) this.shortenDepths(inboundEdgesByUrl);
    const unreached = this.unreachedKeys(inboundLinksByUrl);

    const site: SiteContext = {
      entryUrl: startKey,
      ...(this.landing && { origin: this.landing.origin }),
      pageCount,
      depthByUrl: this.depthByUrl,
      inboundLinksByUrl,
      outboundLinksByUrl,
      pages,
      discoverySourceByUrl: this.discoverySourceByUrl,
      inboundEdgesByUrl,
      redirectTargetByUrl,
      formStatus: this.formStatus,
      normalize: keyOf,
      ...(unreached.size > 0 && { unreached }),
    };
    // A page counts once, whatever URLs of the crawl lead to it
    for (const page of this.results) if (!page.error && !page.offHost && onlyRedirects({ url: page.url, site })) site.pageCount--;
    return site;
  }

  /**
   * The page keys no crawled page the links lead to links to. A sitemap page
   * that such a page does link to (with a nofollow link, which the crawl does
   * not follow) is reached, and so is what it links to.
   */
  private unreachedKeys(inbound: ReadonlyMap<string, ReadonlySet<string>>): Set<string> {
    const unreached = new Set(this.unreached);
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
  private shortenDepths(edges: ReadonlyMap<string, readonly InboundEdge[]>): void {
    const outbound = new Map<string, string[]>();
    for (const [to, inbound] of edges) {
      if (!this.depthByUrl.has(to)) continue;
      for (const { from, nofollow } of inbound) {
        if (nofollow || !this.depthByUrl.has(from)) continue;
        const targets = outbound.get(from);
        if (targets) targets.push(to);
        else outbound.set(from, [to]);
      }
    }
    const levels: string[][] = [];
    for (const [key, depth] of this.depthByUrl) (levels[depth] ??= []).push(key);
    for (let depth = 0; depth < levels.length; depth++) {
      for (const from of levels[depth] ?? []) {
        if (this.depthByUrl.get(from) !== depth) continue;
        for (const to of outbound.get(from) ?? []) {
          if (this.depthByUrl.get(to)! <= depth + 1) continue;
          this.depthByUrl.set(to, depth + 1);
          (levels[depth + 1] ??= []).push(to);
        }
      }
    }
  }

  /**
   * One crawled page's record, with this crawl's robots.txt answer. Taken
   * when the page was fetched, before it was parked; built here for a page
   * that has none.
   */
  private buildPageInfo(page: CrawledPage): SitePageInfo {
    const taken = this.pageInfo.get(page);
    if (taken) return taken;
    // Best-effort: the matcher exists only when respectRobots is on, so
    // "unknown" is reported as false.
    const matcher = this.matcherFor(page.url);
    return buildSitePageInfo(page, matcher ? !matcher.isAllowed(page.url) : false);
  }

  /** What the crawl recorded about a page it returned (`SiteContext.pages` holds the same) */
  infoOf(page: CrawledPage): SitePageInfo {
    return this.buildPageInfo(page);
  }

  /**
   * The page was reached through a redirect to another page of the site, not
   * to another form of its own address. The start page of a crawl that moved
   * to where it landed is that page.
   */
  wasRedirected({ url, context }: Pick<CrawledPage, 'url' | 'context'>): boolean {
    const chain = context?.redirectChain;
    if (!chain || chain.length < 2) return false;
    const key = this.normalizeUrl(url);
    if (key === this.entryUrl && this.landing?.adopted) return false;
    return this.normalizeUrl(chain[chain.length - 1]!.url) !== key;
  }

  /** Clicks from the start page to a URL, when the crawl found one */
  depthOf(url: string): number | undefined {
    return this.depthByUrl.get(this.normalizeUrl(url));
  }

  /** Count a linked URL robots.txt keeps the crawl from, once */
  private noteRobotsBlocked(form: string): void {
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
    // On a host whose robots.txt is not read yet, `admit` judges it later
    const matcher = this.matcherFor(form);
    if (matcher && !matcher.isAllowed(form)) {
      this.noteRobotsBlocked(form);
      return false;
    }
    return true;
  }

  /**
   * Note a linked form the crawl may fetch. A new page key is queued with
   * this form; a key already known keeps the form for its status check, and
   * a key whose result was an error page fetches it next. No `depth` means
   * no link leads there from the start page.
   */
  private queueForm(form: string, key: string, depth: number | undefined): void {
    const isNewForm = this.outcomes.addForm(key, form);
    if (!this.visited.has(key)) {
      this.visited.add(key);
      // Depth is recorded on first discovery only: the queue is FIFO and a
      // key is queued at most once, so this is its shortest path
      if (depth !== undefined) {
        this.depthByUrl.set(key, depth);
        this.linkDepth.set(form, depth);
      } else {
        this.unreached.add(key);
      }
      this.queue.push(form);
      this.outcomes.queue(key, form);
      return;
    }
    if (isNewForm && this.outcomes.get(key)?.state === 'failed') {
      this.retryQueue.push(form);
      this.outcomes.requeue(key);
    }
  }

  /**
   * Discover and queue new URLs from page links
   */
  private discoverUrls(context: AuditContext): void {
    const parentDepth = this.depthOfPage(context);
    const elsewhere = new Set<string>();

    for (const link of context.links) {
      // Only follow internal links
      if (!link.isInternal) {
        this.noteOutOfScope(link.href, elsewhere);
        continue;
      }

      // Requested as linked; deduplicated by its page key
      const form = this.urlFilter.requestForm(link.href);
      const normalizedUrl = this.normalizeUrl(form);

      // A page of a covered host: `ttps://example.com/` names the host and
      // is still no page to fetch
      if (!this.covers(normalizedUrl)) {
        continue;
      }

      // Skip non-HTML resources
      if (this.isNonHtmlResource(normalizedUrl)) {
        continue;
      }

      // Found via an anchor — this counts even for nofollow links and URLs the
      // filters below exclude from crawling: discovered is not the same as
      // followed. Isolated-URL rules key on the absence of this source.
      this.recordDiscoverySource(normalizedUrl, 'link');

      // Skip nofollow links
      if (link.isNoFollow) {
        continue;
      }

      // Include/exclude patterns and robots.txt, and say how many robots kept out
      if (!this.mayFetch(form, normalizedUrl)) {
        continue;
      }

      this.queueForm(form, normalizedUrl, parentDepth === undefined ? undefined : parentDepth + 1);
    }
  }

  /** The depth links on this page count from; undefined on a page no link leads to */
  private depthOfPage(context: AuditContext): number | undefined {
    const key = this.normalizeUrl(context.url);
    return this.unreached.has(key) ? undefined : (this.depthByUrl.get(key) ?? 0);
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
    if (!this.scope.underDomain(host) || this.scope.includes(target.host) || bareHost(host) === bareHost(withoutPort(this.ownHost))) return;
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
  private discoverFromPageSignals(context: AuditContext): void {
    const canonicalHref = context.$('link[rel="canonical"]').first().attr('href');
    if (canonicalHref !== undefined) {
      try {
        const canonicalUrl = new URL(canonicalHref, baseUrlOf(context)).href;
        if (this.covers(canonicalUrl) && !this.isNonHtmlResource(canonicalUrl)) {
          const form = this.urlFilter.requestForm(canonicalUrl);
          const normalizedCanonical = this.normalizeUrl(form);
          this.recordDiscoverySource(normalizedCanonical, 'canonical');

          if (this.mayFetch(form, normalizedCanonical)) {
            // A canonical declares page equivalence, so the target sits at the
            // same click distance as the page that points at it.
            this.queueForm(form, normalizedCanonical, this.depthOfPage(context));
          }
        }
      } catch {
        // An unresolvable canonical is a per-page finding, not recorded here.
      }
    }

    this.recordRedirectDiscovery(context);
  }

  /**
   * Now that the fetch records the chain, every URL a redirect pointed AT was
   * discovered by that redirect. The first entry is the URL originally
   * requested — it was reached some other way (entry, link, sitemap), so
   * skipping it keeps a page fetched without any redirect from claiming to
   * have discovered itself.
   */
  private recordRedirectDiscovery(context: AuditContext): void {
    if (!context.redirectChain) return;
    for (const hop of context.redirectChain.slice(1)) {
      if (!this.covers(hop.url)) continue;
      this.recordDiscoverySource(this.normalizeUrl(hop.url), 'redirect');
    }
  }

  /**
   * Note the same-host targets of the page's hreflang alternates and its
   * rel=next/prev links as discovered, and set them aside for the crawl:
   * they are fetched within `max_pages`, after the URLs found by links at
   * the same depth (see {@link releaseAnnotated}). URL patterns and
   * robots.txt apply as to a link.
   */
  private discoverAnnotated(context: AuditContext): void {
    const parentDepth = this.depthOfPage(context);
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
      if (!this.covers(url) || this.isNonHtmlResource(url)) return;
      const form = this.urlFilter.requestForm(url);
      const key = this.normalizeUrl(form);
      this.recordDiscoverySource(key, source);
      if (this.visited.has(key) || this.annotatedKeys.has(key)) return;
      if (!this.mayFetch(form, key)) return;
      // From a page no link leads to: by now every link's page has had its turn
      if (parentDepth === undefined) return this.queueForm(form, key, undefined);
      this.annotatedKeys.add(key);
      this.annotated.push({ form, key, depth: parentDepth + 1 });
    });
  }

  /** Links to this host are internal: the scope as a page's context carries it */
  private readonly isInternalHost = (host: string): boolean => this.scope.includes(host);

  /**
   * Check if a URL is http(s) and on a host the crawl covers
   */
  private covers(url: string): boolean {
    try {
      const urlObj = new URL(url);
      return (urlObj.protocol === 'http:' || urlObj.protocol === 'https:') && this.scope.includes(urlObj.host);
    } catch {
      return false;
    }
  }

  /**
   * Record one discovery source for a normalised URL; sources accumulate.
   */
  private recordDiscoverySource(normalizedUrl: string, source: DiscoverySource): void {
    let sources = this.discoverySourceByUrl.get(normalizedUrl);
    if (!sources) {
      sources = new Set<DiscoverySource>();
      this.discoverySourceByUrl.set(normalizedUrl, sources);
    }
    sources.add(source);
  }

  /** Whether a URL is on the crawled host, its `www.` form or its bare name */
  private isSameSite(url: string): boolean {
    try {
      return bareHost(new URL(url).host) === bareHost(this.ownHost);
    } catch {
      return false;
    }
  }

  /**
   * Check if URL points to a non-HTML resource
   */
  private isNonHtmlResource(url: string): boolean {
    const nonHtmlExtensions = [
      '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
      '.zip', '.rar', '.tar', '.gz',
      '.jpg', '.jpeg', '.png', '.gif', '.svg', '.webp', '.ico',
      '.mp3', '.mp4', '.avi', '.mov', '.wmv',
      '.css', '.js', '.json', '.xml',
    ];

    try {
      const urlObj = new URL(url);
      const pathname = urlObj.pathname.toLowerCase();
      return nonHtmlExtensions.some(ext => pathname.endsWith(ext));
    } catch {
      return false;
    }
  }

  /**
   * Normalize URL using the URL filter (removes tracking params, fragments, etc.)
   */
  private normalizeUrl(url: string): string {
    return this.urlFilter.normalizeUrl(url);
  }

  /**
   * Report progress via callback
   */
  private reportProgress(currentUrl: string, done = false): void {
    if (!this.options.onProgress) return;

    const crawled = this.results.length;
    // Never advertise more pages than the crawl will actually audit, and never
    // let the target shrink below what has already been done.
    const total = Math.max(
      crawled,
      Math.min(crawled + this.queue.length + this.activeCount, this.options.maxPages)
    );

    this.options.onProgress({
      crawled,
      total,
      currentUrl,
      discovered: this.visited.size,
      maxPages: this.options.maxPages,
      done,
    });
  }

  /**
   * Create an empty context for failed fetches
   */
  private createEmptyContext(url: string): AuditContext {
    return {
      url,
      html: '',
      $: cheerio.load(''),
      headers: {},
      statusCode: 0,
      responseTime: 0,
      cwv: {},
      links: [],
      images: [],
      invalidLinks: [],
      specialLinks: [],
      figures: [],
      inlineSvgs: [],
      pictureElements: [],
    };
  }

  /**
   * Sleep helper
   */
  private sleep(ms: number, stop?: AbortSignal): Promise<void> {
    return waitUnlessAborted(ms, this.options.signal, stop);
  }

  /**
   * Hold a worker until this request is allowed to start.
   *
   * The slot is reserved synchronously before the await, so concurrent workers
   * queue behind each other instead of all reading the same "last request"
   * timestamp and starting together — which is how a delay silently becomes
   * no delay at concurrency > 1. `stop` ends the wait early (a status check
   * at the time limit); the caller checks it after.
   */
  private async waitForTurn(url: string, stop?: AbortSignal): Promise<void> {
    const host = this.hostOf(url);
    const state = this.hostState(host);
    const delay = this.options.delayMs ?? 0;
    const crawlDelay = this.landing && host === new URL(this.landing.origin).host ? this.crawlDelayMs : state.crawlDelayMs;
    const hostDelay = Math.max(this.options.perHostDelayMs ?? 0, crawlDelay) + state.extraDelayMs;

    if (delay > 0 || hostDelay > 0) await this.reserveSlot(host, delay, hostDelay, stop);

    // A pause set while this request waited for its slot (another page got a
    // 429) still applies: a reserved slot is not permission to ignore it.
    while (state.pausedUntil > Date.now() && !stop?.aborted) {
      throwIfAborted(this.options.signal);
      await this.sleep(state.pausedUntil - Date.now(), stop);
    }
  }

  /**
   * The turns of the requests that are not pages: link checks, what rules
   * ask, sitemaps. They share each host's queue with its pages. A host that
   * asks for no gap has them limited by the requests in flight alone.
   */
  readonly pace: RequestPace = {
    gapMs: (url) => this.restGapMs(this.paceHost(url)),
    pause: (url, until) => {
      const state = this.hostState(this.paceHost(url));
      state.pausedUntil = Math.max(state.pausedUntil, until);
    },
    ready: async (url, stop) => {
      const { deadline } = this.options;
      if (deadline === undefined || this.restGapMs(this.paceHost(url)) === 0) return;
      const wait = new AbortController();
      const over = stop ? AbortSignal.any([wait.signal, stop]) : wait.signal;
      void this.pagesOver.then(() => wait.abort());
      if (Date.now() < deadline) await this.sleep(deadline - Date.now(), over);
    },
    turn: async (url, stop) => {
      const host = this.paceHost(url);
      const state = this.hostState(host);
      const gap = this.restGapMs(host);
      if (gap > 0) {
        const start = Math.max(Date.now(), this.nextHostSlot.get(host) ?? 0);
        // The time limit is the pages'. What follows them may take as long again
        const { deadline } = this.options;
        if (deadline !== undefined && start >= deadline + (deadline - this.startedAt)) return false;
        this.nextHostSlot.set(host, start + gap);
        await this.sleep(start - Date.now(), stop);
      }
      while (state.pausedUntil > Date.now() && !stop?.aborted) await this.sleep(state.pausedUntil - Date.now(), stop);
      throwIfAborted(this.options.signal);
      return true;
    },
  };

  private endPages!: () => void;
  private readonly pagesOver = new Promise<void>((resolve) => (this.endPages = resolve));

  /**
   * The pages and the status checks that follow them are over, or the crawl
   * failed. Under a time limit, requests to a host that asks for a gap start
   * only now: each would take a page's turn.
   */
  releaseRest(): void {
    this.endPages();
  }

  /** Whose queue a URL waits in: the site's own for its `www.` form, bare name and other scheme */
  private paceHost(url: string): string {
    return this.landing && this.isSameSite(url) ? this.hostOf(this.landing.origin) : this.hostOf(url);
  }

  /** The host's Crawl-delay, what its rate limits added, and `per_host_delay_ms` when it was raised */
  private restGapMs(host: string): number {
    const state = this.hosts.get(host);
    const isOwn = this.landing !== null && host === this.hostOf(this.landing.origin);
    if (!isOwn && !this.sites.has(host)) return state?.extraDelayMs ?? 0;
    const raised = (this.options.perHostDelayMs ?? 0) > DEFAULT_PER_HOST_DELAY_MS ? this.options.perHostDelayMs! : 0;
    return Math.max(raised, isOwn ? this.crawlDelayMs : (state?.crawlDelayMs ?? 0)) + (state?.extraDelayMs ?? 0);
  }

  /** Reserve this request's start time, synchronously, then wait for it */
  private async reserveSlot(host: string, delay: number, hostDelay: number, stop?: AbortSignal): Promise<void> {
    const now = Date.now();
    const nextAllowed = Math.max(
      now,
      this.nextGlobalSlot,
      this.nextHostSlot.get(host) ?? 0
    );

    this.nextGlobalSlot = nextAllowed + delay;
    this.nextHostSlot.set(host, nextAllowed + hostDelay);

    const wait = nextAllowed - now;
    if (wait > 0) await this.sleep(wait, stop);
    throwIfAborted(this.options.signal);
  }
}

/** What is kept of an answer that is a file, on a context with no document */
function fileContext(context: AuditContext, answer: FetchResult): AuditContext {
  const { html, headers, statusCode, responseTime, finalUrl, redirectChain } = answer;
  return { ...context, html, headers, statusCode, responseTime, ...(finalUrl !== undefined && { finalUrl }), ...(redirectChain && { redirectChain }) };
}

/** The files of a crawl as its coverage names them */
export function notHtmlAnswers(files: readonly CrawledPage[]): NotHtmlAnswer[] {
  return files.map(({ url, context }) => ({
    url: stripUserinfo(url),
    contentType: context.headers['content-type'] ?? null,
    sizeBytes: fileSize(context.headers, context.html),
  }));
}

/** The response headers an observation keeps */
function headerFields(headers: Record<string, string> | undefined): Pick<UrlObservation, 'xRobotsTag' | 'link'> {
  return {
    ...(headers?.['x-robots-tag'] !== undefined && { xRobotsTag: headers['x-robots-tag'] }),
    ...(headers?.['link'] !== undefined && { link: headers['link'] }),
  };
}

/** A request service answer, as an observation */
function observationOf(info: UrlInfo): UrlObservation {
  return {
    status: info.status,
    ...(info.location !== undefined && { location: info.location }),
    ...(info.failure !== undefined && { failure: info.failure }),
    ...(info.rateLimited && { rateLimited: true }),
    ...headerFields(info.headers),
  };
}

/**
 * Distil one crawled page into its SitePageInfo record.
 *
 * Exported so a stored crawl or a test can build the same records the
 * crawler does.
 *
 * Parses only what is already in memory (`context.$`, headers) — no new
 * fetches. Errored pages carry an empty context, so parsing them yields the
 * defaults with `statusCode: 0`.
 */
export function buildSitePageInfo(
  page: Pick<CrawledPage, 'url' | 'context' | 'rateLimited' | 'redirectLoop' | 'offHost' | 'notHtml'>,
  disallowed: boolean
): SitePageInfo {
  // A loop has no page. It keeps the status its first hop answered (a 3xx),
  // never 0, which the sitemap rules read as a fetch that timed out. A
  // redirect off the host is kept the same way: the page is another site's
  if (page.redirectLoop || page.offHost) {
    const statusCode = page.context.redirectChain?.[0]?.statusCode ?? 0;
    return {
      statusCode,
      noindex: false,
      nofollow: false,
      disallowed,
      hreflangOut: {},
      ...(page.redirectLoop ? { redirectLoop: true } : { offHost: true }),
    };
  }

  // A file answered, and holds nothing a page has
  if (page.notHtml) {
    const { statusCode, headers, html } = page.context;
    const sizeBytes = fileSize(headers, html);
    return { statusCode, noindex: false, nofollow: false, disallowed, hreflangOut: {}, notHtml: true, ...(sizeBytes !== null && { sizeBytes }) };
  }

  const { $, headers, statusCode } = page.context;

  const info: SitePageInfo = {
    statusCode,
    noindex: false,
    nofollow: false,
    disallowed,
    hreflangOut: {},
    ...(page.rateLimited && { rateLimited: true }),
  };

  // One classifier for every reader of indexability: the score caps, these
  // records and the cross-page checks built on them.
  const page$ = {
    $,
    headers,
    url: page.url,
    ...(page.context.finalUrl !== undefined && { finalUrl: page.context.finalUrl }),
    ...(page.context.baseUrl !== undefined && { baseUrl: page.context.baseUrl }),
  };
  const canonical = readCanonical(page$);
  if (canonical !== undefined) info.canonical = canonical;
  info.noindex = isNoindex(page$);
  info.nofollow = isNofollow(page$);
  if (isPaginatedPage(page$)) info.isPaginated = true;

  $('link[rel="alternate"][hreflang]').each((_, el) => {
    const code = $(el).attr('hreflang')?.trim();
    const href = $(el).attr('href');
    if (!code || !href) return;
    try {
      info.hreflangOut[code] = new URL(href, baseUrlOf(page.context)).href;
    } catch {
      // An unresolvable hreflang target is a per-page finding, not recorded here.
    }
  });

  const h1 = $('h1').first().text().trim();
  if (h1) info.h1 = h1;

  const title = $(DOCUMENT_TITLE).first().text().replace(/\s+/g, ' ').trim();
  if (title) info.title = title;
  const mainContent = extractMainContent($);
  info.wordCount = countWords(mainContent);

  // What the cross-page duplicate checks compare, computed once per page
  // while the parsed document is still in memory.
  const description = $('meta[name="description" i]').first().attr('content')?.trim();
  if (description) info.description = description;
  const ogTitle = $('meta[property="og:title" i]').first().attr('content')?.trim();
  if (ogTitle) info.ogTitle = ogTitle;
  const ogDescription = $('meta[property="og:description" i]').first().attr('content')?.trim();
  if (ogDescription) info.ogDescription = ogDescription;
  const twitterTitle = $('meta[name="twitter:title" i], meta[property="twitter:title" i]').first().attr('content')?.trim();
  if (twitterTitle) info.twitterTitle = twitterTitle;
  const twitterDescription = $('meta[name="twitter:description" i], meta[property="twitter:description" i]').first().attr('content')?.trim();
  if (twitterDescription) info.twitterDescription = twitterDescription;
  const bodyText = visibleBodyText($);
  if (bodyText.length >= 50) info.contentHash = createHash('md5').update(bodyText).digest('hex');
  const main = mainContent.replace(/\s+/g, ' ').trim();
  if (main.length >= 100) info.shingles = shingleText(main);
  const mainHash = mainContentHash(main);
  if (mainHash) info.mainHash = mainHash;
  if (page.context.html) info.sizeBytes = Buffer.byteLength(page.context.html, 'utf8');
  const lang = $('html').attr('lang')?.trim();
  if (lang) info.lang = lang;

  const schemaNodes = summarizeSchemaNodes($);
  info.pageKind = pageKindFrom(
    schemaNodes.flatMap((node) => node.types),
    page.url
  );
  if (schemaNodes.length > 0) info.schemaNodes = schemaNodes;

  return info;
}

/**
 * Create a crawler instance with options
 */
export function createCrawler(options?: Partial<CrawlerOptions>): Crawler {
  return new Crawler(options);
}

/**
 * Where a start URL's redirects lead, without downloading any page: each hop
 * is asked with GET and its body dropped unread. Stops at the first answer
 * that is not a redirect, at a URL already seen, after 20 hops, or at `ends`
 * (a `Date.now()` time).
 *
 * @returns The last URL reached; the start URL when nothing answered
 */
export async function traceStartUrl(startUrl: string, timeout = 10_000, signal?: AbortSignal, ends = Infinity): Promise<string> {
  const seen = new Set<string>();
  let url = startUrl;
  for (let hop = 0; hop < 20 && !seen.has(url); hop++) {
    seen.add(url);
    throwIfAborted(signal);
    const left = Math.min(timeout, ends - Date.now());
    if (left <= 0) return url;
    let location: string | null;
    try {
      const timer = AbortSignal.timeout(left);
      const response = await netFetch(url, {
        redirect: 'manual',
        headers: { 'User-Agent': getUserAgent() },
        signal: signal ? AbortSignal.any([signal, timer]) : timer,
      });
      await response.body?.cancel().catch(() => {});
      location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    } catch (error) {
      rethrowIfAborted(error, signal);
      return url;
    }
    if (!location) return url;
    try {
      url = new URL(location, url).href;
    } catch {
      return url;
    }
  }
  return url;
}

/**
 * The Crawl-delay notice a crawl of `maxPages` pages would send, from its
 * robots.txt. `statusChecks` counts the status checks after the page crawl
 * (other linked forms, sitemap URLs), each spaced like a page request.
 */
export function crawlDelayNotice(
  robots: RobotsSnapshot,
  maxPages: number,
  perHostDelayMs = 0,
  statusChecks = 0
): CrawlDelayNotice | null {
  const seconds = robotsMatcherFor(robots, getUserAgent()).crawlDelaySeconds;
  if (seconds === undefined || seconds <= 0) return null;
  const requestedMs = Math.round(seconds * 1000);
  const delayMs = Math.min(requestedMs, MAX_CRAWL_DELAY_MS);
  return {
    host: new URL(robots.origin).host,
    delayMs,
    requestedMs,
    capped: requestedMs > delayMs,
    projectedMs: Math.max(delayMs, perHostDelayMs) * Math.max(0, maxPages - 1 + statusChecks),
  };
}

/** What a crawl will start from, read before it starts */
export interface CrawlPreflight {
  /**
   * Where the start URL lands and whether a crawl would follow it. Null when
   * the start origin's own Crawl-delay already ruled the crawl out, so no
   * page was requested to find out.
   */
  landing: CrawlLanding | null;
  /**
   * The robots.txt the estimate read: hand it to the run so it is read once.
   * Null when the estimate gave up on it sooner than the run would (a 429 it
   * did not wait out, a timeout within its time limit): the run reads it.
   */
  robots: RobotsSnapshot | null;
  /** The Crawl-delay notice, or null when no delay applies or none was read */
  notice: CrawlDelayNotice | null;
}

/**
 * How long {@link preflightCrawl} may take in all. Its caller waits for it
 * before the run starts; what it cannot learn in this time, the run learns.
 */
const PREFLIGHT_LIMIT_MS = 5_000;

/**
 * What a crawl's Crawl-delay will cost, before the crawl starts.
 *
 * Reads the start origin's robots.txt first. When its Crawl-delay already
 * puts `maxPages` past `budgetMs`, that is the answer, and no page has been
 * requested. Otherwise it follows the start URL to the origin the crawl will
 * settle on (see {@link adoptsLanding}) and, when that is another origin,
 * reads its robots.txt instead: that file governs the crawl. For callers
 * that must decide up front whether the crawl fits their time budget (an
 * agent cannot wait 28 hours for an answer). `statusChecks` is as for
 * {@link crawlDelayNotice}.
 *
 * It all fits in {@link PREFLIGHT_LIMIT_MS}, so the caller is not kept
 * waiting by a slow site: each robots.txt is asked once, a 429 is not waited
 * out, and the start URL is followed only while time is left.
 */
export async function preflightCrawl(
  startUrl: string,
  maxPages: number,
  options: { perHostDelayMs?: number; timeout?: number; signal?: AbortSignal; budgetMs?: number; statusChecks?: number } = {}
): Promise<CrawlPreflight> {
  const { perHostDelayMs = 0, timeout = 10_000, signal, budgetMs, statusChecks = 0 } = options;
  const ends = Date.now() + PREFLIGHT_LIMIT_MS;
  // One request within the time left: a 429 is not waited out here
  const read = async (origin: string): Promise<RobotsSnapshot | null> => {
    const left = Math.min(timeout, ends - Date.now());
    if (left <= 0) return null;
    const robots = await loadRobotsSnapshot(origin, { timeoutMs: left, retries: 0, ...(signal && { signal }) });
    return robots.status === 429 || robots.problem === 'timed out' ? null : robots;
  };
  const estimate = (robots: RobotsSnapshot | null) =>
    robots ? crawlDelayNotice(robots, maxPages, perHostDelayMs, statusChecks) : null;
  const startOrigin = new URL(startUrl).origin;
  let robots = await read(startOrigin);
  let notice = estimate(robots);
  if (budgetMs !== undefined && notice && notice.projectedMs > budgetMs) return { landing: null, robots, notice };

  const landing = crawlLanding(startUrl, await traceStartUrl(startUrl, timeout, signal, ends));
  if (landing.origin !== startOrigin) {
    robots = await read(landing.origin);
    notice = estimate(robots);
  }
  return { landing, robots, notice };
}
