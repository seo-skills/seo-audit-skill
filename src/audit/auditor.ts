import type {
  AuditContext,
  AuditResult,
  PageMetrics,
  CategoryResult,
  RuleResult,
  CategoryDefinition,
  SiteContext,
  SitemapFetchResult,
  AuditRunOptions,
} from '../types.js';
import { categories, getCategoryById } from '../categories/index.js';
import { getRuleById, getRulesByCategory } from '../rules/registry.js';
import { isRuleEnabled } from '../rules/pattern-matcher.js';
import { loadAllRules } from '../rules/loader.js';
import {
  fetchPage,
  startPageProblem,
  createAuditContext,
  fetchPageWithPlaywright,
  closeBrowser,
  Crawler,
  type CrawledPage,
  type CrawlProgress,
  type PlaywrightFetchResult,
  type RenderOptions,
} from '../crawler/index.js';
import { buildPageSnapshot } from '../pages/page-snapshot.js';
import { SCORING_VERSION } from '../scoring/scoring.js';
import { ERROR_PAGE_RULES, isErrorPage } from '../pages/error-pages.js';
import { REDIRECT_RULES, onlyRedirects } from '../pages/redirect-pages.js';
import { applyScoreCaps, pageCaps, readPageFacts, siteCaps, type PageFacts } from '../scoring/score-caps.js';
import { AuditError, classifyError, refuseCredentialedUrl, rethrowIfAborted, throwIfAborted, waitUnlessAborted } from '../shared/errors.js';
import { finalUrlOf, redactUserinfo, redactUserinfoDeep, stripUserinfo, type UrlFilterOptions } from '../crawler/url-filter.js';
import { loadRobotsSnapshot, type RobotsSnapshot } from '../crawler/robots.js';
import { fetchSitemap } from '../crawler/sitemap.js';
import { planSitemapChecks, sitemapCheckCap, summarizeSitemapChecks } from '../crawler/sitemap-checks.js';
import { buildCategoryResult, buildAuditResult, withTallies } from '../scoring/scoring.js';
import { ResultLedger } from './result-ledger.js';
import { SITE_RULES, pageOnlyViews } from './site-rules.js';
import { isListed } from '../scoring/rule-tally.js';
import { pageRecord, type PageRecord } from '../site/page-record.js';
import { linksOfPage, resolveLinkTargets, type AuditLinks, type PageLink } from '../site/page-links.js';
import type { AuditRecorder, PageHtml } from './audit-recorder.js';
import { collectMetrics, pageMetricsOf } from '../pages/page-metrics.js';
import { explainCertificateError } from '../net/certificate-error.js';
import type { PageAnswers } from '../pages/page-answers.js';
import { countRequests, pinEntryRedirects, type RequestTally } from '../net/fetch.js';
import { policyForTarget, runWithNetPolicy, type NetMode, type NetPolicy } from '../net/policy.js';
import { ReplaySession, currentReplay, replayOptionsFromEnv, replayScope, type ReplayManifest, type ReplayOptions } from '../net/replay.js';
import { UrlService, type StatusCache } from '../net/url-service.js';
import { computeLinkScores, linkScoreSummary } from '../site/link-score.js';
import { summarizeResources } from '../site/resources.js';
import { CustomRunner, type CustomResults } from '../custom/custom-checks.js';
import type { CustomConfig } from '../config/schema.js';
import { LinkCache } from '../storage/link-cache.js';
import {
  EXTERNAL_LINKS_DISABLED,
  SINGLE_PAGE_BUDGET_MS,
  checkExternalLinks,
  externalLinksExtras,
  type ExternalLinksExtras,
} from '../site/external-links.js';
import { MAX_RATE_LIMIT_RETRIES, applyRender, buildSitePageInfo, parseRetryAfter, rateLimitedMessage, type CrawlDelayNotice, type CrawlWaiting, type StatusCheckProgress, type PageRenderResult, type CrawledHost } from '../crawler/crawler.js';
import { CrawlScope } from '../crawler/scope.js';
import { notMeasured, resolveRuleOptions, defaultRuleOptions, RENDER_NOT_REQUESTED } from '../rules/define-rule.js';
import { openPage, releasePage } from '../crawler/park.js';
import { renderCoverage, renderProblem } from '../render/time-limit.js';
import { EarlyImageChecks, SINGLE_PAGE_IMAGE_BUDGET_MS, checkImages, type ImageBudget } from '../site/image-checks.js';
import { internalLinkTargets } from '../rules/links/link-targets.js';
import { observedFinalStatus } from '../site/first-hops.js';
import type { AuditCoverage, AuditRule, RuleOptionValues } from '../types.js';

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
 * Mark every sitemap URL as sitemap-discovered on the shared site graph.
 *
 * Lives here rather than in the crawler because the Auditor owns the sitemap
 * fetch; the crawler never sees sitemap data. Marks the source only — sitemap
 * URLs are deliberately NOT queued for crawling, which would blow up crawl
 * scope. Keys go through `site.normalize` so they line up with the crawler's
 * own map keys.
 */
export function markSitemapDiscoverySources(
  site: SiteContext,
  sitemap: SitemapFetchResult
): void {
  if (!sitemap.urls.length) return;

  const map = site.discoverySourceByUrl ?? new Map();
  site.discoverySourceByUrl = map;

  for (const url of sitemap.urls) {
    const key = site.normalize(url);
    let sources = map.get(key);
    if (!sources) {
      sources = new Set();
      map.set(key, sources);
    }
    sources.add('sitemap');
  }
}

/** The rules that read `context.tls`: with none of them on, no certificate is read */
const CERTIFICATE_RULES = ['security-ssl-expiry', 'security-ssl-protocol'];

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
   * Stop a crawl's requests after this long and score what was fetched; the
   * run ends "completed with gaps" (`crawler.max_duration_s`).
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
  /** Told how many unique external URLs the run is about to check */
  onExternalLinks?: (count: number) => void;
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
   * Keep the links of every page of a crawl in memory for
   * `Auditor.getPageLinks()`, to store with an audit that is saved in one go.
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
  | 'custom'
  | 'robotsSnapshot'
  | 'recorder'
  | 'answers'
  | 'startedAt'
  | 'replay';
type ResolvedAuditorOptions = Required<Omit<AuditorOptions, OptionalAuditorKeys>> &
  Pick<AuditorOptions, OptionalAuditorKeys>;

/**
 * Pages scored at the same time once a crawl is over, when rules wait on the
 * network. During the crawl pages are scored one at a time: those rules only
 * compute, so a second page would gain nothing and hold another document.
 */
const PAGE_SCORING_CONCURRENCY = 4;

/** Fetched pages waiting to be scored whose documents stay parsed; the rest are parsed again */
const OPEN_PAGES_WAITING = 3;

/**
 * Which of a page's rules to run: all of them, only those that read the page
 * alone (while the crawl runs), or those left for when it is over.
 */
type RulePhase = { kind: 'all' } | { kind: 'page'; left: Set<string> } | { kind: 'site'; left: ReadonlySet<string> };

/** All there is to judge on a URL that never stops redirecting */
const LOOP_RULE: ReadonlySet<string> = new Set(['redirect-loop']);

/** How many hosts of the domain left out of a crawl its coverage lists */
const OUT_OF_SCOPE_SAMPLE = 20;

/** What a crawl of several hosts knows about one: its own files, and the shared link graph seen from it */
interface HostSite {
  robots: RobotsSnapshot;
  sitemap: SitemapFetchResult;
  site: SiteContext;
}

/** Let the event loop answer what is waiting before more computing */
const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** How long one part of a crawl took, and how many HTTP requests it started */
export interface PhaseReading {
  ms: number;
  /**
   * Requests the engine started; a request that followed redirects counts
   * once, and a browser render's own requests are not counted
   */
  requests: number;
}

/**
 * The parts of a crawl, in the order they start. `ownLinkChecks`,
 * `externalChecks` and `imageChecks` run side by side, in the site's request
 * pool and the external one, so their times overlap.
 */
export interface CrawlPhases {
  /**
   * Fetching pages, robots.txt and sitemaps, and the status checks of link
   * forms and sitemap URLs; for a local site, the start URL's redirect trace
   * made before them
   */
  crawl: PhaseReading;
  /** The status of each internal link target the crawl did not already know */
  ownLinkChecks: PhaseReading;
  /** The status of external link targets (`links-external-valid`) */
  externalChecks: PhaseReading;
  /**
   * The status and stated size of each unique image (`images-broken`,
   * `images-size`, `images-responsive`). Images on other hosts are asked
   * while the crawl fetches pages: their requests count here, the time is
   * what was left once the crawl was over
   */
  imageChecks: PhaseReading;
  /**
   * What is left once the crawl is over: the rules that read the whole site
   * or make requests, with those requests
   */
  scoring: PhaseReading;
  /**
   * The rules that read one page alone, and the custom checks. They run
   * between the crawl's requests, so this time is part of `crawl`, not
   * added to it; pages still waiting when the crawl ends finish in `scoring`.
   */
  pageRules: PhaseReading;
}

/** A page's HTML as served, and as rendered when a browser visited it */
function htmlOf(context: AuditContext): PageHtml {
  // `in`, not a read: a parked page would unpack its document
  const rendered = 'renderedHtml' in context ? context.renderedHtml : undefined;
  return { source: context.html, ...(rendered !== undefined && { rendered }) };
}

/**
 * Main Auditor class for running SEO audits
 */
export class Auditor {
  private options: ResolvedAuditorOptions;
  private rulesLoaded = false;
  private categoriesToAudit: CategoryDefinition[] = [];
  /** The current run's URL requests; see `withUrlService` */
  private urls: UrlService | undefined;
  /** The current run's external link report, for `extras.externalLinks` */
  private externalLinksReport: ExternalLinksExtras | undefined;
  /** When the current run started: every page's `context.now` */
  private runStartedAt = Date.now();
  private siteFiles: { robots: RobotsSnapshot; sitemap: SitemapFetchResult } | undefined;
  /** The current run's custom checks */
  private custom = new CustomRunner({});
  /** What the images past each page's first 20 may take; see `prepareImages` */
  private crawlLimits: { deadline?: number; hostDelayMs?: number | ((host: string) => number) } = {};
  /** A crawl's image checks beside its page fetches, and the requests they made */
  private earlyImages?: EarlyImageChecks;
  private earlyImageRequests: RequestTally = { requests: 0 };
  /** The current run's parts so far, for `extras.crawl.phases` */
  private phases: Partial<CrawlPhases> = {};
  /** Rules left to run at the end, for each page scored during the crawl */
  private scoredEarly = new WeakMap<AuditContext, ReadonlySet<string>>();
  /** URLs that redirect, met while the crawl ran: their HTML is recorded, their rules wait for its end */
  private awaitsVerdict = new WeakSet<AuditContext>();
  /** What the current run recorded about each page, by position */
  private pageRecords: PageRecord[] = [];
  /** Every distinct URL the current run's pages link to, and whether it is the site's own */
  private linkedUrls = new Map<string, boolean>();
  /** The last run's links, when it kept them; see `getPageLinks` */
  private pageLinks: AuditLinks | undefined;
  private keptLinks = new Map<number, PageLink[]>();
  /** The last single-page audit's HTML; see `getPageHtml` */
  private pageHtml: PageHtml | undefined;
  /** The last replayed run's manifest; see `getReplayManifest` */
  private replayManifest: ReplayManifest | undefined;

  constructor(options: AuditorOptions = {}) {
    this.options = {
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
      custom: options.custom,
      robotsSnapshot: options.robotsSnapshot,
      recorder: options.recorder,
      answers: options.answers,
      startedAt: options.startedAt,
      replay: options.replay ?? replayOptionsFromEnv(),
    };

    // Determine which categories to audit
    this.categoriesToAudit = this.filterCategories();
  }

  /**
   * Filter categories based on options
   */
  private filterCategories(): CategoryDefinition[] {
    if (this.options.categories.length === 0) {
      // Audit all categories
      return categories;
    }

    // Filter to only specified categories
    return categories.filter((cat) =>
      this.options.categories.includes(cat.id)
    );
  }

  /**
   * Ensure rules are loaded before running audit
   */
  private async ensureRulesLoaded(): Promise<void> {
    if (!this.rulesLoaded) {
      await loadAllRules();
      this.rulesLoaded = true;
    }
  }

  /**
   * The run's one reading of robots.txt for `siteUrl`'s origin: the one the
   * caller handed in when it is for this origin, else read now. A 429 is
   * waited out like a start page's; see `loadRobotsSnapshot`.
   */
  private async readRobots(siteUrl: string, timeoutMs: number): Promise<RobotsSnapshot> {
    throwIfAborted(this.options.signal);
    const origin = new URL(siteUrl).origin;
    const given = this.options.robotsSnapshot;
    if (given?.origin === origin) return given;
    const { onWaiting } = this.options;
    return loadRobotsSnapshot(origin, {
      timeoutMs,
      maxRetryAfterMs: this.options.maxRetryAfterMs,
      ...(this.options.signal && { signal: this.options.signal }),
      ...(onWaiting && {
        onWait: (waitMs: number, status: number) => onWaiting({ host: new URL(origin).host, waitMs, reason: 'rate-limited', status }),
      }),
    });
  }

  /** Put the run's robots.txt reading on a page, as every reader expects it */
  private applyRobots(context: AuditContext, robots: RobotsSnapshot): void {
    context.robotsTxt = robots;
    context.robotsTxtStatus = robots.outcome;
    context.robotsTxtContent = robots.outcome === 'ok' ? robots.content : undefined;
    if (this.options.staging) context.staging = true;
  }

  /**
   * Discover and fetch the site's sitemap(s).
   *
   * Delegates to the sitemap module, which follows sitemap indexes,
   * decompresses gzipped sitemaps and reads every `Sitemap:` line in
   * robots.txt rather than only the first.
   */
  private async fetchSitemap(
    url: string,
    robotsTxtContent?: string,
    turn?: (url: string) => Promise<boolean>
  ): Promise<SitemapFetchResult> {
    return fetchSitemap(url, robotsTxtContent, this.options.signal, turn);
  }

  /**
   * Enrich audit context with robots.txt, sitemap data, both read from the
   * origin that served the page
   */
  private async enrichContext(context: AuditContext): Promise<void> {
    const origin = new URL(finalUrlOf(context)).origin;
    // robots.txt first: its Sitemap lines are where sitemaps are found. Given
    // the run's timeout, as a crawl gives it: every robots rule reads this
    // one answer, so a slow file must not read as a missing one
    const robots = await this.readRobots(origin, this.options.timeout);
    this.applyRobots(context, robots);
    const sitemapData = await this.fetchSitemap(origin, context.robotsTxtContent);
    this.siteFiles = { robots, sitemap: sitemapData };
    this.applySitemapData(context, sitemapData);
  }

  /**
   * Run an audit; when its start page is refused because a certificate has
   * expired or is not valid yet, say which certificate and the date. Only the
   * certificate is read, by one handshake: a page is never fetched over a
   * connection that did not verify.
   */
  private async datingBadCertificate<T>(url: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw await explainCertificateError(error, url, (failedUrl) => this.urls!.certificate(failedUrl));
    }
  }

  /**
   * Put the certificate and TLS version of the host that served the page on
   * its context. One handshake per host and run (`UrlService.certificate`):
   * the first page of a host waits for it, the others read the answer.
   */
  private async applyCertificate(context: AuditContext): Promise<void> {
    const url = finalUrlOf(context);
    if (!url.startsWith('https:') || !CERTIFICATE_RULES.some((ruleId) => this.willRun(ruleId))) return;
    context.tls = await this.urls!.certificate(url);
  }

  /**
   * Copy shared sitemap data onto a page context
   */
  private applySitemapData(context: AuditContext, sitemap: SitemapFetchResult): void {
    context.sitemapContent = sitemap.content;
    context.sitemapContentUrl = sitemap.sources[0];
    context.sitemapUrls = sitemap.urls;
    context.sitemapUrlSources = sitemap.urlSources;
    context.sitemapEntries = sitemap.entries;
    context.sitemapIsIndex = sitemap.isIndex;
    context.sitemapDocuments = sitemap.documents;
    context.sitemapSkippedCount = sitemap.skippedSitemaps;
    context.sitemapComplete = sitemap.complete;
    context.sitemapGaps = sitemap.gaps;
  }

  /**
   * Run a single-page audit
   * @param url - URL to audit
   * @returns AuditResult for the page
   */
  async audit(url: string): Promise<AuditResult> {
    refuseCredentialedUrl(url);
    return this.underNetPolicy(url, () => this.withUrlService(url, () => this.datingBadCertificate(url, () => this.auditSinglePage(url))));
  }

  /**
   * Give `fn` one URL service for the whole run, with the link cache open
   * when `externalLinks.cacheTtlDays` asks for one, and close it after.
   */
  private async withUrlService<T>(siteUrl: string, fn: () => Promise<T>, ownConcurrency?: number): Promise<T> {
    const previous = this.urls;
    const ext = this.options.externalLinks;
    // A cache the caller passed is theirs to close; one opened here is ours
    let opened: LinkCache | undefined;
    // A replayed run never reads answers from an earlier run
    if (!ext.cache && ext.enabled !== false && (ext.cacheTtlDays ?? 0) > 0 && !currentReplay()) {
      try {
        opened = new LinkCache({ ttlDays: ext.cacheTtlDays });
      } catch (error) {
        // A link cache that cannot open costs speed, not correctness
        console.error(`Link cache unavailable, checking every link fresh: ${error instanceof Error ? error.message : error}`);
      }
    }
    const service = this.createUrlService(siteUrl, ext.cache ?? opened ?? null, ownConcurrency);
    this.urls = service;
    this.externalLinksReport = undefined;
    this.phases = {};
    this.crawlLimits = {};
    this.earlyImages = undefined;
    this.earlyImageRequests = { requests: 0 };
    this.pageRecords = [];
    this.linkedUrls = new Map();
    this.keptLinks = new Map();
    this.pageLinks = undefined;
    this.siteFiles = undefined;
    this.runStartedAt = currentReplay()?.startedAt ?? this.options.startedAt ?? Date.now();
    this.custom = new CustomRunner(this.options.custom ?? {});
    try {
      return await fn();
    } finally {
      service.close();
      opened?.close();
      this.urls = previous;
    }
  }

  private createUrlService(siteUrl: string, cache: StatusCache | null, ownConcurrency?: number): UrlService {
    const ext = this.options.externalLinks;
    return new UrlService({
      siteUrl,
      ...(ext.timeoutMs !== undefined && { timeoutMs: ext.timeoutMs }),
      ...(ext.concurrency !== undefined && { concurrency: ext.concurrency }),
      ...(this.options.perHostConcurrency !== undefined && { perHostConcurrency: this.options.perHostConcurrency }),
      ...(ownConcurrency !== undefined && { ownConcurrency }),
      cache,
      refresh: ext.refresh ?? false,
      maxRetryAfterMs: this.options.maxRetryAfterMs,
      ...(this.options.signal && { signal: this.options.signal }),
    });
  }

  /**
   * Check every external link on `contexts` once, and hand each context the
   * answers before its rules run.
   *
   * With `[external_links] enabled = false` every context is told so, whatever
   * rules run: the rules that fetch an external share image or paired page
   * read that too. Otherwise skipped unless `links-external-valid` or
   * `links-external-redirect` will run. A crawl uses `links-external-valid`'s
   * `max_urls` and `max_seconds`; a single page gets 30 seconds.
   */
  private async prepareExternalLinks(contexts: AuditContext[], crawl: boolean): Promise<void> {
    if (contexts.length === 0) return;
    if (this.options.externalLinks.enabled === false) {
      for (const context of contexts) context.externalLinks = EXTERNAL_LINKS_DISABLED;
      return;
    }

    const rule = getRuleById('links-external-valid');
    const listsBroken = this.willRun('links-external-valid');
    if (!rule || (!listsBroken && !this.willRun('links-external-redirect'))) return;
    const options = this.optionsFor(rule);
    const maxUrls = Number(options['max_urls']);
    const budgetMs = crawl ? Number(options['max_seconds']) * 1000 : SINGLE_PAGE_BUDGET_MS;
    const check = await checkExternalLinks(this.urls!, contexts, { maxUrls, budgetMs }, this.options.onExternalLinks);
    for (const context of contexts) context.externalLinks = check;
    // The run's list of broken targets is `links-external-valid`'s finding
    if (listsBroken) this.externalLinksReport = externalLinksExtras(check);
  }

  /**
   * Ask every image on `contexts` once, and hand each context the answers
   * before its rules run. Skipped when none of the rules that read them will
   * run. The budget is `images-broken`'s options; a single page gives the
   * images past its first 20 half a minute, and a crawl with a time limit
   * what is left of it.
   */
  private async prepareImages(contexts: AuditContext[], crawl: boolean): Promise<void> {
    const options = this.imageOptions();
    if (!options || contexts.length === 0) return;
    const { deadline, hostDelayMs = this.options.perHostDelayMs } = crawl ? this.crawlLimits : {};
    const known = await this.earlyImages?.finish();
    const check = await checkImages(
      this.urls!,
      contexts,
      {
        maxPerPage: options.maxPerPage,
        maxUrls: options.maxUrls,
        srcOnly: options.srcOnly,
        budgetMs: crawl ? options.maxSeconds * 1000 : SINGLE_PAGE_IMAGE_BUDGET_MS,
        ...(deadline !== undefined && { deadline }),
        hostDelayMs,
        ...(this.options.signal && { signal: this.options.signal }),
      },
      known
    );
    for (const context of contexts) context.imageCheck = check;
  }

  /** `images-broken`'s options, which bound the image check, and the files its readers need; null when no rule that reads it will run */
  private imageOptions(): (Pick<ImageBudget, 'maxPerPage' | 'maxUrls' | 'srcOnly'> & { maxSeconds: number }) | null {
    const rule = getRuleById('images-broken');
    if (!rule || !['images-broken', 'images-size', 'images-responsive'].some((id) => this.willRun(id))) return null;
    const options = this.optionsFor(rule);
    return {
      maxPerPage: Number(options['max_per_page']),
      maxUrls: Number(options['max_urls']),
      maxSeconds: Number(options['max_seconds']),
      srcOnly: !this.willRun('images-size') && !this.willRun('images-broken'),
    };
  }

  /**
   * Start asking the images on other hosts while a crawl fetches its pages.
   * Their requests count as the image checks', not the crawl's.
   */
  private checkImagesDuringCrawl(): (page: CrawledPage) => void {
    const options = this.imageOptions();
    if (!options || !this.urls) return () => {};
    const checks = new EarlyImageChecks(this.urls, {
      maxPerPage: options.maxPerPage,
      maxUrls: options.maxUrls,
      srcOnly: options.srcOnly,
      hostDelayMs: this.options.perHostDelayMs,
      ...(this.options.signal && { signal: this.options.signal }),
    });
    this.earlyImages = checks;
    return (page) => countRequests(this.earlyImageRequests, () => checks.add(page.context.images));
  }

  /** Whether the rule's category is audited and `rules.enable` / `rules.disable` keep it */
  private willRun(ruleId: string): boolean {
    const rule = getRuleById(ruleId);
    return (
      rule !== undefined &&
      this.categoriesToAudit.some((category) => category.id === rule.category) &&
      isRuleEnabled(rule.id, this.options.enableRules, this.options.disableRules)
    );
  }

  /**
   * Ask the status of every internal link target on `contexts` once, before
   * scoring and in the site's own request pool: the answers
   * `links-broken-internal` reads. A target the crawl already fetched or
   * checked is read from what it answered then, as the rule does, so it is
   * not asked. Skipped when the rule will not run.
   */
  private async checkOwnLinks(contexts: AuditContext[]): Promise<void> {
    if (!this.willRun('links-broken-internal')) return;
    const targets = new Set<string>();
    for (const context of contexts) {
      for (const href of internalLinkTargets(context.links, finalUrlOf(context))) {
        if (observedFinalStatus(context.site, href) === undefined) targets.add(href);
      }
    }
    const urls = this.urls!;
    await Promise.all(
      [...targets].map((href) =>
        urls.status(href).catch((error) => {
          // An unanswered check is the rule's to read; a cancelled run stops
          rethrowIfAborted(error, this.options.signal);
        })
      )
    );
  }

  /**
   * Run one part of a crawl, recording how long it took and how many
   * requests it started (see {@link CrawlPhases}), counting from `before`:
   * what the part did before the run's service existed
   */
  private async phase<T>(name: keyof CrawlPhases, fn: () => Promise<T>, before?: PhaseReading): Promise<T> {
    const tally: RequestTally = { requests: before?.requests ?? 0 };
    const started = Date.now() - (before?.ms ?? 0);
    try {
      return await countRequests(tally, fn);
    } finally {
      this.phases[name] = { ms: Date.now() - started, requests: tally.requests };
    }
  }

  /**
   * Run `fn` with every request it makes under this run's network policy.
   * See `net/policy.ts`.
   */
  private async underNetPolicy<T>(url: string, fn: () => Promise<T>, trace?: PhaseReading): Promise<T> {
    const { mode, allowHosts } = this.options.network;
    throwIfAborted(this.options.signal);
    const started = Date.now();
    const replay = this.options.replay;
    // Playback makes no request and no DNS lookup, so no policy to work out
    if (replay?.mode === 'playback') return this.withReplay(replay, { blockPrivate: false, allowHosts: new Set() }, fn);
    const base = await policyForTarget(url, mode ?? 'auto', allowHosts ?? []);
    // The start URL's redirects are followed here for a local target, before
    // the run begins: `trace` receives the requests and the time
    const tally: RequestTally = { requests: 0 };
    const policy =
      (mode ?? 'auto') === 'auto'
        ? await countRequests(tally, () => pinEntryRedirects(url, base, { timeoutMs: this.options.timeout, signal: this.options.signal }))
        : base;
    if (trace) Object.assign(trace, { ms: Date.now() - started, requests: tally.requests });
    if (replay) return this.withReplay(replay, policy, fn);
    return runWithNetPolicy(policy, fn);
  }

  /** Run `fn` against the recordings in `replay.dir`, then keep the run's manifest */
  private async withReplay<T>(replay: ReplayOptions, policy: NetPolicy, fn: () => Promise<T>): Promise<T> {
    this.replayManifest = undefined;
    const session = await ReplaySession.open(replay, policy);
    try {
      return await runWithNetPolicy({ ...policy, replay: session }, fn);
    } finally {
      this.replayManifest = await session.finish();
    }
  }

  /**
   * The last replayed run's manifest: every request it had no recording
   * for. Undefined after a live run.
   */
  getReplayManifest(): ReplayManifest | undefined {
    return this.replayManifest;
  }

  private async auditSinglePage(url: string): Promise<AuditResult> {
    throwIfAborted(this.options.signal);
    await this.ensureRulesLoaded();

    // Fetch the page, recording the redirect hops so redirect-loop and
    // redirect-broken have a chain to read. A rate limit is retried the way a
    // crawl retries it: it says nothing about the page.
    let fetchResult = await fetchPage(url, this.options.timeout, {
      trackRedirects: true,
      ...(this.options.signal && { signal: this.options.signal }),
    });
    for (let attempt = 1; fetchResult.statusCode === 429 || fetchResult.statusCode === 503; attempt++) {
      const requested = parseRetryAfter(fetchResult.headers['retry-after']);
      if (attempt > MAX_RATE_LIMIT_RETRIES) {
        throw new AuditError(
          'rate-limited',
          rateLimitedMessage(new URL(url).host, fetchResult.statusCode, requested !== null ? Math.round(requested / 1000) : null)
        );
      }
      const waitMs = Math.min(requested ?? 5000 * 2 ** (attempt - 1), this.options.maxRetryAfterMs);
      await waitUnlessAborted(waitMs, this.options.signal);
      throwIfAborted(this.options.signal);
      fetchResult = await fetchPage(url, this.options.timeout, {
        trackRedirects: true,
        ...(this.options.signal && { signal: this.options.signal }),
      });
    }

    // Refuse to score something that is not an auditable page
    const problem = startPageProblem(url, fetchResult);
    if (problem) throw problem;

    // Get Core Web Vitals and rendered DOM if enabled
    let render: PlaywrightFetchResult | undefined;
    let mobileHtml: string | undefined;
    let mobile$: import('cheerio').CheerioAPI | undefined;
    let mobileProbes: Record<string, unknown> | undefined;
    const problems: Pick<AuditContext, 'renderProblem' | 'mobileRenderProblem'> = {};
    if (this.options.measureCwv) {
      const fetcher = this.options.browserFetcher ?? fetchPageWithPlaywright;
      try {
        render = await fetcher(url, this.options.timeout, {
          simulateInteraction: this.options.simulateInteraction,
          ...this.renderLimit(),
          ...(this.options.signal && { signal: this.options.signal }),
        });

        // Mobile-first parity: a second render at a mobile viewport, while the
        // shared browser is still open. Uses the real Playwright renderer
        // directly because a custom browserFetcher has no mobile mode.
        if (this.options.mobileParity) {
          try {
            const mobileResult = await fetchPageWithPlaywright(url, this.options.timeout, {
              mobile: true,
              ...this.renderLimit(),
              ...(this.options.signal && { signal: this.options.signal }),
            });
            if (mobileResult.html) {
              mobileHtml = mobileResult.html;
              const cheerio = await import('cheerio');
              mobile$ = cheerio.load(mobileHtml);
            }
            // The phone-layout probes run in this render only; the
            // mobile-friendly rules read them instead of guessing from source
            if (mobileResult.probes) mobileProbes = mobileResult.probes;
          } catch (error) {
            rethrowIfAborted(error, this.options.signal);
            // Mobile render failed; parity rules report unmeasured
            problems.mobileRenderProblem = renderProblem(error, this.options.timeout);
          }
        }
      } catch (error) {
        rethrowIfAborted(error, this.options.signal);
        // The render failed: the page is scored from its HTML
        problems.renderProblem = renderProblem(error, this.options.timeout);
      } finally {
        // Clean up Playwright browser (only when not using an injected fetcher)
        if (!this.options.browserFetcher) {
          await closeBrowser();
        }
      }
    }

    // Create audit context
    const context = createAuditContext(url, fetchResult, render?.cwv ?? {});
    if (this.options.signal) {
      context.signal = this.options.signal;
    }
    context.urls = this.urls;
    context.now = this.runStartedAt;

    // Enrich with robots.txt, sitemap, and rendered DOM
    await Promise.all([this.enrichContext(context), this.applyCertificate(context)]);
    if (render) applyRender(context, render);
    Object.assign(context, problems);
    if (mobileHtml) {
      context.mobileHtml = mobileHtml;
      context.mobile$ = mobile$;
    }
    if (mobileProbes) context.mobileProbes = mobileProbes;

    // Run all categories
    await Promise.all([this.prepareExternalLinks([context], false), this.prepareImages([context], false)]);
    const everyResult = await this.runAllCategories(context);
    const metrics = collectMetrics(everyResult.flatMap((category) => category.results));
    const categoryResults = everyResult.map((category) => withTallies(category, this.options.includePassed));
    this.custom.runPage(context);
    const facts = readPageFacts(context);
    const crawled: CrawledPage = { url, context };
    this.pageHtml = htmlOf(context);
    this.pageRecords = [
      {
        ...pageRecord(crawled, 0, {
          info: buildSitePageInfo(crawled, facts.robotsDisallowed),
          depth: 0,
          render: this.options.measureCwv,
          ...(context.sitemapUrls && { inSitemap: context.sitemapUrls.some((listed) => listed === url || listed === context.finalUrl) }),
        }),
        domNodes: metrics['dom_nodes'] ?? null,
        metrics,
      },
    ];
    this.keptLinks.set(0, this.takeLinks(crawled, this.pageRecords[0]!));
    await this.settleLinks(undefined, context.externalLinks);

    // Build the final result, then hold the score down for any condition the
    // category average cannot express (see score-caps.ts)
    const timestamp = new Date().toISOString();
    const result = buildAuditResult(
      stripUserinfo(url),
      categoryResults,
      this.categoriesToAudit,
      timestamp,
      1,
      buildPageSnapshot(context),
      this.runProfile(false, 1, 1),
      {
        pages: [stripUserinfo(url)],
        detail: 'per-page',
        ...(context.finalUrl !== undefined && { finalUrls: { [stripUserinfo(url)]: stripUserinfo(context.finalUrl) } }),
        ...robotsCoverage(context.robotsTxt),
        ...renderCoverage([context]),
      }
    );
    result.pageMetrics = this.getPageMetrics();
    if (this.externalLinksReport) result.extras = { ...result.extras, externalLinks: this.externalLinksReport };
    if (!this.custom.empty) result.extras = { ...result.extras, custom: this.custom.results() };
    const resources = summarizeResources(
      [{ url: stripUserinfo(url), ledger: context.resourceLedger, assets: context.assets }],
      { now: this.runStartedAt }
    );
    if (resources) result.extras = { ...result.extras, resources };
    return applyScoreCaps(result, pageCaps(facts, { staging: this.options.staging }));
  }

  /**
   * Run audit with crawling (multiple pages)
   * @param url - Starting URL to crawl from
   * @param maxPages - Maximum number of pages to crawl
   * @param concurrency - Number of concurrent requests
   * @returns AuditResult with aggregated scores
   */
  async auditWithCrawl(
    url: string,
    maxPages = 10,
    concurrency = 3
  ): Promise<AuditResult> {
    refuseCredentialedUrl(url);
    // The site's own requests get a pool sized like the crawl's per-host limit
    this.pageHtml = undefined;
    const ownConcurrency = Math.max(1, Math.min(concurrency, this.options.perHostConcurrency ?? concurrency));
    // The start URL's redirect trace counts in the crawl's first part
    const trace: PhaseReading = { ms: 0, requests: 0 };
    return this.underNetPolicy(
      url,
      () => this.withUrlService(url, () => this.datingBadCertificate(url, () => this.auditCrawl(url, maxPages, concurrency, trace)), ownConcurrency),
      trace
    );
  }

  private async auditCrawl(url: string, maxPages: number, concurrency: number, trace?: PhaseReading): Promise<AuditResult> {
    throwIfAborted(this.options.signal);
    await this.ensureRulesLoaded();

    // Create crawler with browser rendering if enabled. It reads robots.txt
    // once its start page has answered, from the origin it settles on; the
    // pages, the sitemap and the score caps read that same reading.
    const fetcher = this.options.browserFetcher ?? fetchPageWithPlaywright;
    const answers = this.options.answers;
    const sitemapCap = sitemapCheckCap(maxPages);
    const deadline = this.options.maxDurationMs !== undefined ? Date.now() + this.options.maxDurationMs : undefined;
    const ledger = this.newLedger();
    const startFacts = new WeakMap<CrawledPage, PageFacts>();
    const early = this.scoreDuringCrawl((page, index) => this.scorePageAlone(crawler, ledger, page, index, startFacts));
    const askImages = this.checkImagesDuringCrawl();
    // A run that fails leaves no page being scored, and no image asked, behind it
    const stopEarly = async (error: unknown): Promise<never> => {
      crawler.releaseRest();
      await Promise.all([early.stop(), this.earlyImages?.finish()]);
      throw error;
    };
    const render = this.options.measureCwv
      ? async (pageUrl: string): Promise<PageRenderResult> => {
          try {
            // Passed through whole: picking fields here is how `html` was once
            // dropped, and every JS-rendering rule reported "rendered DOM not
            // available" on every page of every crawl
            return await fetcher(pageUrl, this.options.timeout, {
              ...this.renderLimit(),
              ...(this.options.phoneLayout && { phoneLayout: true }),
              ...(this.options.signal && { signal: this.options.signal }),
            });
          } catch (error) {
            rethrowIfAborted(error, this.options.signal);
            return { cwv: {}, problem: renderProblem(error, this.options.timeout) };
          }
        }
      : undefined;
    const { includeSubdomains, hosts, excludeHosts } = this.options;
    const scope = new CrawlScope({ includeSubdomains, hosts, excludeHosts });
    if (scope.wide && this.urls) this.urls.internalHost = (host) => scope.includes(host);
    // Each host's sitemaps, read once: before the crawl's last pages when it
    // has slots left for them, else after it
    const sitemaps = new Map<string, Promise<SitemapFetchResult>>();
    const sitemapOf = ({ origin, robots }: Pick<CrawledHost, 'origin' | 'robots'>): Promise<SitemapFetchResult> => {
      let reading = sitemaps.get(origin);
      if (!reading) {
        reading = this.fetchSitemap(origin, robots?.outcome === 'ok' ? robots.content : undefined, (asked) => crawler.pace.turn(asked));
        sitemaps.set(origin, reading);
      }
      return reading;
    };
    const crawler: Crawler = new Crawler({
      maxPages,
      concurrency,
      timeout: this.options.timeout,
      respectRobots: this.options.respectRobots,
      urlFilter: this.options.urlFilter,
      delayMs: this.options.delayMs,
      perHostDelayMs: this.options.perHostDelayMs,
      ...(this.options.perHostConcurrency !== undefined && { perHostConcurrency: this.options.perHostConcurrency }),
      // A staging crawl ignores robots.txt, its Crawl-delay included.
      respectCrawlDelay: this.options.respectCrawlDelay && !this.options.staging,
      maxRetryAfterMs: this.options.maxRetryAfterMs,
      ...(deadline !== undefined && { deadline }),
      // The sitemap checks after the pages get their share of the time limit
      ...(this.options.checkSitemapUrls && { reservedChecks: sitemapCap }),
      ...(this.options.onCrawlDelay && { onCrawlDelay: this.options.onCrawlDelay }),
      ...(this.options.onWaiting && { onWaiting: this.options.onWaiting }),
      ...(this.options.onStatusChecks && { onStatusChecks: this.options.onStatusChecks }),
      ...(this.options.signal && { signal: this.options.signal }),
      loadRobots: (origin) => this.readRobots(origin, this.options.timeout),
      // Status checks beside the page fetches share the run's answers
      ...(this.urls && { urlService: this.urls }),
      onProgress: (progress) =>
        this.options.onCrawlProgress(progress.currentUrl ? { ...progress, currentUrl: stripUserinfo(progress.currentUrl) } : progress),
      onPageStart: (pageUrl) => this.options.onPageStart(stripUserinfo(pageUrl)),
      onPageReady: (page, index) => {
        askImages(page);
        return early.ready(page, index);
      },
      scope,
      maxPagesPerHost: this.options.maxPagesPerHost,
      ...(this.options.crawlSitemapUrls &&
        this.options.checkSitemapUrls && {
          sitemapPages: async (hosts: CrawledHost[]) => {
            const urls: string[] = [];
            for (const host of hosts) {
              const plan = planSitemapChecks(
                await sitemapOf(host),
                Infinity,
                (url) => crawler.mayRequest(url),
                (url) => crawler.hasObserved(url)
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

    if (this.urls) this.urls.pace = crawler.pace;

    const { crawledPages, landing, robots, sitemapData, site, hostSites } = await this.phase('crawl', async () => {
      // Crawl the site. The browser is closed whatever happens, including a
      // cancellation: a leaked Chromium outlives the process that started it.
      let crawledPages: CrawledPage[];
      try {
        crawledPages = await crawler.crawl(url, maxPages, concurrency);
      } finally {
        if (this.options.measureCwv && !this.options.browserFetcher) {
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
      const robots = crawler.getRobotsSnapshot() ?? (await this.readRobots(origin, this.options.timeout));
      const sitemapData = await sitemapOf({ origin, robots });

      // Build the site graph once, then share it by reference with every page so
      // rules can answer cross-page questions (inbound links, click depth).
      const site = crawler.buildSiteContext();
      this.siteFiles = { robots, sitemap: sitemapData };
      if (!scope.wide) {
        markSitemapDiscoverySources(site, sitemapData);
        await this.checkSitemapOnlyUrls(crawler, site, sitemapData, sitemapCap);
        return { crawledPages, landing, robots, sitemapData, site, hostSites: undefined };
      }
      // Every host with its own robots.txt, sitemap and sitemap checks. The
      // link graph is one: a host's view of the crawl shares all of it
      const hostSites = new Map<string, HostSite>();
      for (const host of crawler.crawledHosts()) {
        const own = host.origin === origin;
        const read = own ? robots : (host.robots ?? (await this.readRobots(host.origin, this.options.timeout)));
        const sitemap = await sitemapOf({ origin: host.origin, robots: read });
        markSitemapDiscoverySources(site, sitemap);
        hostSites.set(host.host, { robots: read, sitemap, site: own ? site : { ...site, origin: host.origin } });
      }
      let left = sitemapCap;
      let waiting = hostSites.size;
      for (const { site: view, sitemap } of hostSites.values()) {
        await this.checkSitemapOnlyUrls(crawler, view, sitemap, Math.ceil(left / waiting--));
        left -= view.sitemapChecks?.checked ?? 0;
      }
      return { crawledPages, landing, robots, sitemapData, site, hostSites };
    }, trace).catch(stopEarly);
    crawler.releaseRest();

    // A URL that redirected off the crawl's host landed on another site's
    // page, and a file is no page: counted in the coverage, never scored
    const onSite = crawledPages.filter((page) => !page.offHost && !page.notHtml);

    // Enrich each crawled page context with shared data
    for (const crawledPage of onSite) {
      if (crawledPage.context) {
        const own = hostSites?.get(crawler.siteOf(crawledPage)?.host ?? '');
        this.applyRobots(crawledPage.context, own?.robots ?? robots);
        crawledPage.context.site = own?.site ?? site;
        crawledPage.context.urls = this.urls;
        crawledPage.context.now = this.runStartedAt;
        if (this.options.signal) {
          crawledPage.context.signal = this.options.signal;
        }
        this.applySitemapData(crawledPage.context, own?.sitemap ?? sitemapData);
      }
    }

    // The start page is found by its key. Its facts for the score cap are
    // read while scoring has its document open, not parsed again after
    const start = onSite.find((page) => site.normalize(page.url) === site.entryUrl && !page.error && !page.redirectLoop);

    // The images are spaced like the pages were, a Crawl-delay included
    const { hosts: crawledHosts, crawlDelay } = crawler.getReport();
    const startDelayMs = Math.max(this.options.perHostDelayMs, crawlDelay?.delayMs ?? 0);
    const hostDelays = new Map(crawledHosts?.map(({ host, crawlDelayMs = 0 }) => [host, Math.max(this.options.perHostDelayMs, crawlDelayMs)]));
    this.crawlLimits = {
      ...(deadline !== undefined && { deadline }),
      hostDelayMs: crawledHosts ? (host) => hostDelays.get(host) ?? startDelayMs : startDelayMs,
    };

    // The rest of the rules, now that the whole site is known
    const position = new Map(crawledPages.map((page, index) => [page, index]));
    const describe = (page: CrawledPage) => 
      pageRecord(page, position.get(page)!, {
        info: crawler.infoOf(page),
        render: this.options.measureCwv,
        site,
        inSitemap: site.discoverySourceByUrl?.get(site.normalize(page.url))?.has('sitemap') === true,
      });
    const allCategoryResults = await this.finishPages(
      onSite,
      {
        ledger,
        waitForEarly: early.finish,
        position: (page) => position.get(page)!,
        describe,
        settle: async () => {
          for (const page of crawledPages) if (page.offHost || page.notHtml) this.recordPage(describe(page), [], page);
          await this.settleLinks(site, onSite.find((page) => page.context?.externalLinks)?.context.externalLinks);
        },
      },
      (page) => {
        if (page === start && !startFacts.has(page)) startFacts.set(page, readPageFacts(page.context));
      }
    ).catch(stopEarly);

    // Build the final result, then cap it if search engines cannot index the
    // start page. A site-wide block always reaches it; averaged with the
    // pages behind it, it moved the score by a point (see score-caps.ts).
    const timestamp = new Date().toISOString();
    const report = crawler.getReport();
    const failed = onSite.filter((page) => page.error && !page.rateLimited).length;
    const finalUrls: Record<string, string> = {};
    for (const page of crawledPages) {
      const served = page.context?.finalUrl;
      if (served !== undefined && !page.redirectLoop) finalUrls[stripUserinfo(page.url)] = stripUserinfo(served);
    }
    const redirectedPages = onSite.filter((page) => !page.error && !page.redirectLoop && onlyRedirects({ url: page.url, site }));
    const asRedirect = new Set(redirectedPages);
    const judged = onSite.filter((page) => !asRedirect.has(page));
    const coverage = {
      pages: onSite.map((p) => stripUserinfo(p.url)),
      detail: 'per-page' as const,
      attempted: onSite.length + report.notFetched.length,
      // A loop was fetched and has no page: attempted, not measured
      measured: onSite.filter((page) => !page.error && !page.redirectLoop).length,
      rateLimited: report.rateLimitedPages.length,
      failed,
      notFetched: report.notFetched.length,
      ...answerCounts(onSite),
      ...(redirectedPages.length > 0 && { redirectedPages: redirectedPages.map((page) => stripUserinfo(page.url)) }),
      ...((report.pastLimit ?? 0) > 0 && { pageLimit: { limit: maxPages, notCrawled: report.pastLimit! } }),
      ...((report.loops ?? 0) > 0 && { loops: report.loops }),
      ...((report.offHost ?? 0) > 0 && { offHost: report.offHost, offHostSample: report.offHostSample ?? [] }),
      ...((report.notHtml ?? 0) > 0 && { notHtml: report.notHtml, notHtmlSample: report.notHtmlSample ?? [] }),
      ...((report.robotsBlocked ?? 0) > 0 && {
        robotsBlocked: report.robotsBlocked,
        robotsBlockedSample: report.robotsBlockedSample ?? [],
      }),
      ...robotsCoverage(robots),
      ...renderCoverage(judged.map((page) => page.context)),
      ...(Object.keys(finalUrls).length > 0 && { finalUrls }),
      ...((report.formChecksEligible ?? 0) > 0 && {
        formChecks: report.formChecks ?? 0,
        formChecksEligible: report.formChecksEligible,
      }),
      ...sitemapCoverage(hostSites ? [...hostSites.values()].map((host) => host.site) : [site], sitemapCap),
      ...((report.sitemapPages ?? 0) > 0 && { sitemapPages: report.sitemapPages }),
      ...(report.hosts && { hosts: report.hosts }),
      ...((report.outOfScope?.length ?? 0) > 0 && {
        outOfScopeHosts: report.outOfScope!.length,
        outOfScope: report.outOfScope!.slice(0, OUT_OF_SCOPE_SAMPLE),
      }),
    };
    const built = buildAuditResult(
      stripUserinfo(url),
      allCategoryResults,
      this.categoriesToAudit,
      timestamp,
      onSite.length,
      undefined,
      this.runProfile(true, maxPages, concurrency),
      coverage
    );
    const gaps = coverage.rateLimited + coverage.failed + coverage.notFetched > 0 || report.stoppedByDeadline || report.stoppedByMemory === true;
    built.completionState = gaps ? 'completed-with-gaps' : 'completed';
    // A metric, not a rule: shown in reports, changes no score
    const linkScores = computeLinkScores(site);
    const resources = summarizeResources(
      judged.map((page) => ({ url: stripUserinfo(page.url), ledger: page.context?.resourceLedger, assets: page.context?.assets })),
      { now: this.runStartedAt }
    );
    built.pageMetrics = this.getPageMetrics();
    built.extras = {
      ...built.extras,
      ...(linkScores.size > 0 && {
        linkScores: Object.fromEntries(linkScores),
        linkScoreSummary: linkScoreSummary(site, linkScores),
      }),
      ...(this.externalLinksReport && { externalLinks: this.externalLinksReport }),
      ...(!this.custom.empty && { custom: this.custom.results() }),
      ...(resources && { resources }),
      crawl: {
        rateLimitedPages: coverage.rateLimited,
        rateLimitedHosts: report.rateLimitedHosts,
        notFetched: coverage.notFetched,
        abandonedHosts: report.abandonedHosts,
        stoppedByDeadline: report.stoppedByDeadline,
        stoppedByMemory: report.stoppedByMemory === true,
        crawlDelayApplied: report.crawlDelay,
        ...(landing?.warning && { startUrlWarning: landing.warning }),
        phases: crawlPhases(this.phases),
      },
    };

    // The score cap judges where the start page was served from against the
    // robots.txt of the origin the crawl settled on
    if (!start) return built;
    return applyScoreCaps(
      built,
      siteCaps(startFacts.get(start) ?? readPageFacts(start.context), start.url, { staging: this.options.staging })
    );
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
    crawler: Crawler,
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
      (url) => crawler.mayRequest(url),
      (url) => crawler.hasObserved(url)
    );
    const { observed, givenUp } = await crawler.checkStatuses(plan.selected, { kind: 'sitemap-urls' });
    site.sitemapStatusByUrl = observed;
    site.sitemapChecks = summarizeSitemapChecks(plan, new Set(observed.keys()), givenUp);
  }

  /**
   * Run `score` on each page the crawl hands over, one page at a time, in the
   * order they came, while the crawl goes on. `ready` answers whether the
   * page's document should stay parsed until then; `finish` waits for the
   * page being scored and rethrows what stopped the scoring. Pages still
   * waiting then are left to `finishPages`, which runs all their rules on one
   * parse: a crawl faster than the scoring would otherwise parse them twice.
   * `stop` drops what waits and never throws.
   */
  private scoreDuringCrawl(score: (page: CrawledPage, index: number) => Promise<void>): {
    ready: (page: CrawledPage, index: number) => boolean;
    finish: () => Promise<void>;
    stop: () => Promise<void>;
  } {
    const waiting: Array<{ page: CrawledPage; index: number }> = [];
    let running: Promise<void> | undefined;
    let failure: { error: unknown } | undefined;
    const drop = () => {
      for (const left of waiting.splice(0)) releasePage(left.page.context);
    };
    const run = async () => {
      // The crawl parks the page right after handing it over
      await nextTurn();
      while (waiting.length > 0) {
        const { page, index } = waiting.shift()!;
        await score(page, index);
      }
    };
    return {
      ready: (page, index) => {
        if (failure) return false;
        waiting.push({ page, index });
        running ??= run()
          .catch((error: unknown) => {
            failure = { error };
            drop();
          })
          .finally(() => {
            running = undefined;
          });
        return waiting.length <= OPEN_PAGES_WAITING;
      },
      finish: async () => {
        drop();
        while (running) await running;
        if (failure) throw failure.error;
      },
      stop: async () => {
        drop();
        while (running) await running;
      },
    };
  }

  /**
   * Run the rules that read one page alone, while the crawl goes on, and note
   * which are left for the end (see `site-rules.ts`)
   */
  private async scorePageAlone(
    crawler: Crawler,
    ledger: ResultLedger,
    page: CrawledPage,
    index: number,
    facts: WeakMap<CrawledPage, PageFacts>
  ): Promise<void> {
    throwIfAborted(this.options.signal);
    const { context } = page;
    const robots = crawler.siteOf(page)?.robots ?? crawler.getRobotsSnapshot();
    // Every robots rule reads the run's one reading: without it the page waits
    if (!robots) {
      releasePage(context);
      return;
    }
    this.applyRobots(context, robots);
    context.now = this.runStartedAt;
    if (this.options.signal) context.signal = this.options.signal;
    await this.applyCertificate(context);

    if (crawler.wasRedirected(page)) {
      // Whether this URL has to speak for the page it leads to is known when
      // the crawl is over: `finishPages` judges it. Its row is kept now, so
      // an interrupted crawl has it
      openPage(context);
      try {
        this.recordPage(pageRecord(page, index, { redirect: true, depth: crawler.depthOf(page.url), render: this.options.measureCwv }), []);
        this.recordHtml(page);
        this.awaitsVerdict.add(context);
      } finally {
        releasePage(context);
      }
      return;
    }

    const left = new Set<string>();
    openPage(context);
    try {
      const results = await this.runCategories(context, { kind: 'page', left });
      this.custom.runPage(context, index);
      // The start page is the first result; its cap reads the open document
      if (index === 0) facts.set(page, readPageFacts(context));
      this.keepResults(ledger, index, results, () =>
        pageRecord(page, index, { info: crawler.infoOf(page), depth: crawler.depthOf(page.url), render: this.options.measureCwv }),
        page
      );
      this.recordHtml(page);
      this.scoredEarly.set(context, left);
    } finally {
      releasePage(context);
    }
  }

  private newLedger(): ResultLedger {
    return new ResultLedger(this.categoriesToAudit.map((category) => category.id), this.options.includePassed);
  }

  /**
   * Count a page's results, and hand the page to the recorder when there is one.
   *
   * @param first - The page, on the first of its visits: its links go with it
   */
  private keepResults(ledger: ResultLedger, position: number, results: CategoryResult[], describe: () => PageRecord, first?: CrawledPage): void {
    for (const category of results) ledger.add(position, category.categoryId, category.results);
    this.recordPage(
      { ...describe(), metrics: collectMetrics(results.flatMap((category) => category.results)) },
      results.map(({ categoryId, results: ran }) => ({
        categoryId,
        results: ran.filter(isListed),
        tallies: ran.map((result) => ledger.tally(categoryId, result.ruleId)!),
      })),
      first
    );
  }

  private recordPage(page: PageRecord, categories: Parameters<AuditRecorder['page']>[1], first?: CrawledPage): void {
    // A page scored during the crawl comes twice; its second visit adds readings
    const metrics = { ...this.pageRecords[page.position]?.metrics, ...page.metrics };
    const described = { ...page, domNodes: metrics['dom_nodes'] ?? null };
    this.pageRecords[page.position] = { ...described, metrics };
    const { recorder, keepLinks } = this.options;
    const links = first && (recorder || keepLinks) ? this.takeLinks(first, described) : undefined;
    if (links && keepLinks) this.keptLinks.set(page.position, links);
    recorder?.page(described, categories, links);
  }

  /** The links of a page read for the first time, their URLs noted for `settleLinks` */
  private takeLinks(page: CrawledPage, record: PageRecord): PageLink[] {
    const links = linksOfPage(page.error || page.offHost || record.state === 'redirect' ? undefined : page.context, record);
    for (const { url, internal } of links) if (!this.linkedUrls.has(url)) this.linkedUrls.set(url, internal);
    return links;
  }

  /** Once nothing more is asked: what came of every linked URL, for the recorder or for `getPageLinks` */
  private async settleLinks(site: SiteContext | undefined, external: AuditContext['externalLinks']): Promise<void> {
    const { recorder } = this.options;
    if (!recorder?.linkTargets && this.keptLinks.size === 0) return;
    const targets = await resolveLinkTargets(this.linkedUrls, { pages: this.getPageRecords(), site, service: this.urls, external });
    recorder?.linkTargets?.(targets);
    if (this.keptLinks.size > 0) this.pageLinks = { pages: this.keptLinks, targets };
  }

  /** The links of a single-page audit, or of a crawl run with `keepLinks`; a recorder gets a crawl's instead */
  getPageLinks(): AuditLinks | undefined {
    return this.pageLinks;
  }

  /** Hand a page's HTML to the recorder, while the page is open */
  private recordHtml(page: CrawledPage): void {
    this.options.recorder?.html?.(page.url, () => htmlOf(page.context));
  }

  /** The HTML of the page the last `audit()` read. A crawl hands its pages' HTML to the recorder instead. */
  getPageHtml(): PageHtml | undefined {
    return this.pageHtml;
  }

  /** The robots.txt and sitemaps the last run read; undefined when it did not get that far */
  getSiteFiles(): { robots: RobotsSnapshot; sitemap: SitemapFetchResult } | undefined {
    return this.siteFiles;
  }

  /** The numbers the last run measured on each page it checked, in crawl order */
  getPageMetrics(): PageMetrics[] {
    return this.getPageRecords().filter((record) => record.state === 'audited').map(pageMetricsOf);
  }

  /** What the last run recorded about each page, in crawl order */
  getPageRecords(): PageRecord[] {
    return this.pageRecords.filter((record) => record !== undefined);
  }

  /**
   * Run every category across multiple pages and aggregate the rule results.
   *
   * Each category's score is the weighted average over every rule result from
   * every page, so a rule that fails on 3 of 50 pages drags the category down
   * proportionally rather than deciding it outright.
   *
   * `seomator analyze` calls this for the pages of a stored crawl. A live
   * crawl scores its pages as they arrive and ends in `finishPages`.
   *
   * A parked page (see `crawler/park.ts`) is parsed when its rules start and
   * released when they end, so only the pages being scored hold a document.
   *
   * @param pages - Pages to audit; entries with an `error` are skipped
   * @param afterPage - Called after each scored page's rules, while its
   *        document is still open: the one place to read more from it
   * @returns One CategoryResult per audited category
   */
  async auditPages(pages: CrawledPage[], afterPage?: (page: CrawledPage) => void): Promise<CategoryResult[]> {
    const position = new Map(pages.map((page, index) => [page, index]));
    return this.finishPages(
      pages,
      {
        ledger: this.newLedger(),
        position: (page) => position.get(page)!,
        describe: (page) => pageRecord(page, position.get(page)!, page.context?.site && { site: page.context.site }),
        settle: () => {
          const read = pages.find((page) => page.context?.site)?.context;
          return this.settleLinks(read?.site, read?.externalLinks);
        },
      },
      afterPage
    );
  }

  /**
   * Run what is left to run on each page of a finished crawl: every rule, or,
   * on a page scored while the crawl ran, the rules that waited for it to end
   */
  private async finishPages(
    pages: CrawledPage[],
    run: {
      ledger: ResultLedger;
      /** Resolves when no page is being scored any more by the crawl's own scoring */
      waitForEarly?: () => Promise<void>;
      position: (page: CrawledPage) => number;
      describe: (page: CrawledPage) => PageRecord;
      /** Runs last, while the run can still say what its requests answered */
      settle: () => Promise<void>;
    },
    afterPage?: (page: CrawledPage) => void
  ): Promise<CategoryResult[]> {
    const fetched = pages.filter((page) => !page.error && !page.redirectLoop && !page.offHost && !page.notHtml && page.context).map((page) => page.context);
    // The page a URL redirects to is checked under its own address
    const audited = fetched.filter((context) => !onlyRedirects(context));
    // `seomator analyze` calls this outside a run: it gets a service of its
    // own, and the same network policy an audit of that site would have, so a
    // stored page linking to a private address cannot make this machine ask it
    if (!this.urls && audited.length > 0) {
      const siteUrl = audited[0].url;
      return this.underNetPolicy(siteUrl, () => this.withUrlService(siteUrl, () => this.finishPages(pages, run, afterPage)));
    }
    for (const context of audited) {
      context.urls ??= this.urls;
      context.now ??= this.runStartedAt;
    }
    // The site's link checks, the external ones and the images run side by
    // side, in the site's request pool and the external one, before any rule
    // that reads their answers. A crawl asked for images on other hosts while
    // it fetched pages
    await Promise.all([
      this.phase('ownLinkChecks', () => this.checkOwnLinks(audited)),
      audited.some((context) => !context.externalLinks)
        ? this.phase('externalChecks', () => this.prepareExternalLinks(audited, true))
        : undefined,
      audited.some((context) => !context.imageCheck) ? this.phase('imageChecks', () => this.prepareImages(audited, true), { ms: 0, requests: this.earlyImageRequests.requests }) : undefined,
    ]);

    // Pages are scored a few at a time, so one page's slow requests do not
    // hold up the rest; the run's URL service still bounds the requests.
    // The ledger puts results in page order, so the outcome does not depend
    // on which page finished first. `pageNumber` counts completions, so
    // progress only moves forward.
    let next = 0;
    let completed = 0;
    const worker = async () => {
      while (next < pages.length) {
        const page = pages[next++];
        throwIfAborted(this.options.signal);
        // Skip pages with errors; a URL that redirects in a loop has no page,
        // only the loop, so only the loop rule reads it. Nor has one that
        // redirects to a page judged under its own address
        const onRedirect = page.redirectLoop ? LOOP_RULE : !page.error && !page.offHost && !page.notHtml && onlyRedirects(page.context) ? REDIRECT_RULES : undefined;
        if (onRedirect) {
          this.keepResults(run.ledger, run.position(page), await this.runRedirectRules(page.context, onRedirect), () => run.describe(page), page);
          // Its document, when the crawl's own scoring did not get to it
          if (!page.redirectLoop && !this.awaitsVerdict.has(page.context)) this.recordHtml(page);
        } else if (!page.error && !page.offHost && !page.notHtml) {
          const left = this.scoredEarly.get(page.context);
          if (!left) await this.applyCertificate(page.context);
          openPage(page.context);
          try {
            const results = await this.runCategories(page.context, left ? { kind: 'site', left } : { kind: 'all' });
            if (!left) this.custom.runPage(page.context, run.position(page));
            afterPage?.(page);
            this.keepResults(run.ledger, run.position(page), results, () => run.describe(page), left ? undefined : page);
            if (!left && !this.awaitsVerdict.has(page.context)) this.recordHtml(page);
          } finally {
            releasePage(page.context);
          }
        } else {
          this.recordPage(run.describe(page), [], page);
        }
        completed++;
        this.options.onPageComplete(stripUserinfo(page.url), completed, pages.length);
      }
    };
    await this.phase('scoring', async () => {
      await run.waitForEarly?.();
      await Promise.all(Array.from({ length: Math.min(PAGE_SCORING_CONCURRENCY, pages.length) }, worker));
    });

    await run.settle();
    return run.ledger.categoryResults();
  }

  /**
   * Score a URL that is a redirect and no page: the rules that judge the
   * redirect alone, so it counts in the redirect category and nowhere else
   */
  private async runRedirectRules(context: AuditContext, ids: ReadonlySet<string>): Promise<CategoryResult[]> {
    const rules = getRulesByCategory('redirect').filter((rule) => ids.has(rule.id) && this.willRun(rule.id));
    if (rules.length === 0) return [];
    return [buildCategoryResult('redirect', await Promise.all(rules.map((rule) => this.runRule(rule, context))))];
  }

  /** The last run's external link report, for a caller building its own result */
  getExternalLinksReport(): ExternalLinksExtras | undefined {
    return this.externalLinksReport;
  }

  /** The last run's custom check results, when it had any */
  getCustomResults(): CustomResults | undefined {
    return this.custom.empty ? undefined : this.custom.results();
  }

  /**
   * Run all categories against an audit context
   * @param context - The audit context to run rules against
   * @returns Array of CategoryResult
   */
  async runAllCategories(context: AuditContext): Promise<CategoryResult[]> {
    return this.runCategories(context, { kind: 'all' });
  }

  private async runCategories(context: AuditContext, phase: RulePhase): Promise<CategoryResult[]> {
    const results: CategoryResult[] = [];
    const views = phase.kind === 'page' ? pageOnlyViews(context) : undefined;
    let busyMs = 0;

    for (const category of this.categoriesToAudit) {
      throwIfAborted(this.options.signal);

      // Get rules for this category, minus anything `rules.enable` /
      // `rules.disable` excludes.
      const enabled = getRulesByCategory(category.id).filter((rule) =>
        isRuleEnabled(rule.id, this.options.enableRules, this.options.disableRules)
      );
      // An answer that is an error is judged as one, not as a page of content
      const isError = isErrorPage(context);

      // A category with every rule filtered out is not a category that scored
      // zero. calculateCategoryScore([]) returns 0, so keeping it would drag
      // the overall score down and report a narrower audit as a catastrophic
      // one. Dropping it lets calculateOverallScore renormalise over the
      // categories that actually ran.
      // Advisory rules do not count toward the score, so a category with
      // nothing else in it would score 0 at its full weight: dropped the same
      // way, so adding an advisory rule never moves the overall score.
      const runs = enabled.length > 0 && !enabled.every((rule) => rule.advisory);
      // Told once a page: a page scored in two parts reports its categories
      // when the first part runs
      const announce = phase.kind !== 'site';
      if (announce) this.options.onCategoryStart(category.id, category.name);
      if (!runs) continue;

      const rules = enabled.filter((rule) => {
        if (isError && !ERROR_PAGE_RULES.has(rule.id)) return false;
        if (phase.kind === 'all') return true;
        if (phase.kind === 'site') return phase.left.has(rule.id);
        if (!SITE_RULES.has(rule.id)) return true;
        phase.left.add(rule.id);
        return false;
      });
      if (rules.length === 0 && (isError || phase.kind === 'site')) continue;

      // A category's rules run together: they read the context and never
      // write it, and their requests share the run's limits. Results keep
      // the rules' order whatever order they finish in.
      const started = performance.now();
      const ruleResults = (
        await Promise.all(
          rules.map(async (rule) => {
            const result = await this.runRule(rule, context, views?.());
            if (!result && phase.kind === 'page') phase.left.add(rule.id);
            return result;
          })
        )
      ).filter((result) => result !== undefined);
      busyMs += performance.now() - started;

      // Build category result
      const categoryResult = buildCategoryResult(category.id, ruleResults);
      results.push(categoryResult);

      // Notify complete
      if (announce) this.options.onCategoryComplete(category.id, category.name, categoryResult);

      // Between categories the crawl gets its turn: a response that waits for
      // a whole page's rules would be timed late
      if (phase.kind === 'page') await nextTurn();
    }

    if (phase.kind === 'page') {
      const so = this.phases.pageRules ?? { ms: 0, requests: 0 };
      this.phases.pageRules = { ms: so.ms + busyMs, requests: 0 };
    }
    return results;
  }

  /** `renderTimeoutMs` as a render takes it; left out, the render's own default applies */
  private renderLimit(): Pick<RenderOptions, 'timeLimitMs'> {
    return this.options.renderTimeoutMs !== undefined ? { timeLimitMs: this.options.renderTimeoutMs } : {};
  }

  /**
   * Run one rule on one page; a crash is a not-measured result, a cancel is
   * thrown. Given a page-only `watch` (see `site-rules.ts`), a rule that
   * reached for site data returns undefined: it has to run again at the end.
   */
  private async runRule(rule: AuditRule, context: AuditContext): Promise<RuleResult>;
  private async runRule(
    rule: AuditRule,
    context: AuditContext,
    watch: ReturnType<ReturnType<typeof pageOnlyViews>> | undefined
  ): Promise<RuleResult | undefined>;
  private async runRule(
    rule: AuditRule,
    context: AuditContext,
    watch?: ReturnType<ReturnType<typeof pageOnlyViews>>
  ): Promise<RuleResult | undefined> {
    // A render-only rule on a page with no render: not measured, without
    // running it, and the same answer from every such rule
    // A render-optional rule likewise, except that a run which did not ask
    // for a render has nothing missing: its reason is `not-requested`
    if ((rule.requiresRender || rule.renderOptional) && context.renderedHtml === undefined) {
      const requested = this.options.measureCwv === true;
      const result: RuleResult = {
        ...notMeasured(
          rule.id,
          requested
            ? (context.renderProblem?.message ?? 'The browser render failed for this page')
            : rule.requiresRender
              ? 'Needs a browser render: rerun with --render'
              : RENDER_NOT_REQUESTED,
          { pageUrl: stripUserinfo(context.url) },
          requested ? 'could-not-verify' : rule.requiresRender ? 'needs-render' : 'not-requested'
        ),
        ...(rule.advisory && { advisory: true }),
      };
      this.options.onRuleComplete(rule.id, rule.name, result);
      return result;
    }
    // Under replay, a rule whose request had no recording took no reading
    const scope = replayScope('rule');
    try {
      const run = () => rule.run(watch?.view ?? context, this.optionsFor(rule));
      const result = await (scope ? scope.run(run) : run());
      if (watch?.touchedSite()) return undefined;
      if (scope?.missed) return this.notRecorded(rule, context, scope.missed);
      // Inject ruleId, weight and page URL for consistent tracking.
      // A result that set its own weight keeps it — that is how
      // notMeasured() opts a result out of scoring with weight 0.
      // Results carry a display URL: what was requested, with any
      // `user:password@` dropped. A message or detail naming a linked URL
      // that carries credentials is cleaned the same way, so none reaches
      // the database, a report or an agent.
      const resultWithMeta: RuleResult = {
        ...result,
        message: redactUserinfo(result.message),
        ruleId: rule.id,
        weight: result.weight ?? rule.weight,
        ...(rule.advisory && { advisory: true }),
        details: {
          ...redactUserinfoDeep(result.details),
          pageUrl: stripUserinfo(context.url),
        },
      };
      this.options.onRuleComplete(rule.id, rule.name, resultWithMeta);
      return resultWithMeta;
    } catch (error) {
      // A cancelled run is not a rule failure: stop rather than scoring
      // 332 rules as "execution failed".
      rethrowIfAborted(error, this.options.signal);
      if (watch?.touchedSite()) return undefined;
      if (scope?.missed) return this.notRecorded(rule, context, scope.missed);

      // A check that crashed took no reading. Scoring it as a weighted
      // fail blamed the site for the engine's bug, and let any thrown
      // network or parse error drag the score down.
      const errorResult: RuleResult = {
        ...notMeasured(
          rule.id,
          redactUserinfo(`The check failed to run: ${error instanceof Error ? error.message : 'Unknown error'}`),
          { pageUrl: stripUserinfo(context.url) },
          'rule-error'
        ),
        ...(rule.advisory && { advisory: true }),
      };
      this.options.onRuleComplete(rule.id, rule.name, errorResult);
      return errorResult;
    }
  }

  /** A rule that read a request the recordings had no answer for */
  private notRecorded(rule: AuditRule, context: AuditContext, url: string): RuleResult {
    const result: RuleResult = {
      ...notMeasured(rule.id, `Not measured: ${url} has no recording to replay (replay-miss)`, { pageUrl: context.url }, 'could-not-verify'),
      ...(rule.advisory && { advisory: true }),
    };
    this.options.onRuleComplete(rule.id, rule.name, result);
    return result;
  }

  /** Effective options per rule, resolved once per run */
  private resolvedOptions = new Map<string, RuleOptionValues>();

  /** A rule's declared defaults with the configured `rule_options` over them */
  private optionsFor(rule: AuditRule): RuleOptionValues {
    let values = this.resolvedOptions.get(rule.id);
    if (!values) {
      values = resolveRuleOptions(rule, this.options.ruleOptions[rule.id]);
      this.resolvedOptions.set(rule.id, values);
    }
    return values;
  }

  /** The `rule_options` values this run used that differ from the defaults */
  getRunRuleOptions(): Record<string, Record<string, unknown>> | undefined {
    return this.changedRuleOptions();
  }

  /**
   * Configured option values that differ from the rules' defaults.
   *
   * Recorded on the run because a threshold change moves verdicts without
   * the site changing. Undefined when every rule ran on its defaults.
   */
  private changedRuleOptions(): Record<string, Record<string, unknown>> | undefined {
    const changed: Record<string, Record<string, unknown>> = {};
    for (const [ruleId, configured] of Object.entries(this.options.ruleOptions)) {
      const rule = getRuleById(ruleId);
      if (!rule?.options) continue;
      const defaults = defaultRuleOptions(rule);
      for (const [key, value] of Object.entries(configured)) {
        if (!(key in rule.options)) continue;
        if (JSON.stringify(value) === JSON.stringify(defaults[key])) continue;
        (changed[ruleId] ??= {})[key] = value;
      }
    }
    return Object.keys(changed).length > 0 ? changed : undefined;
  }

  /**
   * The options this audit ran with, recorded on the result.
   *
   * Two scores are only comparable if they were measured the same way. Every
   * surface now starts with the browser render off, but `--cwv` and the GUI's
   * Core Web Vitals toggle turn it on per run, and audits from before the
   * default changed were rendered. All of them write to the same history.
   *
   * Public so that a run stored while it runs has its whole profile from the
   * start: one cut short never gets a result to read it from.
   */
  runProfile(crawl: boolean, maxPages: number, concurrency: number): AuditRunOptions {
    return {
      crawl,
      maxPages,
      concurrency,
      measureCwv: this.options.measureCwv,
      mobile: this.options.mobileParity,
      simulateInteraction: this.options.simulateInteraction,
      categories: this.options.categories,
      scoringVersion: SCORING_VERSION,
      enableRules: this.options.enableRules,
      disableRules: this.options.disableRules,
      // Recorded only when set: absent reads as a production audit, which is
      // what every audit stored before the option existed was.
      ...(this.options.staging && { staging: true }),
      ...(this.changedRuleOptions() && { ruleOptions: this.changedRuleOptions() }),
      timeout: this.options.timeout,
      // A crawl's only: a single page never checks sitemap URLs
      ...(crawl && {
        checkSitemapUrls: this.options.checkSitemapUrls,
        crawlSitemapUrls: this.options.crawlSitemapUrls && this.options.checkSitemapUrls,
        // Recorded when set: absent is a crawl of the start host alone
        ...(this.options.includeSubdomains && { includeSubdomains: true }),
        ...(this.options.hosts.length > 0 && { hosts: this.options.hosts }),
        ...((this.options.includeSubdomains || this.options.hosts.length > 0) && {
          ...(this.options.excludeHosts.length > 0 && { excludeHosts: this.options.excludeHosts }),
          ...(this.options.maxPagesPerHost > 0 && { maxPagesPerHost: this.options.maxPagesPerHost }),
        }),
        ...(this.options.phoneLayout && this.options.measureCwv && { phoneLayout: true }),
      }),
    };
  }

  /**
   * Get the categories that will be audited
   */
  getCategoriesToAudit(): CategoryDefinition[] {
    return this.categoriesToAudit;
  }
}

/**
 * Create an Auditor instance with options
 * @param options - Auditor configuration options
 * @returns Configured Auditor instance
 */
export function createAuditor(options?: AuditorOptions): Auditor {
  return new Auditor(options);
}

/**
 * How a run with these options is measured: what its result will carry in
 * `run`, known before the run starts. Every surface stores this with the
 * audit's row when it creates it.
 */
export function runProfileOf(
  options: AuditorOptions,
  run: { crawl: boolean; maxPages: number; concurrency: number }
): AuditRunOptions {
  return new Auditor(options).runProfile(run.crawl, run.maxPages, run.concurrency);
}

/** Every part of a crawl, a part that did not run read as taking nothing */
function crawlPhases(phases: Partial<CrawlPhases>): CrawlPhases {
  const none: PhaseReading = { ms: 0, requests: 0 };
  return {
    crawl: phases.crawl ?? none,
    ownLinkChecks: phases.ownLinkChecks ?? none,
    externalChecks: phases.externalChecks ?? none,
    imageChecks: phases.imageChecks ?? none,
    scoring: phases.scoring ?? none,
    pageRules: phases.pageRules ? { ...phases.pageRules, ms: Math.round(phases.pageRules.ms) } : none,
  };
}

/** The sitemap status checks of a crawl, over every host it covered */
function sitemapCoverage(
  sites: SiteContext[],
  cap: number
): Pick<AuditCoverage, 'sitemapEligible' | 'sitemapChecked' | 'sitemapCap' | 'sitemapNotChecked'> {
  const checks = sites.flatMap(({ sitemapChecks }) => (sitemapChecks?.enabled ? [sitemapChecks] : []));
  const sum = (field: 'eligible' | 'checked' | 'notChecked') => checks.reduce((total, check) => total + check[field], 0);
  if (sum('eligible') === 0) return {};
  return { sitemapEligible: sum('eligible'), sitemapChecked: sum('checked'), sitemapCap: cap, sitemapNotChecked: sum('notChecked') };
}

/**
 * The coverage clause for a robots.txt that could not be read: the crawl went
 * ahead as if there were none, and the robots checks are not measured
 */
/** How many measured URLs were redirected to a page, and how many answered with an error; absent when none */
function answerCounts(pages: CrawledPage[]): Pick<AuditCoverage, 'redirected' | 'errorResponses' | 'errorPages'> {
  let redirected = 0;
  const errorPages: string[] = [];
  for (const { url, error, redirectLoop, context } of pages) {
    if (error || redirectLoop) continue;
    if (isErrorPage(context)) errorPages.push(stripUserinfo(url));
    else if ((context.redirectChain?.length ?? 0) > 1) redirected++;
  }
  return { ...(redirected > 0 && { redirected }), ...(errorPages.length > 0 && { errorResponses: errorPages.length, errorPages }) };
}

function robotsCoverage(robots: RobotsSnapshot | undefined): Pick<AuditCoverage, 'robotsTxtProblem'> {
  if (robots?.outcome !== 'error') return {};
  return { robotsTxtProblem: { url: stripUserinfo(robots.url), problem: robots.problem ?? `HTTP ${robots.status}` } };
}
