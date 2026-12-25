import type { AuditResult } from '../types.js';
import type { SeomatorConfig } from '../config/schema.js';
import type {
  AuditRunOptions,
  AuditSource,
  InsertCategoryInput,
  InsertResultInput,
  RuleResultStatus,
} from './types.js';
import { getAuditsDatabase, type AuditsDatabase } from './audits-db/index.js';
import { getCategoryById } from '../categories/index.js';
import { getRuleById } from '../rules/registry.js';
import { generateId } from './utils/hash.js';
import { getVersion } from '../version.js';
import { stripUserinfo } from '../crawler/url-filter.js';

/**
 * Writes a completed audit into the audits database.
 *
 * One transaction per audit: the audit row, its categories, every per-page
 * rule row, the completion stats and the comparison against the previous run
 * either all land or none do. A crash halfway leaves no half-written audit for
 * the dashboard to trip over.
 */

/** The domain an audit is filed under, used to group runs for comparison */
export function domainOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

// Kept here as well, where callers have always imported it from
export { stripUserinfo } from '../crawler/url-filter.js';

export interface SavedAudit {
  /** Human-facing audit id, e.g. 2026-08-31-a1b2c3 */
  auditId: string;
  /** Database row id */
  id: number;
  /** Domain the audit was filed under */
  domain: string;
  /** The audit this one was compared against, when there was one */
  previousAuditId: string | null;
}

export interface SaveAuditOptions {
  projectName?: string;
  config?: SeomatorConfig;
  /** Which surface ran the audit. Defaults to 'cli'. */
  source?: AuditSource;
  /** The options the audit ran with, stored so it can be re-run */
  run?: AuditRunOptions;
  /** Database to write to. Defaults to the global singleton. */
  db?: AuditsDatabase;
  /** How long to keep retrying when another process holds the write lock */
  retry?: BusyRetryOptions;
}

export interface BusyRetryOptions {
  /** Total attempts including the first. Default 20 (≈10 s at 500 ms). */
  attempts?: number;
  /** Pause between attempts in milliseconds. Default 500. */
  delayMs?: number;
  /** Injectable pause, for tests */
  sleep?: (ms: number) => void;
}

function isBusy(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'SQLITE_BUSY' || code === 'SQLITE_BUSY_SNAPSHOT' || code === 'SQLITE_LOCKED';
}

function blockingSleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Run a write, retrying while SQLite reports the file busy.
 *
 * `busy_timeout` is set to 500 ms on every connection; that covers a checkpoint
 * or a short write. A dashboard save that runs for seconds needs more, and
 * these retries give it up to ten seconds by default before the error reaches
 * the user.
 */
export function withBusyRetry<T>(fn: () => T, options: BusyRetryOptions = {}): T {
  const attempts = Math.max(1, options.attempts ?? 20);
  const delayMs = options.delayMs ?? 500;
  const sleep = options.sleep ?? blockingSleep;

  for (let attempt = 1; ; attempt++) {
    try {
      return fn();
    } catch (error) {
      if (!isBusy(error) || attempt >= attempts) throw error;
      sleep(delayMs);
    }
  }
}

/**
 * Persist an audit result and its per-rule detail.
 *
 * @param result - The completed audit
 * @param options - Provenance, project name, config and the database to use
 * @returns Identifiers for the stored audit
 */
export function saveAuditToDatabase(result: AuditResult, options: SaveAuditOptions = {}): SavedAudit {
  const db = options.db ?? getAuditsDatabase();
  const auditId = generateId();
  const startUrl = stripUserinfo(result.url);
  const domain = domainOf(startUrl);

  const categoryInputs: InsertCategoryInput[] = [];
  const resultInputs: InsertResultInput[] = [];
  let passedCount = 0;
  let warningCount = 0;
  let failedCount = 0;

  for (const category of result.categoryResults) {
    const definition = getCategoryById(category.categoryId);

    categoryInputs.push({
      categoryId: category.categoryId,
      categoryName: definition?.name ?? category.categoryId,
      score: category.score,
      weight: definition?.weight ?? 0,
      passCount: category.passCount,
      warnCount: category.warnCount,
      failCount: category.failCount,
    });

    passedCount += category.passCount;
    warningCount += category.warnCount;
    failedCount += category.failCount;

    for (const ruleResult of category.results) {
      const rule = getRuleById(ruleResult.ruleId);
      const pageUrl =
        typeof ruleResult.details?.pageUrl === 'string' ? ruleResult.details.pageUrl : result.url;

      resultInputs.push({
        categoryId: category.categoryId,
        ruleId: ruleResult.ruleId,
        ruleName: rule?.name ?? ruleResult.ruleId,
        pageUrl: stripUserinfo(pageUrl),
        status: ruleResult.status,
        score: ruleResult.score,
        message: ruleResult.message,
        weight: ruleResult.weight ?? 1,
        ...(ruleResult.details && { details: ruleResult.details }),
        ...(ruleResult.reason && { reason: ruleResult.reason }),
        ...(ruleResult.advisory && { advisory: true }),
      });
    }
  }

  const extras = buildStoredExtras(result);

  // The engine records how it measured (scoring version, rule filters) on the
  // result; callers add what they know, such as the configured page limit.
  // Storing only the caller's hand-built copy lost the scoring version on
  // every surface but `analyze`, so compare read a model change as a site
  // regression.
  const run = options.run ? { ...result.run, ...options.run } : result.run;

  const write = db.getDb().transaction((): SavedAudit => {
    const audit = db.createAudit({
      auditId,
      domain,
      startUrl,
      source: options.source ?? 'cli',
      engineVersion: getVersion(),
      ...(run && { run }),
      ...(extras && { extras }),
      ...(options.projectName && { projectName: options.projectName }),
      ...(options.config && { config: options.config }),
    });

    db.insertCategories(audit.id, categoryInputs);
    db.insertResults(audit.id, resultInputs);
    if (result.extras?.linkScores) db.insertLinkScores(audit.id, result.extras.linkScores);
    if (result.extras?.custom) db.insertCustomValues(audit.id, result.extras.custom.extractions);

    db.completeAudit(auditId, {
      overallScore: result.overallScore,
      totalRules: resultInputs.length,
      passedCount,
      warningCount,
      failedCount,
      pagesAudited: result.crawledPages,
    });

    const previous = db.getPreviousAudit(domain, auditId);
    if (previous) {
      db.recordComparison(audit.id, previous.id);
    }

    return { auditId, id: audit.id, domain, previousAuditId: previous?.auditId ?? null };
  });

  return withBusyRetry(() => write(), options.retry);
}

/** Most bytes one extras section may take; a larger one is stored as a marker */
export const MAX_EXTRAS_SECTION_BYTES = 1024 * 1024;

/**
 * The coverage notes a crawl adds to its counts: redirect loops, redirects
 * off the host, URLs robots.txt kept out, link forms checked, a robots.txt
 * that could not be read, pages whose render did not finish, and final URLs.
 * Every URL is stored without credentials.
 */
function storedCoverageDetail(coverage: AuditResult['coverage']): Record<string, unknown> | undefined {
  if (!coverage) return undefined;
  const detail: Record<string, unknown> = {};
  if (coverage.loops) detail['loops'] = coverage.loops;
  if (coverage.offHost) {
    detail['offHost'] = coverage.offHost;
    detail['offHostSample'] = (coverage.offHostSample ?? []).map(stripUserinfo);
  }
  if (coverage.robotsBlocked) {
    detail['robotsBlocked'] = coverage.robotsBlocked;
    detail['robotsBlockedSample'] = (coverage.robotsBlockedSample ?? []).map(stripUserinfo);
  }
  if (coverage.formChecksEligible) {
    detail['formChecks'] = coverage.formChecks ?? 0;
    detail['formChecksEligible'] = coverage.formChecksEligible;
  }
  if (coverage.sitemapEligible) {
    detail['sitemapEligible'] = coverage.sitemapEligible;
    detail['sitemapChecked'] = coverage.sitemapChecked ?? 0;
    detail['sitemapCap'] = coverage.sitemapCap ?? coverage.sitemapEligible;
    detail['sitemapNotChecked'] = coverage.sitemapNotChecked ?? 0;
  }
  if (coverage.notRendered) {
    detail['notRendered'] = coverage.notRendered;
    detail['renderTimeLimited'] = coverage.renderTimeLimited ?? 0;
    detail['notRenderedSample'] = (coverage.notRenderedSample ?? []).map(({ url, problem }) => ({ url: stripUserinfo(url), problem }));
  }
  if (coverage.robotsTxtProblem) {
    detail['robotsTxtProblem'] = { url: stripUserinfo(coverage.robotsTxtProblem.url), problem: coverage.robotsTxtProblem.problem };
  }
  if (coverage.finalUrls && Object.keys(coverage.finalUrls).length > 0) {
    detail['finalUrls'] = Object.fromEntries(
      Object.entries(coverage.finalUrls).map(([requested, served]) => [stripUserinfo(requested), stripUserinfo(served)])
    );
  }
  return Object.keys(detail).length > 0 ? detail : undefined;
}

/**
 * The run-level data stored beside an audit's results.
 *
 * The score cap and the staging waivers used to be lost on save, so history,
 * `seomator report` and the dashboard showed a capped score with no reason.
 * Each section is capped: one oversized section is stored as
 * `{ truncated: true, bytes }` instead of pushing the row past what a detail
 * view should read whole.
 */
export function buildStoredExtras(result: AuditResult): Record<string, unknown> | undefined {
  const sections: Record<string, unknown> = {};
  if (result.scoreCap) sections['scoreCap'] = result.scoreCap;
  if (result.waivedCaps) sections['waivedCaps'] = result.waivedCaps;
  // How a crawl ended and what it could not measure. Stored results are one
  // row per rule, so these counts are the only record of the gaps.
  if (result.completionState) {
    const { attempted, measured, rateLimited, failed, notFetched } = result.coverage ?? {};
    sections['completion'] = { state: result.completionState, attempted, measured, rateLimited, failed, notFetched };
  }
  // What the coverage line says beyond the page counts: loops, URLs robots.txt
  // kept out, a robots.txt that could not be read, and where pages were served
  // from. Every URL is stored without credentials.
  const coverageDetail = storedCoverageDetail(result.coverage);
  if (coverageDetail) sections['coverageDetail'] = coverageDetail;

  const overrides: Record<string, unknown> = {};
  for (const category of result.categoryResults) {
    for (const ruleResult of category.results) {
      if (ruleResult.overridden) overrides[ruleResult.ruleId] = ruleResult.overridden;
    }
  }
  if (Object.keys(overrides).length > 0) sections['overrides'] = overrides;

  for (const [key, value] of Object.entries(result.extras ?? {})) {
    // Link Scores have a table of their own; the summary stays here
    if (key === 'linkScores') continue;
    // Extracted values have a table of their own; counts stay here
    if (key === 'custom' && result.extras?.custom) {
      sections['custom'] = {
        searches: result.extras.custom.searches,
        extractions: result.extras.custom.extractions.map((e) => ({ name: e.name, pages: [], pageCount: e.pages.length })),
      };
      continue;
    }
    if (value !== undefined && !(key in sections)) sections[key] = value;
  }

  for (const [key, value] of Object.entries(sections)) {
    const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
    if (bytes > MAX_EXTRAS_SECTION_BYTES) sections[key] = { truncated: true, bytes };
  }
  return Object.keys(sections).length > 0 ? sections : undefined;
}
