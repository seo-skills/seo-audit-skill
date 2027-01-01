/**
 * What an audit returns: scores, counts per rule, findings, coverage, and how
 * it was measured.
 */
import type { AuditOrigin } from './audit-origin.js';
import type { BrokenInternalLinks, ExternalLinksExtras } from './link-checks.js';
import type { StoredResources } from './stored-resources.js';
import type { CustomResults } from './custom-results.js';
import type { RuleResult, RuleOverrideMark } from './rule.js';
import type { LinkScoreSummary, NotHtmlAnswer } from './site.js';

/**
 * Category definition for organizing audit rules
 */
export interface CategoryDefinition {
  /** Unique category identifier */
  id: string;
  /** Human-readable category name */
  name: string;
  /** Description of what this category audits */
  description: string;
  /** Weight as percentage (0-100) for scoring */
  weight: number;
}

/**
 * Why a run exits the way it does.
 *
 * Exit 1 means a gate failed: the score, a `fail_ci` rule, or a gated rule
 * that could not be evaluated. Exit 2 (usage, config or runtime) never gets
 * this far, so it has no gate.
 */
export interface AuditGate {
  /** The threshold the score was held to */
  failUnder: number;
  score: number;
  /** `fail_ci` rules that failed, with the pages they failed on */
  failedCiRules: Array<{ ruleId: string; pages: string[] }>;
  /** `fail_ci` rules that never produced a reading, so their gate could not pass */
  unevaluated: Array<{ ruleId: string; reason: string }>;
  /**
   * `fail_ci` rules that passed without a reading, with why: this run did not
   * ask for it (reason `not-requested`), or it could not be taken and
   * `[ci] unmeasured = "ignore"` says to pass. The run is not failed for
   * them, but they are named here and on stderr.
   */
  skipped: Array<{ ruleId: string; reason: string }>;
  /** The coverage gate, when one is set: percent of attempted pages measured */
  coverage?: { minCoverage: number; measured: number; attempted: number; percent: number; passed: boolean };
  /** `fail_ci` custom searches that failed, checked nothing, or were stopped by the regex time limit */
  failedCustomSearches?: Array<{ name: string; failing: number; checked: number; stopped: number }>;
  exitCode: 0 | 1;
  /** One line explaining a non-zero exit; absent when the run passes */
  reason?: string;
}

/**
 * Aggregated results for a category
 */
export interface CategoryResult {
  /** Category identifier */
  categoryId: string;
  /**
   * Calculated score for this category (0-100). Also 0 when none of its checks
   * took a reading: `hasCategoryScore()` tells the two apart.
   */
  score: number;
  /** Number of rules that passed */
  passCount: number;
  /** Number of rules that warned. Excludes checks that could not be measured. */
  warnCount: number;
  /** Number of rules that failed */
  failCount: number;
  /**
   * Number of checks that could not take a reading (weight 0), and so
   * contribute to neither the score nor the warning count. Optional because
   * audits stored before this field existed do not carry it.
   */
  notMeasuredCount?: number;
  /**
   * Results from advisory rules that took a reading. Counted here and not in
   * pass/warn/fail, because they do not count toward the score yet.
   */
  advisoryCount?: number;
  /**
   * How often each rule passed, warned, failed and took no reading: one entry
   * per rule that ran, over every page. The only record of what passed, since
   * `results` does not list it. Absent on a result built before schema 10,
   * whose `results` holds the passes too; read it through `ruleTallies()`
   * (`src/scoring/rule-tally.ts`), which counts them for such a result.
   */
  rules?: RuleTally[];
  /**
   * The fail, warn and not-measured results, page by page. A check that
   * passed is counted in `rules` and not listed here.
   */
  results: RuleResult[];
}

/** The metrics a page's results hold, by name */
export type PageMetricValues = Record<string, number>;

/** The numbers measured on one page, whether the checks that read them passed or not */
export interface PageMetrics {
  url: string;
  /** What became of the browser render, which says why a vital is missing: `off`, `done`, `time-limit`, `load-timeout`, `failed` or `skipped` */
  render: string | null;
  /** By metric name (`src/pages/page-metrics.ts`); a number that was not measured is not there */
  metrics: PageMetricValues;
}

/** One rule's outcome over every page it ran on */
export interface RuleTally {
  ruleId: string;
  /** The rule's weight where it took a reading; 0 when it took none */
  weight: number;
  passed: number;
  warned: number;
  failed: number;
  /** Pages where the rule took no reading */
  notMeasured: number;
  /** From an advisory rule: counted here, never in the score */
  advisory?: boolean;
  /** What `[rules.override]` changed about this rule */
  overridden?: RuleOverrideMark;
  /** What the rule said on the first page it passed on */
  passSample?: { pageUrl: string; message: string; details?: Record<string, unknown> };
  /** What it said on the next pages it passed on, up to four: what a rule's sample pages show */
  otherPasses?: Array<{ pageUrl: string; message: string }>;
}

/**
 * Complete audit result for a URL
 */
/** One entry in the rendered heading outline */
export interface SnapshotHeading {
  /** Heading level, 1-6 */
  level: number;
  /** Visible heading text */
  text: string;
}

/**
 * Page-level signals captured for reporting, independent of any rule result.
 *
 * Reporters need the title, social tags and heading outline to draw previews.
 * Reading them from rule `details` would couple the reporters to each rule's
 * internal shape, so they are captured once from the parsed document instead.
 */
export interface PageSnapshot {
  title?: string;
  description?: string;
  canonical?: string;
  og: {
    title?: string;
    description?: string;
    image?: string;
    siteName?: string;
    type?: string;
  };
  twitterCard?: string;
  /** Heading outline in document order */
  headings: SnapshotHeading[];
  metrics: {
    wordCount: number;
    internalLinks: number;
    externalLinks: number;
    images: number;
    /** Body text length as a percentage of total HTML length */
    textRatio: number;
  };
}

/**
 * Version of the shape `--format json` and the programmatic API emit.
 *
 * `renderJsonReport` is a bare `JSON.stringify` of `AuditResult`, so this type
 * *is* the public contract. Without a version a consumer cannot tell a 3.5.0
 * payload from a 3.6.0 one, and every semantic change below — a new status
 * value, a moved grade boundary, reordered findings — is a silent break.
 *
 * Bump on any change a consumer could notice. 1 is the shape shipped through
 * 3.5.0, so a payload with no `schemaVersion` should be read as 1.
 *
 * 3 added `gate` (why the run exits as it does), `warnings` and
 * `RuleResult.overridden`.
 * 4 added `RuleResult.reason` and `RuleResult.advisory`, and
 * `CategoryResult.advisoryCount`. A rule that crashes is now `not-measured`
 * with reason `rule-error`, not a `fail`.
 * 5 added `gate.skipped` and the not-measured reason `not-requested`.
 * 6 added `coverage.loops`, `coverage.robotsBlocked`,
 * `coverage.robotsBlockedSample`, `coverage.robotsTxtProblem`,
 * `coverage.formChecks`, `coverage.formChecksEligible`,
 * `coverage.sitemapEligible`, `coverage.sitemapChecked`,
 * `coverage.sitemapCap`, `coverage.sitemapNotChecked`,
 * `runOptions.checkSitemapUrls` and `coverage.finalUrls`, the error codes `redirect-loop`,
 * `too-many-redirects` and `credentials-in-url`, and a start-URL redirect warning. URLs in
 * `details.pageUrl` and the coverage fields carry no `user:password@`.
 * 7 added what a render measured inside the page, which reaches the result
 * through rule details only: `cwv-lcp` parts and element, `cwv-cls` largest
 * shift, and the measured readings of the LCP, phone-layout and axe group
 * rules. (`CoreWebVitals.lcpParts`, `lcpResourceUrl`, `lcpNode` and
 * `clsShift` carry them on the audit context; `AuditResult` has no `cwv`.)
 * 8 added what a render downloaded: `AssetInfo.transferBytes`, `decodedBytes`
 * and `protocol`, `extras.resources`, and the details of the rules that read
 * them.
 * 9 added `extras.crawl.stoppedByMemory` and `extras.crawl.phases`, and
 * `coverage.offHost` with `coverage.offHostSample`; a URL that redirected
 * off the crawled host is no longer counted in `coverage.pages`,
 * `attempted`, `measured` or `crawledPages`. It also added
 * `coverage.notRendered`, `coverage.renderTimeLimited` and
 * `coverage.notRenderedSample`.
 * 10 stopped listing passing checks: `categoryResults[].results` holds only
 * fail, warn and not-measured results. `categoryResults[].rules` is new: per
 * rule, the pages it passed, warned, failed and was not measured on, with
 * what it said on the first pages it passed on. `pageMetrics` is new: the
 * numbers measured on each page, passing or not. `--include-passed` lists the
 * passing checks again. `extras.crawl.phases` gained
 * `pageRules`, the time the per-page rules took while the crawl ran, and
 * `imageChecks`. `coverage.redirected`, `coverage.errorResponses`,
 * `coverage.errorPages`, `coverage.redirectedPages` and
 * `coverage.pageLimit` say what a crawl spent its `max_pages` on and what it
 * left out. `coverage.sitemapPages`, `coverage.hosts`, `coverage.outOfScope`
 * and `coverage.outOfScopeHosts` say how many pages came from the sitemap
 * alone, which hosts were crawled and which linked ones were not.
 * `interrupted` says what a stored crawl that was stopped did not run, and in
 * `waitingRules` which checks did not get to all of its pages.
 */
export const AUDIT_SCHEMA_VERSION = 10;

/**
 * The options an audit actually ran with.
 *
 * Lives here rather than in the storage layer because it belongs to the
 * result, not to how the result is persisted: two audits of the same site are
 * only comparable if they were measured the same way, and every surface needs
 * to be able to say so.
 */
export interface AuditRunOptions {
  crawl: boolean;
  maxPages: number;
  concurrency: number;
  measureCwv: boolean;
  mobile: boolean;
  simulateInteraction: boolean;
  categories: string[];
  /** Which scoring model produced the score. See SCORING_VERSION. */
  scoringVersion?: number;
  /** `rules.enable` patterns in force. Empty means every rule. */
  enableRules?: string[];
  /** `rules.disable` patterns in force. */
  disableRules?: string[];
  /**
   * Audited as a staging site: the noindex and robots.txt caps were waived
   * and a crawl ignored robots.txt. Recorded only when set, so an audit from
   * before the option existed reads as a production audit.
   */
  staging?: boolean;
  /**
   * `rule_options` values that differ from the rules' defaults, by rule id.
   * Recorded because a threshold change moves verdicts without the site
   * changing. Absent when every rule ran on its defaults.
   */
  ruleOptions?: Record<string, Record<string, unknown>>;
  timeout: number;
  /**
   * A crawl checked the status of sitemap URLs it did not reach
   * (`check_sitemap_urls`). Recorded for crawls only; absent reads as false,
   * which is what every crawl stored before the option existed did.
   */
  checkSitemapUrls?: boolean;
  /** A crawl fetched sitemap URLs no link led to as pages (`crawl_sitemap_urls`); absent reads as false */
  crawlSitemapUrls?: boolean;
  /** A crawl covered every host under the start host's domain; absent reads as false, like the four below */
  includeSubdomains?: boolean;
  /** Other hosts a crawl was told to cover (`crawler.hosts`) */
  hosts?: string[];
  /** Hosts a crawl of several was told to leave out */
  excludeHosts?: string[];
  /** Most pages one host of a crawl of several could take */
  maxPagesPerHost?: number;
  /** Rendered pages were also laid out at a phone's width (`phone_layout`) */
  phoneLayout?: boolean;
  // The next three are for starting the run again; Compare makes no difference of them.
  // Absent in an audit stored before they were recorded: not known, and not off.
  /** A crawl did not wait out the site's robots.txt Crawl-delay */
  ignoreCrawlDelay?: boolean;
  /** Seconds after which a crawl stopped asking for pages; null is no limit */
  maxDuration?: number | null;
  /** Every external link was checked again instead of read from the link cache */
  refresh?: boolean;
  /** The configuration in force, kept with a stored audit; absent when every setting was at its default */
  config?: ConfigUsed;
}

/** Which configuration a run used */
export interface ConfigUsed {
  /** The seomator.toml it read, the home directory shown as `~`; null when only settings files said something */
  file: string | null;
  /** Each setting that was not at its default, with a fingerprint of its value */
  settings: Record<string, string>;
}

/**
 * What an audit covered, and how `categoryResults` is shaped.
 *
 * The two shapes are not interchangeable and the reporter cannot tell them
 * apart by inspection. A live crawl keeps one result per rule per page, so a
 * per-page filter is exact. A stored audit is aggregated to one result per
 * rule carrying page counts and a capped sample, so a per-page filter can only
 * see the sampled pages: it silently omitted whole pages from its list and
 * returned almost nothing for the pages it did offer.
 */
export interface AuditCoverage {
  /** Every page URL the audit covered, in crawl order. */
  pages: string[];
  /**
   * `per-page` when `categoryResults` holds a result per rule per page
   * (passing checks counted, not listed).
   * `aggregated` when it holds one result per rule with page counts.
   */
  detail: 'per-page' | 'aggregated';
  /**
   * What a crawl could not measure. Set on crawls only; absent fields are 0.
   * `measured` of `attempted` is the "measured 4 of 5 pages" line.
   */
  attempted?: number;
  measured?: number;
  /** Pages the site was still rate-limiting after their retries */
  rateLimited?: number;
  /** Pages that could not be fetched for another reason */
  failed?: number;
  /** Queued pages never requested: a host was given up, or the time limit hit */
  notFetched?: number;
  /**
   * URLs of `measured` that were redirected to a page, and
   * URLs of `measured` whose last answer was a 4xx or 5xx (redirected there or
   * not). Each uses one of the crawl's `max_pages`, so a crawl limited to
   * 5,000 reads fewer pages than that when some of its URLs are these.
   */
  redirected?: number;
  errorResponses?: number;
  /**
   * The URLs `errorResponses` counts, in crawl order. Only the rules that
   * read the answer itself ran on them (`src/pages/error-pages.ts`).
   */
  errorPages?: string[];
  /** The first of `errorPages`, up to 50: what a stored audit keeps of them */
  errorPagesSample?: string[];
  /**
   * URLs where bot protection answered this audit in place of the site, with an
   * error or with 202 (`src/pages/bot-protection.ts`), and the first 50 of them, in
   * crawl order: fetched, but what the site serves there was not measured.
   */
  botProtected?: number;
  botProtectedSample?: string[];
  /**
   * URLs that only redirect: the page each leads to was crawled under another
   * address, which has its findings, so only the rules on the redirect itself
   * ran here (`src/pages/redirect-pages.ts`). In crawl order. A URL `redirected`
   * counts and this leaves out stands in for a page the crawl has no other
   * address of, and is judged as that page.
   */
  redirectedPages?: string[];
  /**
   * How many of `redirected` stand in for a page the crawl has under no other
   * address, and are judged as that page. Absent when none, and in an audit
   * stored before it was counted.
   */
  redirectsJudged?: number;
  /**
   * Set when the crawl stopped because it had requested `max_pages` URLs:
   * that limit, and how many URLs it had found by then and never requested.
   * There may be more behind those. Not a gap: the crawl did what it was
   * asked, so they are not in `attempted` or `notFetched`.
   */
  pageLimit?: { limit: number; notCrawled: number };
  /**
   * URLs that redirect in a loop: fetched, with no page to audit. Counted in
   * `attempted` and not in `measured`, as a page that failed to load is.
   */
  loops?: number;
  /**
   * Linked URLs of the site whose redirects left the crawl's host. The page
   * each lands on is another site's: it is not scored and its links are not
   * followed, and it is not counted in `pages`, `attempted` or `measured`.
   * Where each landed is in `finalUrls`.
   */
  offHost?: number;
  /** The first 50 of those, in crawl order */
  offHostSample?: string[];
  /**
   * Linked URLs of the site that answered with a file (JSON, a feed, plain
   * text, an image) and not an HTML page. Listed, not scored, and not counted
   * in `pages`, `attempted` or `measured`, though each used one of the
   * crawl's `max_pages`.
   */
  notHtml?: number;
  /** The first 50 of those, in crawl order */
  notHtmlSample?: NotHtmlAnswer[];
  /**
   * Images, scripts and stylesheets the pages use that were not asked for,
   * being past the limits of the checks, or on a host that stopped answering or kept refusing.
   * Not a gap in the pages.
   */
  filesNotAsked?: number;
  /** Of those, the ones on a host that stopped answering, or that kept answering HTTP 429 */
  filesHostStopped?: number;
  /** Images, scripts and stylesheets pages loaded past the resources a render records of each: not listed */
  filesNotListed?: number;
  /** Internal URLs found as links and not crawled because robots.txt disallows them */
  robotsBlocked?: number;
  /** The first 50 of those, in the order the crawl found them */
  robotsBlockedSample?: string[];
  /**
   * Other linked forms of audited pages (`/a` linked beside `/a/`) whose
   * first response was checked; at most `max_pages` a crawl.
   */
  formChecks?: number;
  /** How many such forms there were: `formChecks` of `formChecksEligible` */
  formChecksEligible?: number;
  /**
   * Sitemap URLs on the crawl's origin the crawl did not reach, allowed by
   * the URL patterns and robots.txt. Present when the crawl planned checks.
   */
  sitemapEligible?: number;
  /** How many of them were checked for their first response */
  sitemapChecked?: number;
  /** The most one crawl checks: the smaller of 500 and `max_pages` */
  sitemapCap?: number;
  /** Inside the cap, left unchecked by the time limit */
  sitemapNotChecked?: number;
  /**
   * How the robots.txt request ended, when it did not answer with the file
   * or a 4xx: the crawl then went ahead as if there were none.
   */
  robotsTxtProblem?: { url: string; problem: string };
  /**
   * The sitemaps that gave no answer, a 429 or a 5xx, on any crawled host:
   * pages only they list were not crawled. `problem` is `no answer` or
   * `HTTP 503`. The first 10.
   */
  sitemapProblems?: Array<{ url: string; problem: string }>;
  /** Sitemaps left unread because a crawl reads 10 files of sitemap indexes and 50,000 URLs a host: a limit of this program, no fault of the site */
  sitemapsNotRead?: number;
  /** Set when a host's sitemaps list more URLs than the crawl keeps: that limit. The URLs past it were dropped */
  sitemapUrlLimit?: number;
  /**
   * Pages whose HTML is a shell a script fills, scored without a render: what
   * their body holds was not read. Absent when none, when the pages were
   * rendered, and in an audit stored before it was counted.
   */
  shellPages?: number;
  /**
   * Pages whose browser render did not finish: scored from their HTML, with
   * every check that needs the render not measured. A single page whose
   * mobile render alone did not finish counts too.
   */
  notRendered?: number;
  /** How many of them were stopped at the render time limit */
  renderTimeLimited?: number;
  /** The first 50 of them, in crawl order, with what went wrong */
  notRenderedSample?: Array<{ url: string; problem: string }>;
  /**
   * Pages of `pages` no link leads to, crawled because the sitemap lists
   * them (or because such a page links to them); `sitemapEligible` counts
   * the listed URLs that were left. Absent when there are none.
   */
  sitemapPages?: number;
  /**
   * The hosts a crawl of more than one covered, most pages first: every host
   * requested, and those named in `crawler.hosts` that no page led to (0
   * pages). Absent when the crawl kept to its start host.
   */
  hosts?: Array<{
    /** With its port when that is not the scheme's own */
    host: string;
    /** URLs of `pages` that belong to it: served by it, or asked of it when nothing answered */
    pages: number;
    /** The Crawl-delay its robots.txt asked for, as applied */
    crawlDelayMs?: number;
    /** Its robots.txt could not be read: it was crawled as if there were none */
    robotsTxtProblem?: string;
    /** URLs found on it and not requested: it had used its `max_pages_per_host` */
    notCrawled?: number;
  }>;
  /** Hosts of the start host's domain that pages link to and the crawl did not cover, the first 20 by linking pages */
  outOfScope?: Array<{
    host: string;
    /** Crawled pages that link to it */
    pages: number;
    /** Links to it on those pages */
    links: number;
    /** Left out by `crawler.exclude_hosts` */
    excluded?: boolean;
  }>;
  /** How many such hosts there were */
  outOfScopeHosts?: number;
  /** Requested URL to the URL that served it, for pages that were redirected */
  finalUrls?: Record<string, string>;
}

/**
 * How a run ended. `completed-with-gaps` means it finished, but some pages
 * were rate-limited, failed or never fetched; the score covers the rest.
 */
export type CompletionState = 'completed' | 'completed-with-gaps';

/**
 * A page-level condition that holds the overall score at or below a ceiling,
 * whatever the categories average. See `src/scoring/score-caps.ts`.
 */
export interface ScoreCap {
  /** Stable identifier, e.g. `noindex`, for machines and tests */
  id: string;
  /** Highest overall score the page can show while the condition holds */
  ceiling: number;
  /** One sentence naming the condition, printed beside the score */
  reason: string;
  /** What lifts the cap, where the usual advice for its `id` does not fit the cause */
  fix?: string;
}

/** What a crawl that was stopped before its end did not do. The checks that need the whole site run last */
export interface InterruptedCrawl {
  /** Pages it had scored */
  pages: number;
  /** How many rules the run was asked for; null when the audit did not record it (one by an earlier version), so that how many did not run is not known either */
  rulesAsked: number | null;
  /** How many rules have a result: stored with every audit, so known for any */
  rulesRan?: number;
  /** With `rulesAsked` null only: that `skippedRules` is today's list, and its length no count of what was skipped then */
  skippedRulesNote?: string;
  /** Those of them that never ran, sorted. With `rulesAsked` null: the checks of today that need the whole site and have no result, of which the run may not have known every one */
  skippedRules: string[];
  /** Rules that answered for some of the pages only: on the others they wait for what the whole crawl knows. Absent when there are none */
  waitingRules?: Array<{ ruleId: string; /** Pages it has no answer for yet */ pages: number }>;
}

/** One check to fix, as {@link FixFirst} lists it */
export interface FixFirstEntry {
  ruleId: string;
  categoryId: string;
  /** Its worst: a rule that failed one page and warned on others is a `fail` */
  status: 'fail' | 'warn';
  /** Score points the audit gains when the rule passes on every page */
  points: number;
  /** Pages it failed or warned on, of the pages it was measured on */
  pages: number;
  measuredPages: number;
  fix: string;
}

/** What to fix first: the checks worth the most score points, in the dashboard's order */
export interface FixFirst {
  /** Checks that failed or warned and count toward the score; `fixes` has the first of them */
  total: number;
  /** What the score is short of 100, before any cap: the points of all of them, those the config hides included */
  missingPoints: number;
  /** Set while a cap holds the score */
  note?: string;
  fixes: FixFirstEntry[];
}

/** One condition that keeps a site, or its start page, from being crawled or indexed. The list of them is in `src/reporters/crawl-blockers.ts` */
export interface CrawlBlocker {
  /** `noindex`, `robots-disallowed`, `robots-txt-error`, `sitemap-not-found` or `sitemap-unreadable` */
  id: string;
  /** The rule that has more on it */
  ruleId: string;
  /** What the audit found */
  message: string;
  /** What a search engine does then */
  effect: string;
  fix: string;
}

export interface AuditResult {
  /** See {@link AUDIT_SCHEMA_VERSION}. Absent on payloads from 3.5.0 and earlier. */
  schemaVersion?: number;
  /**
   * How this audit was measured.
   *
   * Without it, a score is not comparable to another score. The CLI measures
   * Core Web Vitals by default and the desktop app does not, both write to the
   * same history, and `compare --fail-on-regression` could therefore fail a
   * build whose only change was which surface produced the baseline.
   *
   * Optional because audits stored before 3.6.0 do not carry it.
   */
  run?: AuditRunOptions;
  /** The numbers measured on each audited page, in crawl order. Absent on a stored audit and before schema 10. */
  pageMetrics?: PageMetrics[];
  /**
   * The stored audit behind this result, the version that ran it and the
   * commands that read more of it. Set by the commands and for a stored audit;
   * absent on a result straight from `Auditor`, and before 9.1.
   */
  origin?: AuditOrigin;
  /**
   * The broken internal links of the whole audit, read from its stored list of
   * links. Absent, which is not the same as none, when it has no such list.
   */
  brokenInternalLinks?: BrokenInternalLinks;
  /** What keeps the site from being crawled or indexed, whatever its points. Set in the JSON reports alone, and only when there is any */
  crawlBlockers?: CrawlBlocker[];
  /** Set in the JSON reports alone, which have no other list in this order */
  fixFirst?: FixFirst;
  /** URL that was audited */
  url: string;
  /** Overall score (0-100), after any {@link AuditResult.scoreCap} */
  overallScore: number;
  /**
   * Present when a page-level condition held `overallScore` below the
   * weighted average of the categories. Records the average and every cap
   * that lowered it, so no surface shows a capped score unexplained.
   *
   * A crawl is capped only by its start page, and only when search engines
   * cannot index it. Absent on stored audits, which do not persist it yet.
   */
  scoreCap?: {
    /** The weighted category average the caps overrode */
    uncappedScore: number;
    /** The caps below that average, lowest ceiling first */
    caps: ScoreCap[];
  };
  /**
   * Caps a staging audit waived: the noindex and robots.txt conditions that
   * would hold the score down in production. A reminder of what to lift at
   * launch; `overallScore` does not reflect them.
   */
  waivedCaps?: ScoreCap[];
  /** Results grouped by category */
  categoryResults: CategoryResult[];
  /** Timestamp of when the audit was performed */
  timestamp: string;
  /** Number of pages crawled (if crawl mode enabled) */
  crawledPages: number;
  /**
   * The pages covered and the shape of `categoryResults`.
   *
   * Optional: audits stored before 3.6.0 do not carry it, and a reader that
   * lacks it must not assume per-page detail.
   */
  coverage?: AuditCoverage;
  /**
   * Page-level signals for the report's previews and outline.
   *
   * Optional: crawl runs cover many pages and have no single page to snapshot,
   * and a stored audit predating this field has none.
   */
  page?: PageSnapshot;
  /** How the run ended; see {@link CompletionState} */
  completionState?: CompletionState;
  /** Set on a stored crawl that was stopped before its end; the score is of what it had done by then */
  interrupted?: InterruptedCrawl;
  /**
   * The CI verdict for this run: the score threshold, every `fail_ci` rule
   * that failed or could not be evaluated, and the exit code. Set by the
   * commands that exit on it (`audit`, `analyze`).
   */
  gate?: AuditGate;
  /**
   * Things the run did that a caller should know about but that are not
   * findings, such as a clamped argument. Also printed to stderr.
   */
  warnings?: string[];
  /**
   * Run-level data beyond the per-rule results, kept with a stored audit:
   * the `[rules.override]` marks, and the crawl-wide sections later steps
   * add. Null on an audit whose stored extras could not be read.
   */
  extras?: AuditExtras | null;
}

/**
 * An audit read back from storage. A crawl that was cut short before its first
 * page is stored too, so `--resume` can go on with it: no page was audited,
 * and there is no score to give.
 */
export type StoredAuditResult = Omit<AuditResult, 'overallScore'> & {
  /** null when no page was audited */
  overallScore: number | null;
  /** Set when no page was audited */
  noPages?: true;
};

/** Whether a stored audit has a score: true for every audit of at least one page */
export function hasScore(result: StoredAuditResult): result is AuditResult {
  return result.overallScore !== null;
}

/**
 * Run-level data stored with an audit. Each section is optional; an audit
 * stored before a section existed simply lacks it.
 */
export interface AuditExtras {
  /** `[rules.override]` marks by rule id, so a stored audit shows them */
  overrides?: Record<string, RuleOverrideMark>;
  /** Broken external link targets with the pages that link to each */
  externalLinks?: ExternalLinksExtras;
  /** Internal Link Score, 0 to 100, by the page's address as the crawl asked for it (crawls only) */
  linkScores?: Record<string, number>;
  /** The ten best-linked pages and the ten weakest indexable ones */
  linkScoreSummary?: LinkScoreSummary;
  /** Results of `[[custom.search]]` and `[[custom.extract]]` */
  custom?: CustomResults;
  /** What the render downloaded: totals, per-page totals and flagged files (render runs only) */
  resources?: StoredResources;
  /** A section that exceeded its size cap, replaced by this marker */
  [section: string]: unknown;
}

/**
 * CLI options from command line arguments
 */
export interface CLIOptions {
  /** URL to audit */
  url: string;
  /** Categories to include (empty = all) */
  categories: string[];
  /** Output as JSON */
  json: boolean;
  /** Enable crawling mode */
  crawl: boolean;
  /** Maximum pages to crawl */
  maxPages: number;
  /** Concurrent requests */
  concurrency: number;
  /** Request timeout in milliseconds */
  timeout: number;
}

/**
 * Result of a crawl operation
 */
export interface CrawlResult {
  /** URLs that were crawled */
  urls: string[];
  /** Audit results for each page */
  pageResults: AuditResult[];
}
