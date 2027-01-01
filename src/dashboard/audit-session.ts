/**
 * One audit run, watchable from anywhere.
 *
 * The engine speaks in callbacks, which suits a terminal that prints as it
 * goes but not a UI that can be opened halfway through a run, or two UIs at
 * once. This turns those callbacks into a single bounded state object that
 * subscribers receive on every change and on subscription, so a client that
 * arrives late is immediately correct without any replay.
 *
 * One run at a time. The slot is reserved synchronously, before the first
 * await, so two clicks arriving in the same tick cannot both win it.
 */

import { Auditor, runProfileOf, type AuditorOptions } from '../audit/auditor.js';
import { hostPatternProblem } from '../crawler/scope.js';
import type { LinkCheckProgress } from '../audit/check-progress.js';
import { aboutTime, checkCounts } from '../audit/check-words.js';
import { countedChecks, type StatusCheckProgress } from '../crawler/crawler.js';
import type { StatusCounts } from '../crawler/crawl-types.js';
import { isNotMeasured } from '../rules/define-rule.js';
import type { HostWait } from '../types.js';
import { resolveBrowserRender } from '../audit/browser-render.js';
import type { AuditResult, CategoryResult, ConfigUsed, RuleResult } from '../types.js';
import { getCategoryById, getCategoryIds } from '../categories/index.js';
import { AuditAbortedError, AuditError, refuseCredentialedUrl, type AuditErrorCode } from '../shared/errors.js';
import { classifyError } from '../shared/classify-error.js';
import { saveAuditToDatabase, stripUserinfo, type SaveAuditOptions, type SavedAudit } from '../storage/save-audit.js';
import type { AuditWriter } from '../storage/audit-writer.js';
import { canContinue, openInterrupted, resumeCommand, type InterruptedCrawl, type RunJournal } from '../storage/run-journal.js';
import { storeCrawl } from '../storage/stored-crawl.js';
import { getAuditsDatabase } from '../storage/audits-db/index.js';
import { auditorOptionsOf, runSettingsOf, type RunSettings } from '../config/run-settings.js';
import { getUserAgent, setUserAgent } from '../crawler/user-agent.js';
import type { HtmlPolicy } from '../storage/html-store.js';
import type { PageHtml } from '../audit/audit-recorder.js';
import type { AuditFiles } from '../site/file-records.js';
import type { AuditLinks } from '../site/page-links.js';
import { configuredHtmlPolicy } from '../config/storage-policy.js';
import { generateId } from '../storage/utils/hash.js';
import type { AuditRunOptions, AuditSource } from '../storage/types.js';
import { buildRuleMetadata } from './queries.js';
import { applyRuleOverrides } from '../rules/overrides.js';
import { nameOfResult } from './issue-names.js';
import { ruleTallies } from '../scoring/rule-tally.js';
import { getDefaultConfig } from '../config/defaults.js';
import type { RuleOverride } from '../config/schema.js';
import type { RuleMetadata } from './contract.js';
import type { PageRecord } from '../site/page-record.js';

/** Rule results kept in the live state; older ones are dropped */
export const MAX_RECENT_RULES = 50;
/** Issues kept for the same feed */
export const MAX_RECENT_PROBLEMS = 20;

/**
 * How long a finished run stays available after it ends.
 *
 * One rule for saved and unsaved results alike, so Export and Retry save keep
 * working after a failed save without a second lifetime to reason about. The
 * next run also clears it.
 */
export const RUN_RETENTION_MS = 15 * 60 * 1000;

/** How long a session run (dashboard, desktop, MCP) may crawl when nobody says */
export const SESSION_MAX_DURATION_MS = 60 * 60 * 1000;

/** Bounds on what a client may ask for */
export const RUN_LIMITS = {
  maxPages: { min: 1, max: 10_000, fallback: 10 },
  concurrency: { min: 1, max: 20, fallback: 3 },
  timeout: { min: 1000, max: 120_000, fallback: 30_000 },
  /** Pages one host may take in a crawl of several; 0 is no limit of its own */
  maxPagesPerHost: { min: 0, max: 10_000, fallback: 0 },
  /** A crawl's time limit in seconds, up to a day; without one the session's own hour holds */
  maxDuration: { min: 10, max: 86_400, fallback: 0 },
} as const;

/** What a client asks for when starting a run */
export interface AuditRunArgs {
  url: string;
  crawl?: boolean;
  maxPages?: number;
  concurrency?: number;
  measureCwv?: boolean;
  mobile?: boolean;
  simulateInteraction?: boolean;
  categories?: string[];
  timeout?: number;
  /** Store the result. Defaults to true, like the CLI. */
  save?: boolean;
  /** `--staging`: waive the noindex and robots.txt caps, crawl past robots.txt */
  staging?: boolean;
  /** `--refresh`: check every external link again instead of using the cache */
  refresh?: boolean;
  /** `--ignore-crawl-delay`: do not wait out the site's robots.txt Crawl-delay */
  ignoreCrawlDelay?: boolean;
  /** `--max-duration`: stop requesting pages after this many seconds */
  maxDuration?: number;
  /** `--no-check-sitemap-urls`: false skips a crawl's checks of sitemap URLs it did not reach */
  checkSitemapUrls?: boolean;
  /** `--no-crawl-sitemap-urls`: false checks sitemap URLs no link led to instead of auditing them */
  crawlSitemapUrls?: boolean;
  /** `--include-subdomains`: crawl every host under the URL's domain */
  includeSubdomains?: boolean;
  /** `--hosts`: hosts to crawl besides */
  hosts?: string[];
  /** `--exclude-hosts`: hosts to leave out */
  excludeHosts?: string[];
  /** `--max-pages-per-host`: 0 is no limit of its own */
  maxPagesPerHost?: number;
  /** `--phone-layout`: lay a rendered crawl's pages out at a phone's width too */
  phoneLayout?: boolean;
}

/** The same request after validation, safe to hand to the engine */
export interface NormalizedRunArgs extends AuditRunOptions {
  url: string;
  save: boolean;
  staging: boolean;
  refresh: boolean;
  ignoreCrawlDelay: boolean;
  /** Seconds; null means the session's own limit */
  maxDuration: number | null;
}

export type RunStatus = 'idle' | 'running' | 'complete' | 'error' | 'cancelled';

/** Where a running audit currently is */
export type RunPhase = 'starting' | 'crawling' | 'auditing' | 'saving' | 'done';

/** A category as the live view shows it: latest result, plus how many pages contributed */
export interface CategoryProgress {
  categoryId: string;
  categoryName: string;
  score: number;
  passCount: number;
  warnCount: number;
  failCount: number;
  notMeasuredCount: number;
  /** Pages this category has been scored on so far */
  pages: number;
}

export interface RunError {
  code: AuditErrorCode;
  message: string;
  hint?: string;
  /** What a program can read instead of the message, such as a bad certificate's dates */
  details?: Record<string, unknown>;
}

/**
 * Everything a client needs to render the run, and nothing that grows without
 * bound: categories are keyed by id rather than appended per page, and only
 * the most recent rule results are kept.
 */
export interface RunState {
  status: RunStatus;
  /** Identifies this run to clients; not the stored audit id */
  runId: string | null;
  url: string | null;
  args: NormalizedRunArgs | null;
  phase: RunPhase;
  startedAt: string | null;
  finishedAt: string | null;
  /** Crawl discovery, before scoring starts */
  crawl: {
    crawled: number;
    total: number;
    discovered: number;
    maxPages: number;
    currentUrl: string;
    done: boolean;
  } | null;
  /** The crawled pages by the status they answered first; they add up to `crawl.crawled`. Null for one page, and until a page has answered */
  byStatus: StatusCounts | null;
  /** Page scoring */
  pages: { completed: number; total: number; currentUrl: string | null };
  /**
   * When the first page finished scoring.
   *
   * A projection measured from `startedAt` would fold in the crawl and the
   * browser launch, both of which are one-off costs, and would overstate the
   * remaining time for the whole run. Measuring from the first completed page
   * over the pages completed since gives the steady-state rate.
   *
   * Server-side because SSE hands a late client a snapshot, not a history: a
   * browser that connects halfway through has no way to time what it missed.
   */
  firstPageAt: string | null;
  /**
   * When the most recent page finished.
   *
   * The rate has to be measured over completed work only. Dividing by `now`
   * instead inflates it for as long as the current page is in flight, so the
   * projection counts *up* between completions — 76 seconds remaining becoming
   * 127 while nothing was wrong. A countdown that grows is worse than none.
   */
  lastPageAt: string | null;
  categories: CategoryProgress[];
  recentRules: Array<{ ruleId: string; ruleName: string; /** What the issue is called, when it is one */ issueName?: string; status: RuleResult['status']; message: string }>;
  /** The last issues found, newest last: `recentRules` holds mostly passes. `advisory` marks one that is not scored */
  recentProblems: Array<{ ruleId: string; ruleName: string; issueName?: string; status: 'fail' | 'warn'; message: string; pageUrl: string | null; advisory?: true }>;
  /**
   * What a long, quiet phase is doing: "Checking 312 external links",
   * "Waiting on example.com, 12 s". Null when the progress bar says enough.
   */
  activity: string | null;
  /**
   * The status checks a crawl runs after its pages (other linked forms,
   * sitemap URLs it did not reach), while they run; absent otherwise
   */
  checks?: StatusCheckProgress;
  /** How far the checks of links and images are, while they run, and every host they wait for; absent otherwise */
  linkChecks?: LinkCheckProgress;
  /**
   * A host that answered "slow down", and when the crawl asks it again. Absent
   * when no host did; past `until` the wait is over, whether or not a page has
   * come since. While links and images are checked it is the host most of them
   * wait for, and the reason can also be that it does not answer, or is asked
   * at a slow pace; `until` is then the time of the reading.
   */
  waiting?: Omit<HostWait, 'until'> & { until: string };
  /** The pause between requests that robots.txt asks for, when the crawl honours one, and what it comes to */
  crawlDelay?: { host: string; delayMs: number; projectedMs: number; /** The status checks counted in it, in words */ checks: string };
  /**
   * Set once the finished audit has been stored. On a cancelled or failed
   * crawl it is the interrupted audit holding the pages scored until then.
   */
  auditId: string | null;
  /** The stored audit a crawl is being written to while it runs, so a list of audits can tell which one is this run */
  storedAs?: string;
  /** Set on a cancelled or failed crawl that `resume(auditId)` can continue */
  resumable?: boolean;
  /** The finished audit's score, so a run that was not stored still shows one */
  overallScore: number | null;
  /** Why a finished audit could not be stored; null when it was, or was not meant to be */
  saveError: string | null;
  error: RunError | null;
}

/** What this build can actually do, so a UI does not offer what will not work */
export interface Capabilities {
  /** A browser render is available (Core Web Vitals, rendered DOM) */
  browserRender: boolean;
  /** Rendering a second time at a mobile viewport */
  mobileParity: boolean;
  /** Driving a synthetic interaction so INP can be measured */
  simulateInteraction: boolean;
  /** Finished audits can be stored */
  persistence: boolean;
  /** The render reads each image's displayed size (images-oversized-delivery) */
  imageSizing: boolean;
  /** The render runs the accessibility engine */
  accessibilityEngine: boolean;
  /** The render collects JavaScript and CSS coverage (needs the DevTools protocol) */
  codeCoverage: boolean;
  /** A crawl's rendered pages can also be laid out at a phone's width */
  phoneLayout: boolean;
}

export const DEFAULT_CAPABILITIES: Capabilities = {
  browserRender: true,
  mobileParity: true,
  simulateInteraction: true,
  persistence: true,
  imageSizing: true,
  accessibilityEngine: true,
  codeCoverage: true,
  phoneLayout: true,
};

/** What a project's configuration gives a run */
export interface ProjectRun {
  engine: Pick<
    AuditorOptions,
    | 'renderTimeoutMs'
    | 'respectRobots'
    | 'urlFilter'
    | 'enableRules'
    | 'disableRules'
    | 'ruleOptions'
    | 'delayMs'
    | 'perHostDelayMs'
    | 'perHostConcurrency'
    | 'respectCrawlDelay'
    | 'maxRetryAfterMs'
    | 'externalLinks'
    | 'custom'
  >;
  ruleOverrides: Record<string, RuleOverride>;
  userAgent: string;
  /** For what the run does not say itself; bounded like a request's */
  defaults: Partial<AuditRunArgs>;
  used: ConfigUsed;
}

export interface AuditSessionOptions {
  /** Which surface this session belongs to; recorded on stored audits */
  source: AuditSource;
  /** What this build can do. The defaults describe the Playwright engine. */
  capabilities?: Partial<Capabilities>;
  /** Extra engine options, e.g. Electron's own browser fetcher */
  auditorOptions?: Pick<
    AuditorOptions,
    | 'browserFetcher'
    | 'respectRobots'
    | 'network'
    | 'enableRules'
    | 'disableRules'
    | 'ruleOptions'
    | 'perHostConcurrency'
    | 'respectCrawlDelay'
    | 'checkSitemapUrls'
    | 'crawlSitemapUrls'
    | 'includeSubdomains'
    | 'hosts'
    | 'excludeHosts'
    | 'maxPagesPerHost'
    | 'phoneLayout'
    | 'maxRetryAfterMs'
    | 'maxDurationMs'
    | 'renderTimeoutMs'
    | 'externalLinks'
    | 'custom'
    | 'urlFilter'
    | 'delayMs'
    | 'perHostDelayMs'
    | 'robotsSnapshot'
  >;
  /** `[rules.override]`: re-ranks findings before the result is summarized or stored */
  ruleOverrides?: Record<string, RuleOverride>;
  /**
   * The project's configuration, read when a run starts; null when it says
   * nothing. It comes after what the run asks for and never sets the network
   * policy. A throw refuses the run. A resumed crawl keeps its own settings.
   */
  project?: () => ProjectRun | null;
  /**
   * How page HTML is kept, asked for when a run starts. Defaults to `[storage]`
   * of the config the process sees (see `config/storage-policy.ts`).
   */
  htmlPolicy?: () => HtmlPolicy;
  /** Injectable for tests */
  createAuditor?: (options: AuditorOptions) => Auditor;
  /**
   * Stores a finished run instead of the audits database. A run stored this
   * way is stored at its end only; otherwise a crawl's pages are stored as
   * they are scored.
   */
  saveAudit?: typeof saveAuditToDatabase;
  /** Injectable for tests */
  now?: () => Date;
}

function clamp(value: number | undefined, limits: { min: number; max: number; fallback: number }): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return limits.fallback;
  return Math.min(limits.max, Math.max(limits.min, Math.trunc(value)));
}

/** @throws Error naming the entry that is not a host */
function hostList(option: string, entries: string[] | undefined): string[] {
  const hosts = (entries ?? []).map((entry) => entry.trim()).filter(Boolean);
  for (const host of hosts) {
    const problem = hostPatternProblem(host);
    if (problem) throw new Error(`${option}: "${host}" ${problem}`);
  }
  return hosts;
}

/** The ids among these that name no category of this build */
export const unknownCategories = (ids: readonly string[]): string[] => ids.filter((id) => !getCategoryIds().includes(id));

export const unknownCategoriesMessage = (ids: readonly string[]): string =>
  `Unknown ${ids.length === 1 ? 'category' : 'categories'}: ${ids.map((id) => `"${id}"`).join(', ')}. Valid: ${getCategoryIds().join(', ')}`;

/**
 * Validate and bound a run request.
 *
 * The dashboard accepts these over HTTP, so nothing here may be trusted: the
 * URL must be http(s) and the numbers are clamped. An unknown category id is
 * refused: dropped, a request for one mistyped category audited all of them.
 *
 * @throws Error when the URL is missing or not an http(s) URL, or a category is unknown
 */
export function normalizeRunArgs(args: AuditRunArgs, capabilities: Capabilities): NormalizedRunArgs {
  let parsed: URL;
  try {
    parsed = new URL(args.url);
  } catch {
    throw new Error(`Not a valid URL: ${args.url}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Cannot audit a ${parsed.protocol} URL: only http and https are supported`);
  }
  // Before the URL becomes the run's state, which every client is sent
  refuseCredentialedUrl(parsed.href);

  const requested = args.categories ?? [];
  const unknown = unknownCategories(requested);
  if (unknown.length > 0) throw new Error(unknownCategoriesMessage(unknown));

  // The render is opt-in, as on the CLI: leaving measureCwv out means no
  // browser. Requests this build cannot serve are dropped before resolving, so
  // they cannot start a render on their own.
  const render = resolveBrowserRender({
    cwv: args.measureCwv,
    mobile: args.mobile === true && capabilities.mobileParity,
    simulateInteraction: args.simulateInteraction === true && capabilities.simulateInteraction,
  });
  const measureCwv = render.measureCwv && capabilities.browserRender;

  const hosts = hostList('hosts', args.hosts);
  const excludeHosts = hostList('excludeHosts', args.excludeHosts);
  const wide = args.crawl === true && (args.includeSubdomains === true || hosts.length > 0);
  const maxPagesPerHost = clamp(args.maxPagesPerHost, RUN_LIMITS.maxPagesPerHost);

  return {
    url: parsed.href,
    crawl: args.crawl === true,
    maxPages: clamp(args.maxPages, RUN_LIMITS.maxPages),
    concurrency: clamp(args.concurrency, RUN_LIMITS.concurrency),
    timeout: clamp(args.timeout, RUN_LIMITS.timeout),
    measureCwv,
    mobile: render.mobile && measureCwv,
    simulateInteraction: render.simulateInteraction && measureCwv,
    categories: [...new Set(requested)],
    save: (args.save ?? true) && capabilities.persistence,
    staging: args.staging === true,
    refresh: args.refresh === true,
    ignoreCrawlDelay: args.ignoreCrawlDelay === true,
    maxDuration: args.maxDuration === undefined ? null : clamp(args.maxDuration, RUN_LIMITS.maxDuration) || null,
    // Only a crawl checks sitemap URLs; only an explicit false turns that off
    ...(args.crawl === true && args.checkSitemapUrls === false && { checkSitemapUrls: false }),
    ...(args.crawl === true && args.crawlSitemapUrls === false && { crawlSitemapUrls: false }),
    // What a crawl covers besides the start host: recorded only when asked for
    ...(args.crawl === true && args.includeSubdomains === true && { includeSubdomains: true }),
    ...(args.crawl === true && hosts.length > 0 && { hosts }),
    ...(wide && excludeHosts.length > 0 && { excludeHosts }),
    ...(wide && maxPagesPerHost > 0 && { maxPagesPerHost }),
    ...(args.crawl === true && args.phoneLayout === true && measureCwv && capabilities.phoneLayout && { phoneLayout: true }),
  };
}

const IDLE_STATE: RunState = {
  status: 'idle',
  runId: null,
  url: null,
  args: null,
  phase: 'starting',
  startedAt: null,
  finishedAt: null,
  crawl: null,
  byStatus: null,
  pages: { completed: 0, total: 0, currentUrl: null },
  firstPageAt: null,
  lastPageAt: null,
  categories: [],
  recentRules: [],
  recentProblems: [],
  activity: null,
  auditId: null,
  overallScore: null,
  saveError: null,
  error: null,
};

/** What a finished run hands back */
export interface RunOutcome {
  runId: string;
  result: AuditResult;
  ruleMetadata: Record<string, RuleMetadata>;
  saved: SavedAudit | null;
  /** Set when the audit finished but could not be stored */
  saveError?: string;
}

/** How a run is carried out, settled before it starts */
interface RunPlan {
  engine: AuditorOptions;
  save: SaveAuditOptions & { run: AuditRunOptions };
  ruleOverrides?: Record<string, RuleOverride> | undefined;
  /** What the project's configuration has the run call itself; empty is the default */
  userAgent?: string;
  /** The crawl this run continues, and what it was started with */
  interrupted?: InterruptedCrawl;
  settings?: RunSettings;
}

export class AuditSession {
  private state: RunState = IDLE_STATE;
  private listeners = new Set<(state: RunState) => void>();
  private controller: AbortController | null = null;
  private running: Promise<RunOutcome> | null = null;
  private lastOutcome: RunOutcome | null = null;
  /** When the retained outcome stops being available */
  private retainedUntil = 0;
  /** What the retained run is stored with, so a save retry records the same thing */
  private retainedSave: RunPlan['save'] | null = null;
  /** The retained run's page records, stored with it by a save retry */
  private retainedPages: PageRecord[] = [];
  private retainedSite: ReturnType<Auditor['getSiteFiles']>;
  /** What stored the retained run's pages; a save retry finishes its audit */
  private retainedWriter: AuditWriter | undefined;
  private retainedJournal: RunJournal | null = null;
  private retainedHtml: PageHtml | undefined;
  private retainedLinks: AuditLinks | undefined;
  private retainedFiles: AuditFiles | undefined;

  readonly capabilities: Capabilities;
  private readonly options: Required<Pick<AuditSessionOptions, 'source'>> & AuditSessionOptions;

  constructor(options: AuditSessionOptions) {
    this.options = options;
    this.capabilities = { ...DEFAULT_CAPABILITIES, ...options.capabilities };
  }

  /** The current state; always safe to render */
  getState(): RunState {
    return this.state;
  }

  /**
   * The most recent finished run, for clients that arrive after it ended.
   *
   * Expires, so a dashboard left open overnight is not holding a 1,000-page
   * result in memory.
   */
  getLastOutcome(): RunOutcome | null {
    if (this.lastOutcome && this.now().getTime() > this.retainedUntil) {
      this.lastOutcome = null;
      this.retainedSave = null;
      this.dropRetainedPages();
    }
    return this.lastOutcome;
  }

  /**
   * A run by id: the one in progress, or the retained finished one.
   *
   * @returns Its state, or null when that run is not the one being retained
   */
  getRun(runId: string): RunState | null {
    if (this.state.runId === runId) return this.state;
    return null;
  }

  /** The aggregated result of a retained run, for a client that has to render it */
  getResult(runId: string): RunOutcome | null {
    const outcome = this.getLastOutcome();
    return outcome && outcome.runId === runId ? outcome : null;
  }

  /**
   * Store a finished run that could not be saved the first time.
   *
   * The Retry save action: same result, same provenance, so a transient
   * failure (a locked database, a full disk since cleared) does not cost the
   * user the audit they just waited for.
   *
   * @returns The stored audit, or null when there is nothing retained to save
   * @throws Whatever the save failed with, so the caller can show it
   */
  persist(runId: string): SavedAudit | null {
    const outcome = this.getResult(runId);
    if (!outcome || outcome.saved || !this.retainedSave) return null;

    const save = this.options.saveAudit ?? saveAuditToDatabase;
    const pages = this.retainedPages;
    const site = this.retainedSite;
    const pageHtml = this.retainedHtml;
    const links = this.retainedLinks;
    const files = this.retainedFiles;
    const saved = this.retainedWriter
      ? this.retainedWriter.complete(outcome.result, { pages, site })
      : save(outcome.result, { ...this.retainedSave, pages, site, pageHtml, links, files });
    this.retainedJournal?.remove();
    this.retainedJournal = null;

    outcome.saved = saved;
    delete outcome.saveError;
    if (this.state.runId === runId) {
      this.patch({ auditId: saved.auditId, saveError: null });
    }
    return saved;
  }

  /** A run that was never saved whole keeps its pages as an interrupted audit */
  private dropRetainedPages(): void {
    this.retainedWriter?.interrupt();
    this.retainedWriter = undefined;
    this.retainedJournal?.close();
    this.retainedJournal = null;
    this.retainedPages = [];
    this.retainedSite = undefined;
    this.retainedHtml = undefined;
    this.retainedLinks = undefined;
    this.retainedFiles = undefined;
  }

  /** The engine options of a run asked for here: the host's, with the run's own choices over them */
  private engineOptions(args: NormalizedRunArgs, project: ProjectRun | null): AuditorOptions {
    const host = { ...project?.engine, ...this.options.auditorOptions };
    return {
      // A session run is unattended once started: without a limit, a site
      // with a 10 s Crawl-delay or a host that rate-limits every page holds
      // the run slot for hours. An hour, unless the caller says otherwise.
      maxDurationMs: SESSION_MAX_DURATION_MS,
      ...host,
      staging: args.staging,
      ...(args.maxDuration !== null && { maxDurationMs: args.maxDuration * 1000 }),
      ...(args.ignoreCrawlDelay && { respectCrawlDelay: false }),
      ...(args.checkSitemapUrls === false && { checkSitemapUrls: false }),
      ...(args.crawlSitemapUrls === false && { crawlSitemapUrls: false }),
      ...(args.includeSubdomains && { includeSubdomains: true }),
      ...(args.hosts && { hosts: args.hosts }),
      ...(args.excludeHosts && { excludeHosts: args.excludeHosts }),
      ...(args.maxPagesPerHost && { maxPagesPerHost: args.maxPagesPerHost }),
      ...(args.phoneLayout && { phoneLayout: true }),
      perHostConcurrency: host.perHostConcurrency ?? getDefaultConfig().crawler.per_host_concurrency,
      ...(args.refresh && { externalLinks: { ...host.externalLinks, refresh: true } }),
      categories: args.categories,
      timeout: args.timeout,
      measureCwv: args.measureCwv,
      mobileParity: args.mobile,
      simulateInteraction: args.simulateInteraction,
    };
  }

  private htmlPolicy(): HtmlPolicy {
    return (this.options.htmlPolicy ?? configuredHtmlPolicy)();
  }

  private planOf(args: NormalizedRunArgs, project: ProjectRun | null): RunPlan {
    const engine = this.engineOptions(args, project);
    return {
      engine,
      save: {
        source: this.options.source,
        run: { ...runProfileOf(engine, args), ...(project && { config: project.used }) },
        html: this.htmlPolicy(),
      },
      ruleOverrides: this.options.ruleOverrides ?? project?.ruleOverrides,
      ...(project && { userAgent: project.userAgent }),
    };
  }

  isRunning(): boolean {
    return this.running !== null;
  }

  /**
   * Watch the run. The current state arrives immediately, so a client that
   * connects mid-run needs no replay.
   *
   * @returns Unsubscribe
   */
  subscribe(listener: (state: RunState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Start a run.
   *
   * The slot is taken synchronously: by the time this returns, a second
   * caller in the same tick already sees the session as busy.
   *
   * @throws Error when a run is already in progress or the request is invalid
   */
  start(args: AuditRunArgs): Promise<RunOutcome> {
    if (this.running) {
      throw new Error('An audit is already running');
    }

    const project = this.options.project?.() ?? null;
    const asked = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined)) as unknown as AuditRunArgs;
    const normalized: NormalizedRunArgs = {
      ...normalizeRunArgs({ ...project?.defaults, ...asked }, this.capabilities),
      ...(project && { config: project.used }),
    };
    return this.begin(normalized, this.planOf(normalized, project));
  }

  /**
   * Continue an interrupted crawl, whichever surface started it, with the
   * settings it was started with: `audit --crawl --resume` from a button.
   * The pages it had are not requested again, and its audit keeps its id.
   *
   * @throws AuditError when it cannot be continued here; the hint says how else
   */
  resume(auditId: string): Promise<RunOutcome> {
    if (this.running) {
      throw new Error('An audit is already running');
    }
    const db = getAuditsDatabase();
    db.sweepInterrupted();
    const audit = db.getAudit(auditId);
    const interrupted = audit && openInterrupted(db, auditId);
    if (!audit || !interrupted) {
      throw new AuditError('run-not-found', `Audit ${auditId} has no interrupted crawl to resume.`, {
        hint: 'It has finished, is running, or stopped more than a week ago. Run the audit again to start over.',
      });
    }
    try {
      const settings = interrupted.journal.settings as RunSettings;
      const engine = auditorOptionsOf(settings);
      const can = this.capabilities;
      const missing = [
        engine.measureCwv && !can.browserRender && 'the browser render',
        engine.mobileParity && !can.mobileParity && 'the second render as a phone',
        engine.simulateInteraction && !can.simulateInteraction && 'the simulated interaction',
        engine.measureCwv && engine.phoneLayout && !can.phoneLayout && 'the phone layout',
      ].filter(Boolean);
      if (missing.length > 0) {
        throw new AuditError('config', `This crawl was started with ${missing.join(' and ')}, which this app cannot do.`, {
          hint: `Continue it from a terminal: ${resumeCommand(audit.startUrl)}`,
        });
      }
      const { config, flags } = settings;
      const args: NormalizedRunArgs = {
        url: audit.startUrl,
        maxPages: config.crawler.max_pages,
        concurrency: config.crawler.concurrency,
        crawl: true,
        timeout: config.crawler.timeout_ms,
        measureCwv: engine.measureCwv === true,
        mobile: engine.mobileParity === true,
        simulateInteraction: engine.simulateInteraction === true,
        categories: engine.categories ?? [],
        save: true,
        staging: engine.staging === true,
        refresh: false,
        ignoreCrawlDelay: flags.ignoreCrawlDelay === true,
        maxDuration: engine.maxDurationMs === undefined ? null : engine.maxDurationMs / 1000,
        ...(engine.checkSitemapUrls === false && { checkSitemapUrls: false }),
        ...(engine.crawlSitemapUrls === false && { crawlSitemapUrls: false }),
        ...(engine.includeSubdomains && { includeSubdomains: true }),
        ...(engine.hosts?.length && { hosts: engine.hosts }),
        ...(engine.excludeHosts?.length && { excludeHosts: engine.excludeHosts }),
        ...(engine.maxPagesPerHost && { maxPagesPerHost: engine.maxPagesPerHost }),
        ...(engine.phoneLayout && { phoneLayout: true }),
        ...(audit.run?.config && { config: audit.run.config }),
      };
      const html = this.htmlPolicy();
      // Kept only when the first run was to keep it as well
      html.save &&= flags.saveHtml !== false && config.storage?.save_html !== false;
      const host = this.options.auditorOptions;
      return this.begin(args, {
        engine: {
          ...engine,
          ...(host?.browserFetcher && { browserFetcher: host.browserFetcher }),
          ...(host?.network && { network: host.network }),
        },
        save: {
          source: this.options.source,
          // Whether the links were to be checked again is of the first start, and not of this one
          run: { ...runProfileOf(engine, args), refresh: audit.run?.refresh, ...(args.config && { config: args.config }) },
          html,
        },
        ruleOverrides: config.rules.override,
        interrupted,
        settings,
      });
    } catch (error) {
      interrupted.journal.close();
      throw error;
    }
  }

  /** Take the slot and start; synchronous up to the run's first await */
  private begin(normalized: NormalizedRunArgs, plan: RunPlan): Promise<RunOutcome> {
    // A new run replaces whatever was being retained.
    this.lastOutcome = null;
    this.retainedSave = null;
    this.dropRetainedPages();
    const runId = generateId();
    const controller = new AbortController();
    this.controller = controller;

    this.setState({
      ...IDLE_STATE,
      status: 'running',
      runId,
      url: normalized.url,
      args: normalized,
      phase: normalized.crawl ? 'crawling' : 'auditing',
      startedAt: this.now().toISOString(),
      crawl: normalized.crawl
        ? {
            crawled: 0,
            total: 0,
            discovered: 0,
            maxPages: normalized.maxPages,
            currentUrl: '',
            done: false,
          }
        : null,
      pages: { completed: 0, total: normalized.crawl ? 0 : 1, currentUrl: null },
      firstPageAt: null,
      lastPageAt: null,
    });

    // Assigned before any await, so the slot is held from here on.
    this.running = this.run(runId, normalized, plan, controller).finally(() => {
      this.running = null;
      this.controller = null;
    });
    return this.running;
  }

  /**
   * Cancel the run in progress. Safe to call when nothing is running.
   *
   * @returns True when a run was actually cancelled
   */
  cancel(): boolean {
    if (!this.controller || this.controller.signal.aborted) return false;
    this.controller.abort();
    return true;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private setState(next: RunState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  private patch(change: Partial<RunState>): void {
    this.setState({ ...this.state, ...change });
  }

  /** Other pages go on coming while one host waits, so a page alone does not end the wait */
  private waitIsOver(): Partial<RunState> {
    const { waiting } = this.state;
    if (!waiting || Date.parse(waiting.until) > this.now().getTime()) return {};
    // Nor does it leave its words behind
    return { waiting: undefined, ...(this.state.activity?.startsWith('Waiting on ') && { activity: null }) };
  }

  /** Fold one category result into the bounded per-category view */
  private recordCategory(categoryId: string, categoryName: string, result: CategoryResult): void {
    const categories = [...this.state.categories];
    const index = categories.findIndex((c) => c.categoryId === categoryId);
    const entry: CategoryProgress = {
      categoryId,
      categoryName,
      score: result.score,
      passCount: result.passCount,
      warnCount: result.warnCount,
      failCount: result.failCount,
      notMeasuredCount: result.notMeasuredCount ?? 0,
      pages: (categories[index]?.pages ?? 0) + 1,
    };
    // In crawl mode every category completes once per page. Replacing the
    // entry keeps the list at one row per category instead of one per page.
    if (index === -1) categories.push(entry);
    else categories[index] = entry;
    this.patch({ categories });
  }

  private async run(
    runId: string,
    args: NormalizedRunArgs,
    plan: RunPlan,
    controller: AbortController
  ): Promise<RunOutcome> {
    const makeAuditor = this.options.createAuditor ?? ((o: AuditorOptions) => new Auditor(o));
    const save = this.options.saveAudit ?? saveAuditToDatabase;

    let writer: AuditWriter | undefined;
    // Keeps the pages the crawl gets, so that one cut short can go on
    let journal: RunJournal | null = null;
    let resumed = false;
    const userAgent = getUserAgent();
    if (plan.userAgent !== undefined) setUserAgent(plan.userAgent);
    if (args.crawl && args.save && !this.options.saveAudit) {
      const { interrupted } = plan;
      const settings =
        plan.settings ??
        runSettingsOf(plan.engine, {
          maxPages: args.maxPages,
          concurrency: args.concurrency,
          saveHtml: plan.save.html?.save ?? true,
          ruleOverrides: plan.ruleOverrides,
        });
      try {
        ({ writer, journal, resumed } = storeCrawl(args.url, plan.save, settings, interrupted));
        if (writer) this.patch({ storedAs: writer.auditId });
      } catch {
        // The run goes on; the save at its end reports what is wrong
        journal = interrupted?.journal ?? null;
      }
      if (interrupted) {
        // As the CLI does before its run: the site saw this crawl under one name
        setUserAgent(settings.config.crawler.user_agent);
        const pages = resumed ? journal!.pages : 0;
        if (pages > 0) this.patch({ activity: `Continuing from the ${pages} ${pages === 1 ? 'page' : 'pages'} already fetched` });
      }
    }

    const auditor = makeAuditor({
      ...plan.engine,
      signal: controller.signal,
      ...(writer ? { recorder: writer } : { keepLinks: args.save }),
      ...(journal && { answers: journal, startedAt: journal.startedAt }),
      onCrawlProgress: (progress) => {
        this.patch({
          ...this.waitIsOver(),
          phase: progress.done ? 'auditing' : 'crawling',
          crawl: {
            crawled: progress.crawled,
            total: progress.total,
            discovered: progress.discovered,
            maxPages: progress.maxPages,
            currentUrl: progress.currentUrl,
            done: progress.done,
          },
          byStatus: progress.byStatus ?? null,
          ...(progress.done && {
            pages: { ...this.state.pages, total: progress.crawled },
          }),
        });
      },
      onCategoryComplete: (categoryId, categoryName, result) => {
        this.recordCategory(categoryId, categoryName, result);
      },
      onRuleComplete: (ruleId, ruleName, result) => {
        const problem = (result.status === 'fail' || result.status === 'warn') && !isNotMeasured(result);
        const named = { ruleId, ruleName, ...(problem && { issueName: nameOfResult(result, ruleName) }) };
        const recentRules = [
          ...this.state.recentRules,
          { ...named, status: result.status, message: result.message },
        ];
        this.patch({
          recentRules:
            recentRules.length > MAX_RECENT_RULES
              ? recentRules.slice(recentRules.length - MAX_RECENT_RULES)
              : recentRules,
          ...(problem && {
              recentProblems: [
                ...this.state.recentProblems.slice(1 - MAX_RECENT_PROBLEMS),
                {
                  ...named,
                  status: result.status as 'fail' | 'warn',
                  message: result.message,
                  pageUrl: typeof result.details?.['pageUrl'] === 'string' ? result.details['pageUrl'] : null,
                  ...(result.advisory && { advisory: true as const }),
                },
              ],
            }),
        });
      },
      // The phases where the bar stands still say what they are doing
      onExternalLinks: (count) => {
        this.patch({ ...this.waitIsOver(), activity: `Checking ${count} external link${count === 1 ? '' : 's'}` });
      },
      onWaiting: (waiting) => {
        this.patch({
          activity: `Waiting on ${waiting.host}, ${Math.ceil(waiting.waitMs / 1000)} s (it asked to slow down)`,
          waiting: {
            host: waiting.host,
            reason: waiting.reason,
            status: waiting.status,
            until: new Date(this.now().getTime() + waiting.waitMs).toISOString(),
          },
        });
      },
      onLinkChecks: (linkChecks) => {
        if (linkChecks.done) {
          this.patch({ activity: null, waiting: undefined, linkChecks: undefined });
          return;
        }
        const [wait] = linkChecks.waits;
        this.patch({
          activity: `Checking ${checkCounts(linkChecks)}${linkChecks.timeLeft ? `, ${aboutTime(linkChecks.timeLeft.ms)} left` : ''}`,
          waiting: wait && { ...wait, until: new Date(wait.until ?? this.now().getTime()).toISOString() },
          linkChecks,
        });
      },
      onStatusChecks: (checks) => {
        const what = checks.kind === 'sitemap-urls' ? 'sitemap URLs' : 'link forms';
        this.patch(
          checks.done
            ? { ...this.waitIsOver(), activity: null, checks: undefined }
            : { ...this.waitIsOver(), activity: `Checking ${what}: ${checks.checked} of ${checks.total}`, checks }
        );
      },
      onCrawlDelay: (notice) => {
        this.patch({
          activity:
            `${notice.host} asks for ${notice.delayMs / 1000} s between requests; this crawl may take up to ${Math.ceil(notice.projectedMs / 60000)} min` +
            (countedChecks(notice) ? `, with up to ${countedChecks(notice)}` : '') +
            '. Link, image and rule requests wait too, and come on top',
          crawlDelay: { host: notice.host, delayMs: notice.delayMs, projectedMs: notice.projectedMs, checks: countedChecks(notice) },
        });
      },
      onPageComplete: (pageUrl, pageNumber, totalPages) => {
        this.patch({
          ...this.waitIsOver(),
          activity: null,
          phase: 'auditing',
          pages: { completed: pageNumber, total: totalPages, currentUrl: stripUserinfo(pageUrl) },
          // First stamped once; last on every completion, so the rate is
          // measured between completions and not against a moving clock.
          lastPageAt: new Date().toISOString(),
          ...(this.state.firstPageAt === null && { firstPageAt: new Date().toISOString() }),
        });
      },
    });

    try {
      const result = args.crawl
        ? await auditor.auditWithCrawl(args.url, args.maxPages, args.concurrency)
        : await auditor.audit(args.url);
      if (plan.ruleOverrides) applyRuleOverrides(result, plan.ruleOverrides);

      const outcome: RunOutcome = {
        runId,
        result,
        ruleMetadata: buildRuleMetadata(
          result.categoryResults.flatMap((c) =>
            ruleTallies(c).map((r) => ({ ruleId: r.ruleId, ruleName: r.ruleId }))
          )
        ),
        saved: null,
      };

      const pages = auditor.getPageRecords?.() ?? [];
      const site = auditor.getSiteFiles?.();
      const pageHtml = args.crawl ? undefined : auditor.getPageHtml?.();
      const links = auditor.getPageLinks?.();
      const files = auditor.getPageFiles?.();
      if (args.save) {
        this.patch({ phase: 'saving' });
        try {
          outcome.saved = writer ? writer.complete(result, { pages, site }) : save(result, { ...plan.save, pages, site, pageHtml, links, files });
          journal?.remove();
        } catch (error) {
          // A finished audit is worth showing even when it could not be
          // stored; the client is told so it can offer to export instead.
          outcome.saveError = error instanceof Error ? error.message : String(error);
        }
      }

      this.lastOutcome = outcome;
      this.retainedSave = plan.save;
      this.retainedPages = pages;
      this.retainedSite = site;
      // Only a run whose save failed is saved again
      this.retainedHtml = outcome.saved ? undefined : pageHtml;
      this.retainedLinks = outcome.saved ? undefined : links;
      this.retainedFiles = outcome.saved ? undefined : files;
      this.retainedWriter = writer;
      this.retainedJournal = outcome.saved ? null : journal;
      this.retainedUntil = this.now().getTime() + RUN_RETENTION_MS;
      this.patch({
        status: 'complete',
        phase: 'done',
        finishedAt: this.now().toISOString(),
        auditId: outcome.saved?.auditId ?? null,
        overallScore: result.overallScore,
        saveError: outcome.saveError ?? null,
      });
      return outcome;
    } catch (error) {
      // The pages scored so far stay as an interrupted audit; clients are told which
      const auditId = writer?.interrupt(canContinue(journal, error)) ?? null;
      const resumable = auditId !== null && canContinue(journal, error);
      if (auditId === null && !resumed) journal?.remove();
      else journal?.close();
      const finishedAt = this.now().toISOString();
      if (error instanceof AuditAbortedError || controller.signal.aborted) {
        this.patch({ status: 'cancelled', phase: 'done', finishedAt, auditId, ...(resumable && { resumable }) });
      } else {
        const audited = classifyError(error);
        this.patch({
          status: 'error',
          phase: 'done',
          finishedAt,
          auditId,
          ...(resumable && { resumable }),
          error: {
            code: audited.code,
            message: audited.message,
            ...(audited.hint && { hint: audited.hint }),
            ...(audited.details && { details: audited.details }),
          },
        });
      }
      throw error;
    } finally {
      if (plan.interrupted || plan.userAgent !== undefined) setUserAgent(userAgent);
    }
  }
}

/** Category display names, so a client need not carry its own copy */
export function categoryName(categoryId: string): string {
  return getCategoryById(categoryId)?.name ?? categoryId;
}
