/**
 * What an `Auditor` is told: its options, their defaults and its callbacks.
 */
import type { CategoryResult, RuleResult } from '../types.js';
import type { CrawlProgress, RenderOptions, PlaywrightFetchResult } from '../crawler/index.js';
import type { UrlFilterOptions } from '../crawler/url-filter.js';
import type { RobotsSnapshot } from '../crawler/robots.js';
import type { AuditRecorder } from './audit-recorder.js';
import type { PageAnswers } from '../pages/page-answers.js';
import type { NetMode } from '../net/policy.js';
import { replayOptionsFromEnv, type ReplayOptions } from '../net/replay.js';
import type { StatusCache } from '../net/url-service.js';
import type { CustomConfig } from '../config/schema.js';
import type { LinkCheckProgress } from './check-progress.js';
import type { CrawlDelayNotice, CrawlWaiting, StatusCheckProgress } from '../crawler/crawler.js';

/**
 * Callback for when a category audit starts
 */
export type OnCategoryStartCallback = (categoryId: string, categoryName: string) => void;

/**
 * Callback for when a category audit completes
 */
export type OnCategoryCompleteCallback = (
  categoryId: string,
  categoryName: string,
  result: CategoryResult
) => void;

/**
 * Callback for when a rule completes
 */
export type OnRuleCompleteCallback = (
  ruleId: string,
  ruleName: string,
  result: RuleResult
) => void;

/**
 * Callback for when a page audit completes (in crawl mode)
 */
export type OnPageCompleteCallback = (
  url: string,
  pageNumber: number,
  totalPages: number
) => void;

/**
 * Callback for crawl discovery progress, before any page is scored.
 *
 * A crawl spends most of its time here, and until now the CLI showed a bar
 * that only moved once the crawl had already finished.
 */
export type OnCrawlProgressCallback = (progress: CrawlProgress) => void;

/**
 * What a run is doing, for a caller that shows it: the parts that take time
 * before the first category is scored, then the scoring. A single page goes
 * through `fetch`, `render` (with a browser), `site-files`, `checks` and
 * `rules`; a crawl through `crawl`, `checks` and `rules`.
 */
export interface RunStep {
  step: 'fetch' | 'render' | 'site-files' | 'crawl' | 'checks' | 'rules';
  /** Pages it is about; for `crawl`, the most it will fetch */
  pages: number;
}

/**
 * Options for configuring the Auditor
 */
export interface AuditorOptions {
  /** Categories to audit (empty array = all categories) */
  categories?: string[];
  /** Request timeout in milliseconds */
  timeout?: number;
  /**
   * Longest one page's browser render may take, in ms
   * (`crawler.render_timeout_ms`). Default 60000, and never less than
   * `timeout` plus 10 s. A page over it is scored from its HTML and its
   * render checks are not measured.
   */
  renderTimeoutMs?: number;
  /** Whether to measure Core Web Vitals with Playwright */
  measureCwv?: boolean;
  /**
   * Also render the page at a mobile viewport and run mobile-first parity rules.
   * Requires measureCwv (a browser render). Roughly doubles render time, so it
   * is off by default.
   */
  mobileParity?: boolean;
  /**
   * Perform a synthetic interaction during the render so INP can be measured.
   * Requires measureCwv. The resulting INP is flagged as synthetic.
   */
  simulateInteraction?: boolean;
  /**
   * Whether a crawl obeys the site's robots.txt. Defaults to true; `staging`
   * turns it off.
   */
  respectRobots?: boolean;
  /**
   * Audit a staging site, which is kept out of search on purpose. The noindex
   * and robots.txt caps are waived and reported as `waivedCaps`, and a crawl
   * ignores robots.txt so a `Disallow: /` staging site can be crawled at all.
   * The content caps still apply. Defaults to false.
   */
  staging?: boolean;
  /**
   * Which URLs a crawl may visit and how they are normalised, from the
   * `[crawler]` include/exclude and query-parameter keys.
   */
  urlFilter?: Partial<UrlFilterOptions>;
  /**
   * Rule id patterns to run, from `rules.enable`. Empty (or `['*']`) means
   * every rule, matching the config default.
   */
  enableRules?: string[];
  /** Rule id patterns to skip, from `rules.disable`. Takes precedence. */
  disableRules?: string[];
  /** Minimum gap between requests, from `crawler.delay_ms` */
  delayMs?: number;
  /** Minimum gap between requests to one host, from `crawler.per_host_delay_ms` */
  perHostDelayMs?: number;
  /** Optional browser-based page fetcher (replaces Playwright when provided) */
  browserFetcher?: (
    url: string,
    timeout: number,
    options?: RenderOptions
  ) => Promise<PlaywrightFetchResult>;
  /** Callback when category audit starts */
  onCategoryStart?: OnCategoryStartCallback;
  /** Callback when category audit completes */
  onCategoryComplete?: OnCategoryCompleteCallback;
  /** Callback when a rule completes */
  onRuleComplete?: OnRuleCompleteCallback;
  /** Callback when a page completes (crawl mode) */
  onPageComplete?: OnPageCompleteCallback;
  /** Callback as the crawl discovers and fetches pages (crawl mode) */
  onCrawlProgress?: OnCrawlProgressCallback;
  /** Callback as each page's fetch begins (crawl mode) */
  onPageStart?: (url: string) => void;
  /**
   * Cancels the run. Every fetch, render and page loop checks it, so an
   * aborted audit stops within a request rather than running to completion in
   * the background. The call rejects with an `AuditAbortedError`.
   */
  signal?: AbortSignal;
  /**
   * Which destinations the run may reach. `auto` (the default) blocks
   * private, loopback and link-local destinations when the target itself is
   * public, so a page cannot point the audit at an internal service. `strict`
   * blocks them for every request, the target included. `allowHosts` lists
   * `host:port` pairs that stay reachable.
   */
  network?: { mode?: NetMode; allowHosts?: string[] };
  /**
   * Per-rule option values, keyed by rule id: the `rule_options` table of
   * `seomator.toml`. Each rule receives its declared defaults with these laid
   * over them. Validate with `validateConfig` first; undeclared keys are
   * ignored here.
   */
  ruleOptions?: Record<string, Record<string, unknown>>;
  /** Most requests in flight to one host at once (`crawler.per_host_concurrency`) */
  perHostConcurrency?: number;
  /** Honour robots.txt Crawl-delay, capped at 10 s. Default true. */
  respectCrawlDelay?: boolean;
  /**
   * In a crawl, check the first response of sitemap URLs on the crawl's
   * origin that the crawl did not reach, up to 500 (or `max_pages` when
   * smaller), spaced like page requests (`crawler.check_sitemap_urls`).
   * Default true. A single-page audit never checks them.
   */
  checkSitemapUrls?: boolean;
  /**
   * In a crawl, fetch sitemap URLs no link led to as pages, with the page
   * slots the linked pages left (`crawler.crawl_sitemap_urls`). The rest get
   * the status check above, and with that off none is requested at all.
   * Default true.
   */
  crawlSitemapUrls?: boolean;
  /** Crawl every host under the start host's registrable domain (`crawler.include_subdomains`). Default false. */
  includeSubdomains?: boolean;
  /** Hosts to crawl besides (`crawler.hosts`); see `crawler/scope.ts` */
  hosts?: string[];
  /** Hosts to leave out (`crawler.exclude_hosts`); wins over the other two */
  excludeHosts?: string[];
  /** Most pages one host may take in a crawl of several (`crawler.max_pages_per_host`); 0, the default: `max_pages` alone limits it */
  maxPagesPerHost?: number;
  /**
   * In a crawl that renders pages, also lay each one out at a phone's width
   * and take the readings the phone layout rules need (`crawler.phone_layout`).
   * Default false: it adds to every page's render.
   */
  phoneLayout?: boolean;
  /** Longest Retry-After honoured, in ms (`crawler.max_retry_after_ms`) */
  maxRetryAfterMs?: number;
  /**
   * Stop requesting a crawl's pages after this long and score what was
   * fetched; the run ends "completed with gaps" (`crawler.max_duration_s`).
   * It does not end the run: the link checks and the scoring come after.
   */
  maxDurationMs?: number;
  /** Told once, before the first page, when the site's Crawl-delay applies */
  onCrawlDelay?: (notice: CrawlDelayNotice) => void;
  /** Told when the crawl waits on a rate-limited host */
  onWaiting?: (waiting: CrawlWaiting) => void;
  /**
   * Told as a crawl's status checks after the pages (other linked forms,
   * sitemap URLs it did not reach) start, advance and end
   */
  onStatusChecks?: (progress: StatusCheckProgress) => void;
  /**
   * `[external_links]`. Without `cacheTtlDays` nothing persists between runs;
   * the CLI passes the configured 7 days.
   */
  externalLinks?: ExternalLinksOptions;
  /** Told as each part of the run starts */
  onStep?: (step: RunStep) => void;
  /** Told how many unique external URLs the run is about to check */
  onExternalLinks?: (count: number) => void;
  /**
   * Told once a second while the links and images are checked, and once when
   * they are done: how far each part is, and which hosts it waits for
   */
  onLinkChecks?: (progress: LinkCheckProgress) => void;
  /** `[[custom.search]]` and `[[custom.extract]]`: a separate pass, never scored */
  custom?: Partial<CustomConfig>;
  /**
   * A robots.txt reading the caller already made for this run (the MCP
   * preflight reads it to estimate the crawl's duration). Used when it is
   * for the origin the run settles on, so the file is requested once.
   */
  robotsSnapshot?: RobotsSnapshot;
  /**
   * Developer tooling: record the run's HTTP requests into a folder, or
   * answer them from it with no network (see `net/replay.ts`). Defaults to
   * `SEOMATOR_REPLAY` and `SEOMATOR_REPLAY_DIR` from the environment.
   */
  replay?: ReplayOptions;
  /**
   * Receives each page's results as a crawl scores it, so they can be stored
   * before the run ends. A single-page audit does not call it.
   */
  recorder?: AuditRecorder;
  /**
   * Keep the links and files of every page of a crawl in memory for
   * `Auditor.getPageLinks()` and `getPageFiles()`, to store with an audit that is saved in one go.
   * A recorder gets them page by page and needs none of it. Default false.
   */
  keepLinks?: boolean;
  /**
   * List passing checks page by page in `categoryResults[].results`, as
   * results did before schema 10, instead of only counting them. A crawl then
   * keeps about four times as much in memory. Default false. Stored audits
   * hold counts either way.
   */
  includePassed?: boolean;
  /** Where a crawl keeps the pages it gets, and finds those an earlier run got */
  answers?: PageAnswers;
  /** The time the run counts as started at; a continued run gives the first one's */
  startedAt?: number;
}

export interface ExternalLinksOptions {
  /** `false` makes `links-external-valid` not measured and requests nothing */
  enabled?: boolean;
  /** Per request, in ms (default 10000) */
  timeoutMs?: number;
  /** Requests in flight at once (default 5) */
  concurrency?: number;
  /** Days a settled answer persists in the link cache; 0 or absent: never */
  cacheTtlDays?: number;
  /** Ask again even when the link cache has an answer (`--refresh`) */
  refresh?: boolean;
  /** A cache to use instead of opening the one under SEOMATOR_HOME (tests) */
  cache?: StatusCache;
}

/**
 * Resolved options with defaults applied.
 * browserFetcher stays optional because it has no default.
 */
type OptionalAuditorKeys =
  | 'browserFetcher'
  | 'signal'
  | 'perHostConcurrency'
  | 'maxDurationMs'
  | 'renderTimeoutMs'
  | 'onCrawlDelay'
  | 'onWaiting'
  | 'onStatusChecks'
  | 'onExternalLinks'
  | 'onLinkChecks'
  | 'onStep'
  | 'custom'
  | 'robotsSnapshot'
  | 'recorder'
  | 'answers'
  | 'startedAt'
  | 'replay';
export type ResolvedAuditorOptions = Required<Omit<AuditorOptions, OptionalAuditorKeys>> &
  Pick<AuditorOptions, OptionalAuditorKeys>;

/** The options with every default filled in */
export function resolveAuditorOptions(options: AuditorOptions): ResolvedAuditorOptions {
  return {
    categories: options.categories ?? [],
    timeout: options.timeout ?? 30000,
    measureCwv: options.measureCwv ?? false,
    mobileParity: options.mobileParity ?? false,
    simulateInteraction: options.simulateInteraction ?? false,
    // Defaults to true so a programmatic crawl is polite unless asked not to
    // be. A staging site's robots.txt blocks everything on purpose, and it
    // is the user's own site, so staging crawls past it.
    respectRobots: options.staging ? false : (options.respectRobots ?? true),
    staging: options.staging ?? false,
    // 0 rather than the config's 100/200: a programmatic Auditor is not
    // silently slowed down. The CLI passes the configured values.
    urlFilter: options.urlFilter ?? {},
    enableRules: options.enableRules ?? [],
    disableRules: options.disableRules ?? [],
    delayMs: options.delayMs ?? 0,
    perHostDelayMs: options.perHostDelayMs ?? 0,
    browserFetcher: options.browserFetcher,
    signal: options.signal,
    onCategoryStart: options.onCategoryStart ?? (() => {}),
    onCategoryComplete: options.onCategoryComplete ?? (() => {}),
    onRuleComplete: options.onRuleComplete ?? (() => {}),
    onPageComplete: options.onPageComplete ?? (() => {}),
    onCrawlProgress: options.onCrawlProgress ?? (() => {}),
    onPageStart: options.onPageStart ?? (() => {}),
    network: { mode: options.network?.mode ?? 'auto', allowHosts: options.network?.allowHosts ?? [] },
    ruleOptions: options.ruleOptions ?? {},
    perHostConcurrency: options.perHostConcurrency,
    respectCrawlDelay: options.respectCrawlDelay ?? true,
    checkSitemapUrls: options.checkSitemapUrls ?? true,
    crawlSitemapUrls: options.crawlSitemapUrls ?? true,
    includeSubdomains: options.includeSubdomains ?? false,
    hosts: options.hosts ?? [],
    excludeHosts: options.excludeHosts ?? [],
    maxPagesPerHost: options.maxPagesPerHost ?? 0,
    phoneLayout: options.phoneLayout ?? false,
    includePassed: options.includePassed ?? false,
    keepLinks: options.keepLinks ?? false,
    maxRetryAfterMs: options.maxRetryAfterMs ?? 120_000,
    maxDurationMs: options.maxDurationMs,
    renderTimeoutMs: options.renderTimeoutMs,
    onCrawlDelay: options.onCrawlDelay,
    onWaiting: options.onWaiting,
    onStatusChecks: options.onStatusChecks,
    externalLinks: options.externalLinks ?? {},
    onExternalLinks: options.onExternalLinks,
    onLinkChecks: options.onLinkChecks,
    onStep: options.onStep,
    custom: options.custom,
    robotsSnapshot: options.robotsSnapshot,
    recorder: options.recorder,
    answers: options.answers,
    startedAt: options.startedAt,
    replay: options.replay ?? replayOptionsFromEnv(),
  };
}
