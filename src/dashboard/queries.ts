/**
 * Read-side queries over the audits database, shaped for display.
 *
 * Every function takes the database explicitly so tests and the dashboard can
 * point them at any file. Nothing here writes.
 */

import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { AuditQueryOptions, AuditStatus, DbAudit, HydratedAudit } from '../storage/types.js';
import { toAuditSummary } from '../storage/audits-db/audits.js';
import { otherPasses, type DbAuditRule } from '../storage/audits-db/page-store.js';
import { resumablePages, resumeCommand } from '../storage/run-journal.js';
import type { ScoreTrendPoint } from '../storage/audits-db/comparisons.js';
import { auditStandings, kindTrends, trendKey } from '../storage/audits-db/audit-kinds.js';
import { categories as categoryDefinitions } from '../categories/index.js';
import { storedFacts } from './origin.js';
import { TODAYS_LIST } from '../reporters/interrupted.js';
import { askedRules } from '../audit/rule-selection.js';
import { SITE_ON_SOME_PAGES, SITE_RULES } from '../audit/site-rules.js';
import { getRuleById } from '../rules/registry.js';
import { PASSED_MESSAGE } from '../scoring/rule-tally.js';
import { REDIRECT_RULES } from '../pages/redirect-pages.js';
import { rulePriority } from '../rules/priority.js';
import { attachPoints } from '../rules/points.js';
import { getFixSuggestion } from '../reporters/fix-suggestions.js';
import type { AuditCoverage, AuditResult, CategoryResult, CompletionState, InterruptedCrawl, StoredAuditResult } from '../types.js';
import {
  scoreOf,
  toAuditSummaryDto,
  type AuditDetail,
  type AuditMetaDto,
  type AuditSummaryDto,
  type DomainSummary,
  type RuleMetadata,
  type RuleSummary,
  type ScoreTrendPointDto,
} from './contract.js';

/** Scores kept per domain for the overview sparkline */
export const SPARKLINE_POINTS = 10;

/** Scores kept per domain for the trend of one kind of audit */
export const TREND_POINTS = 7;

function toMeta(db: AuditsDatabase, audit: HydratedAudit): AuditMetaDto {
  const { crawl, change, scoringModelChanged, coverageDiffers } = auditStandings(db.getDb(), audit.domain).get(audit.id)!;
  return {
    id: audit.id,
    auditId: audit.auditId,
    domain: audit.domain,
    projectName: audit.projectName,
    startUrl: audit.startUrl,
    ...scoreOf(audit),
    pagesAudited: audit.pagesAudited,
    passedCount: audit.passedCount,
    warningCount: audit.warningCount,
    failedCount: audit.failedCount,
    startedAt: audit.startedAt.toISOString(),
    completedAt: audit.completedAt ? audit.completedAt.toISOString() : null,
    status: audit.status,
    source: audit.source,
    engineVersion: audit.engineVersion,
    crawl,
    change,
    scoringModelChanged,
    coverageDiffers,
    totalRules: audit.totalRules,
    run: audit.run,
  };
}

export function summaryOf(db: AuditsDatabase, audit: HydratedAudit): AuditSummaryDto {
  const meta = toMeta(db, audit);
  const { totalRules: _totalRules, run: _run, ...summary } = meta;
  return summary;
}

/**
 * List stored audits, newest first: the completed ones, unless `status` names
 * another state or 'all'. A running or interrupted audit has the scores of
 * part of a site, so a surface has to ask for it.
 */
export function listAudits(
  db: AuditsDatabase,
  options: Omit<AuditQueryOptions, 'status'> & { status?: AuditStatus | 'all' } = {}
): AuditSummaryDto[] {
  const { status = 'completed', ...rest } = options;
  if (status !== 'completed') db.sweepInterrupted();
  const audits = db.listAudits({ ...rest, ...(status !== 'all' && { status }) });
  const standings = auditStandings(db.getDb(), options.domain);
  return audits.map((audit) => toAuditSummaryDto(withPagesSoFar(db, audit), standings.get(audit.id)!));
}

/** How many audits there are, of every state: what a list cut to a slice is a slice of */
export function countAudits(db: AuditsDatabase, domain?: string): number {
  return db.getAuditCount(domain);
}

/** A crawl writes its page count at its end; until then it is the pages it has stored */
function withPagesSoFar<T extends { id: number; status: AuditStatus; pagesAudited: number }>(db: AuditsDatabase, audit: T): T {
  if (audit.status !== 'running') return audit;
  const pages = db.getDb().prepare('SELECT COUNT(*) FROM audit_pages WHERE audit_id = ?').pluck().get(audit.id) as number;
  return { ...audit, pagesAudited: pages };
}

/**
 * How an audit ended without auditing a page, as the start of a sentence;
 * null for one that has pages, and for one that is still running. Whatever
 * such an audit has nothing of, this is why: not its version, nor its options.
 */
export function endedWithoutPages(audit: Pick<HydratedAudit, 'status' | 'pagesAudited'>): string | null {
  if (audit.status === 'running' || audit.pagesAudited > 0) return null;
  if (audit.status === 'interrupted') return 'This audit was interrupted before any page was audited';
  return audit.status === 'failed' ? 'This audit failed before any page was audited' : 'No page was audited';
}

/** What to say about an audit that did not finish; null for one that did */
function unfinishedNotice(audit: HydratedAudit): string | null {
  const without = endedWithoutPages(audit);
  if (without) return `${without}, so ${audit.status === 'completed' ? 'this audit' : 'it'} has no score.`;
  const pages = `${audit.pagesAudited} ${audit.pagesAudited === 1 ? 'page' : 'pages'}`;
  if (audit.status === 'interrupted') {
    return `This audit was interrupted after ${pages}. Its scores cover those pages, without the checks that need the whole site.`;
  }
  if (audit.status === 'running') return 'This audit is still running: it has no scores yet, and its counts are still growing.';
  return null;
}

/** What an interrupted crawl was asked for and did not get to; null for any other audit, and for one of no page */
function interruptedCrawl(audit: HydratedAudit, stored: Array<{ ruleId: string; totalPages: number }>): InterruptedCrawl | null {
  if (audit.status !== 'interrupted' || audit.pagesAudited === 0) return null;
  const ran = new Set(stored.map((rule) => rule.ruleId));
  const recorded = audit.askedRules;
  // A rule that reads its page alone runs on each page as it comes. One without a result did not wait for the end: that version did not have it
  const asked = recorded ?? askedRules(audit.run).filter((id) => ran.has(id) || SITE_RULES.has(id));
  const waiting = stored
    .filter((rule) => SITE_ON_SOME_PAGES.has(rule.ruleId) && rule.totalPages < audit.pagesAudited)
    .map(({ ruleId, totalPages }) => ({ ruleId, pages: audit.pagesAudited - totalPages }))
    .sort((a, b) => a.ruleId.localeCompare(b.ruleId));
  return { pages: audit.pagesAudited, rulesAsked: recorded ? recorded.length : null, rulesRan: ran.size, ...(!recorded && { skippedRulesNote: TODAYS_LIST }), skippedRules: asked.filter((id) => !ran.has(id)).sort(), ...(waiting.length > 0 && { waitingRules: waiting }) };
}

/** How an interrupted crawl can go on, when the pages it fetched are still here */
function resumeOf(db: AuditsDatabase, audit: HydratedAudit): Pick<AuditDetail, 'resume'> {
  const pages = resumablePages(db, audit.auditId);
  return pages ? { resume: { pages, command: resumeCommand(audit.startUrl) } } : {};
}

/**
 * Resolve display metadata for a set of rule ids from the registry, falling
 * back to the name stored with the result for rules this build no longer has.
 */
export function buildRuleMetadata(
  rules: Iterable<{ ruleId: string; ruleName: string }>
): Record<string, RuleMetadata> {
  const metadata: Record<string, RuleMetadata> = {};
  for (const { ruleId, ruleName } of rules) {
    if (metadata[ruleId]) continue;
    const rule = getRuleById(ruleId);
    metadata[ruleId] = {
      name: rule?.name ?? ruleName,
      description: rule?.description ?? '',
      fix: getFixSuggestion(ruleId),
      ...(rule?.advisory && rule.informational && { informational: true }),
    };
  }
  return metadata;
}

/**
 * Rebuild a stored audit for display.
 *
 * The result has one `RuleSummary` per rule per category, computed in SQL, so
 * a 1,000-page crawl costs the same two queries as a single page. Category
 * scores and counts come from the stored category rows, which were written
 * from the live result, so they match what the run printed. Categories come
 * back in definition order, the way a live audit reports them.
 */
export function getAuditDetail(db: AuditsDatabase, auditId: string): AuditDetail | null {
  let audit = db.getAudit(auditId);
  // Its process may have died since the database was opened: only then does the
  // page say "interrupted" and offer to resume
  if (audit?.status === 'running' && db.sweepInterrupted() > 0) audit = db.getAudit(auditId);
  if (!audit) return null;
  audit = withPagesSoFar(db, audit);

  const storedCategories = db.getCategories(audit.id);
  const summaries = db.getRuleSummaries(audit.id);

  const byCategory = new Map<string, RuleSummary[]>();
  for (const s of summaries) {
    const entry: RuleSummary = {
      ruleId: s.ruleId,
      ruleName: s.ruleName,
      priority: rulePriority({
        ruleId: s.ruleId,
        categoryId: s.categoryId,
        status: s.status,
        affectedPages: s.affectedPages,
        failedPages: s.failedPages,
        measuredPages: s.measuredPages,
      }),
      // Said outright: the UI tests the status, and a not-measured rule read
      // as status "warn" showed as a warning and was listed as an issue
      status: s.notMeasured ? 'not-measured' : s.status,
      message: s.message,
      score: s.score,
      weight: s.notMeasured ? 0 : 1,
      ...(s.details && { details: s.details }),
      totalPages: s.totalPages,
      measuredPages: s.measuredPages,
      affectedPages: s.affectedPages,
      failedPages: s.failedPages,
      warnedPages: s.affectedPages - s.failedPages,
      notMeasured: s.notMeasured,
      samplePages: s.samplePages,
      ...(s.contrastPairs && { contrastPairs: s.contrastPairs }),
      ...(s.adviceDiffers && { adviceDiffers: s.adviceDiffers }),
      ...(s.advisory && { advisory: true }),
      ...(s.notMeasured && s.reason && { reason: s.reason as RuleSummary['reason'] }),
    };
    const list = byCategory.get(s.categoryId);
    if (list) list.push(entry);
    else byCategory.set(s.categoryId, [entry]);
  }

  const order = new Map(categoryDefinitions.map((c, i) => [c.id, i]));
  const ordered = [...storedCategories].sort(
    (a, b) => (order.get(a.categoryId) ?? Infinity) - (order.get(b.categoryId) ?? Infinity)
  );

  const categoryResults: CategoryResult[] = ordered.map((cat) => {
    const results = byCategory.get(cat.categoryId) ?? [];
    // Live audits count one entry per rule per page; unmeasured page rows are
    // what `notMeasuredCount` counted, so derive it the same way.
    const notMeasuredCount = results.reduce((n, r) => n + (r.totalPages - r.measuredPages), 0);
    return {
      categoryId: cat.categoryId,
      score: cat.score,
      passCount: cat.passCount,
      warnCount: cat.warnCount,
      failCount: cat.failCount,
      notMeasuredCount,
      results,
    };
  });

  // Stored results are one row per rule with page counts, not one row per rule
  // per page. Saying so lets the reporter render the coverage it can actually
  // support instead of a per-page filter that only sees sampled pages.
  const pages = db.getAuditPages(audit.id);

  // Caps and waivers come back from the stored extras, so a capped score is
  // never shown without its reason. Override marks go back on the results.
  const linkScores = db.getLinkScores(audit.id);
  let extras = Object.keys(linkScores).length > 0 ? { ...audit.extras, linkScores } : audit.extras;
  // Extracted values come back from their table into the stored summary
  const storedCustom = extras?.['custom'] as { searches: unknown[]; extractions: Array<{ name: string }> } | undefined;
  if (storedCustom) {
    const values = db.getCustomValues(audit.id);
    extras = {
      ...extras,
      custom: {
        searches: storedCustom.searches,
        extractions: storedCustom.extractions.map((e) => ({ name: e.name, pages: values.get(e.name) ?? [] })),
      },
    };
  }
  const overrides = (extras?.['overrides'] ?? {}) as Record<string, RuleSummary['overridden']>;
  for (const category of categoryResults) {
    for (const entry of category.results) {
      const mark = overrides[entry.ruleId];
      if (!mark) continue;
      entry.overridden = mark;
      const summary = entry as RuleSummary;
      if (mark.priority) {
        summary.priority = rulePriority({
          ruleId: summary.ruleId,
          categoryId: category.categoryId,
          status: summary.notMeasured ? 'not-measured' : summary.status,
          affectedPages: summary.affectedPages,
          ...(summary.failedPages !== undefined && { failedPages: summary.failedPages }),
          measuredPages: summary.measuredPages,
          override: mark.priority,
        });
      }
    }
  }
  attachPoints(categoryResults);
  // A crawl's gaps come back too, so it never reads as complete when it was not
  const completion = storedCompletion(extras?.['completion']);
  const coverageDetail = storedCoverageDetail(extras?.['coverageDetail']);
  if ((extras?.['coverageDetail'] as Record<string, unknown> | undefined)?.['finalUrlsInPages'] === true) {
    const rows = db
      .getDb()
      .prepare(
        `SELECT url, final_url FROM audit_pages
         WHERE audit_id = ? AND final_url IS NOT NULL AND final_url <> url AND state <> 'redirect-loop' ORDER BY position`
      )
      .raw()
      .all(audit.id) as Array<[string, string]>;
    if (rows.length > 0) coverageDetail.finalUrls = Object.fromEntries(rows);
  }

  const notice = unfinishedNotice(audit);
  const interrupted = interruptedCrawl(audit, summaries);

  const result: StoredAuditResult = {
    ...storedFacts(db, audit),
    url: audit.startUrl,
    ...scoreOf(audit),
    categoryResults,
    timestamp: audit.startedAt.toISOString(),
    crawledPages: audit.pagesAudited,
    coverage: { pages, detail: 'aggregated', ...completion?.counts, ...coverageDetail },
    ...(completion && { completionState: completion.state }),
    ...(interrupted && { interrupted }),
    ...(isCap(extras?.['scoreCap']) && { scoreCap: extras!['scoreCap'] as AuditResult['scoreCap'] }),
    ...(Array.isArray(extras?.['waivedCaps']) && { waivedCaps: extras!['waivedCaps'] as AuditResult['waivedCaps'] }),
    ...(extras && { extras }),
    ...(notice && { warnings: [notice] }),
  };

  return {
    audit: toMeta(db, audit),
    result,
    ruleMetadata: buildRuleMetadata([...summaries, ...(interrupted?.skippedRules ?? []).map((ruleId) => ({ ruleId, ruleName: ruleId }))]),
    categoryWeights: Object.fromEntries(categoryDefinitions.map((c) => [c.id, c.weight])),
    ...(audit.status === 'interrupted' && resumeOf(db, audit)),
  };
}

/**
 * Every page a rule ran on, for the "failed on 3 of 12 pages" drill-down.
 *
 * Paged by offset: the ordering is stable and the pages are small, so a cursor
 * would be ceremony.
 */
export function getRulePages(
  db: AuditsDatabase,
  auditId: string,
  ruleId: string,
  options: { limit?: number; offset?: number } = {}
): { total: number; pages: Array<{ pageUrl: string; status: string; score: number; message: string; notMeasured: boolean }> } | null {
  const audit = db.getAudit(auditId);
  if (!audit) return null;

  const raw = db.getDb();
  const window = [options.limit ?? 100, options.offset ?? 0];
  type Row = { page_url: string; status: string; score: number; message: string; weight: number | null };
  const answer = (total: number, rows: Row[]) => ({
    total,
    pages: rows.map((r) => ({
      pageUrl: r.page_url,
      status: r.status,
      score: r.score,
      message: r.message,
      notMeasured: r.weight === 0,
    })),
  });

  const rule = raw.prepare('SELECT * FROM audit_rules WHERE audit_id = ? AND rule_id = ?').get(audit.id, ruleId) as DbAuditRule | undefined;
  if (rule) {
    // A pass is counted, not stored: a scored page the rule has no finding on
    // passed it. When those pages do not add up to the count (a result saved
    // without its page list), only the page it is known to pass on is given.
    const ranOn = REDIRECT_RULES.has(ruleId) ? "p.state IN ('audited', 'redirect')" : "p.state = 'audited'";
    const passed = raw
      .prepare(
        `SELECT COUNT(*) FROM audit_pages p WHERE p.audit_id = ? AND ${ranOn}
           AND NOT EXISTS (SELECT 1 FROM audit_findings f WHERE f.page_id = p.id AND f.rule_ref = ?)`
      )
      .pluck()
      .get(audit.id, rule.id) as number;
    const known = passed === rule.pass_pages ? ranOn : rule.pass_pages > 0 ? 'p.url = @pass' : '0';
    const from = `FROM audit_pages p LEFT JOIN audit_findings f ON f.page_id = p.id AND f.rule_ref = @rule
      WHERE p.audit_id = @audit AND (f.id IS NOT NULL OR ${known})`;
    const params = { rule: rule.id, audit: audit.id, ...(known.includes('@pass') && { pass: rule.pass_page_url }) };
    const words = new Map([...otherPasses(rule).map((p) => [p.pageUrl, p.message] as const), [rule.pass_page_url, rule.pass_message ?? ''] as const]);
    return answer(
      raw.prepare(`SELECT COUNT(*) ${from}`).pluck().get(params) as number,
      raw
        .prepare(
          `SELECT p.url AS page_url, COALESCE(f.status, 'pass') AS status, COALESCE(f.score, 100) AS score,
             f.message, CASE WHEN f.status = 'not-measured' THEN 0 ELSE 1 END AS weight
           ${from} ORDER BY p.position LIMIT @limit OFFSET @offset`
        )
        .all({ ...params, limit: window[0], offset: window[1] })
        .map((row) => {
          const page = row as Omit<Row, 'message'> & { message: string | null };
          return { ...page, message: page.message ?? words.get(page.page_url) ?? PASSED_MESSAGE };
        })
    );
  }

  // Stored before schema 10: a row per page
  const { total } = raw
    .prepare('SELECT COUNT(*) AS total FROM audit_results WHERE audit_id = ? AND rule_id = ?')
    .get(audit.id, ruleId) as { total: number };
  return answer(
    total,
    raw
      .prepare(
        `SELECT page_url, status, score, message, weight FROM audit_results
         WHERE audit_id = ? AND rule_id = ? ORDER BY id LIMIT ? OFFSET ?`
      )
      .all(audit.id, ruleId, ...window) as Row[]
  );
}

const toTrendPoint = (point: ScoreTrendPoint): ScoreTrendPointDto => ({ ...point, date: point.date.toISOString() });

/**
 * A domain's score history, oldest first.
 */
export function getTrend(db: AuditsDatabase, domain: string, limit = SPARKLINE_POINTS): ScoreTrendPointDto[] {
  return db.getScoreTrend(domain, limit).map(toTrendPoint);
}

/**
 * One row per audited domain: its latest audit, how the score moved, and a
 * sparkline. A comparison is read as it was stored with the audit, and worked
 * out only where the stored one is with an audit of another kind.
 */
export function listDomains(db: AuditsDatabase): DomainSummary[] {
  const raw = db.getDb();

  const latestRows = raw
    .prepare(
      `
    WITH ranked AS (
      SELECT a.*,
        ROW_NUMBER() OVER (PARTITION BY domain ORDER BY started_at DESC, id DESC) AS rn,
        COUNT(*) OVER (PARTITION BY domain) AS audit_count
      FROM audits a
      WHERE status = 'completed'
    )
    SELECT * FROM ranked
    WHERE rn = 1
    ORDER BY started_at DESC, id DESC
  `
    )
    .all() as Array<
    DbAudit & { audit_count: number }
  >;

  const sparkRows = raw
    .prepare(
      `
    SELECT domain, overall_score FROM (
      SELECT domain, overall_score,
        ROW_NUMBER() OVER (PARTITION BY domain ORDER BY started_at DESC, id DESC) AS rn
      FROM audits
      WHERE status = 'completed' AND pages_audited > 0
    )
    WHERE rn <= ?
    ORDER BY domain, rn DESC
  `
    )
    .all(SPARKLINE_POINTS) as Array<{ domain: string; overall_score: number }>;

  const sparklines = new Map<string, number[]>();
  for (const row of sparkRows) {
    const list = sparklines.get(row.domain);
    if (list) list.push(row.overall_score);
    else sparklines.set(row.domain, [row.overall_score]);
  }

  const standings = auditStandings(raw);
  const trends = kindTrends(raw, TREND_POINTS);

  return latestRows.map((row) => {
    const standing = standings.get(row.id)!;
    const { previousId, change, scoringVersions, scoringModelChanged } = standing;
    const compared =
      previousId === null
        ? null
        : [db.getComparison(row.id)].find((stored) => stored?.previousAuditId === previousId) ?? db.buildComparison(row.id, previousId);
    return {
      domain: row.domain,
      auditCount: row.audit_count,
      latest: toAuditSummaryDto(toAuditSummary(row), standing),
      scoreDelta: change,
      scoringVersions,
      scoringModelChanged: scoringModelChanged === true,
      regressedRules: compared?.newIssuesCount ?? null,
      improvedRules: compared?.fixedIssuesCount ?? null,
      sparkline: sparklines.get(row.domain) ?? [],
      trend: (trends.get(trendKey(row.domain, standing.crawl)) ?? []).map(toTrendPoint),
    };
  });
}

/** A stored score cap that has the shape the reporters render */
const COVERAGE_COUNTS = ['attempted', 'measured', 'rateLimited', 'failed', 'notFetched'] as const;

/**
 * A crawl's stored completion: its state and the counts behind "Measured 2 of
 * 3 pages". Null for a single-page audit, a row saved before it was kept, or a
 * value that is not one.
 */
function storedCompletion(value: unknown): { state: CompletionState; counts: Partial<AuditCoverage> } | null {
  if (!value || typeof value !== 'object') return null;
  const stored = value as Record<string, unknown>;
  if (stored['state'] !== 'completed' && stored['state'] !== 'completed-with-gaps') return null;
  const counts: Partial<AuditCoverage> = {};
  for (const key of COVERAGE_COUNTS) {
    const count = stored[key];
    if (typeof count === 'number') counts[key] = count;
  }
  return { state: stored['state'], counts };
}

/**
 * The coverage notes saved beside the counts: redirect loops, redirects off
 * the host, URLs robots.txt kept out, link forms checked, a robots.txt that
 * could not be read, and final URLs. Each field
 * is read back only when it has the shape it was saved with.
 */
function storedCoverageDetail(value: unknown): Partial<AuditCoverage> {
  if (!value || typeof value !== 'object') return {};
  const stored = value as Record<string, unknown>;
  const detail: Partial<AuditCoverage> = {};
  if (typeof stored['redirected'] === 'number') detail.redirected = stored['redirected'];
  if (typeof stored['redirectsJudged'] === 'number') detail.redirectsJudged = stored['redirectsJudged'];
  if (typeof stored['errorResponses'] === 'number') detail.errorResponses = stored['errorResponses'];
  // Absent in an audit stored before the pages were named
  if (Array.isArray(stored['errorPagesSample'])) {
    detail.errorPagesSample = stored['errorPagesSample'].filter((url): url is string => typeof url === 'string');
  }
  if (typeof stored['botProtected'] === 'number') {
    detail.botProtected = stored['botProtected'];
    const sample = stored['botProtectedSample'];
    detail.botProtectedSample = Array.isArray(sample) ? sample.filter((url): url is string => typeof url === 'string') : [];
  }
  const pageLimit = stored['pageLimit'] as { limit?: unknown; notCrawled?: unknown } | undefined;
  if (pageLimit && typeof pageLimit.limit === 'number' && typeof pageLimit.notCrawled === 'number') {
    detail.pageLimit = { limit: pageLimit.limit, notCrawled: pageLimit.notCrawled };
  }
  if (typeof stored['loops'] === 'number') detail.loops = stored['loops'];
  if (typeof stored['offHost'] === 'number') {
    detail.offHost = stored['offHost'];
    const sample = stored['offHostSample'];
    detail.offHostSample = Array.isArray(sample) ? sample.filter((url): url is string => typeof url === 'string') : [];
  }
  if (typeof stored['notHtml'] === 'number') {
    detail.notHtml = stored['notHtml'];
    detail.notHtmlSample = Array.isArray(stored['notHtmlSample']) ? (stored['notHtmlSample'] as NonNullable<AuditCoverage['notHtmlSample']>) : [];
  }
  if (typeof stored['robotsBlocked'] === 'number') {
    detail.robotsBlocked = stored['robotsBlocked'];
    const sample = stored['robotsBlockedSample'];
    detail.robotsBlockedSample = Array.isArray(sample) ? sample.filter((url): url is string => typeof url === 'string') : [];
  }
  if (typeof stored['formChecksEligible'] === 'number') {
    detail.formChecksEligible = stored['formChecksEligible'];
    detail.formChecks = typeof stored['formChecks'] === 'number' ? stored['formChecks'] : 0;
  }
  if (typeof stored['sitemapEligible'] === 'number') {
    const number = (key: string, fallback: number) => (typeof stored[key] === 'number' ? (stored[key] as number) : fallback);
    detail.sitemapEligible = stored['sitemapEligible'];
    detail.sitemapChecked = number('sitemapChecked', 0);
    detail.sitemapCap = number('sitemapCap', stored['sitemapEligible']);
    detail.sitemapNotChecked = number('sitemapNotChecked', 0);
  }
  for (const name of ['filesNotAsked', 'filesHostStopped', 'filesNotListed'] as const) if (typeof stored[name] === 'number') detail[name] = stored[name];
  if (typeof stored['sitemapPages'] === 'number') detail.sitemapPages = stored['sitemapPages'];
  const hosts = hostRows<NonNullable<AuditCoverage['hosts']>[number]>(stored['hosts']);
  if (hosts) detail.hosts = hosts;
  const outOfScope = hostRows<NonNullable<AuditCoverage['outOfScope']>[number]>(stored['outOfScope']);
  if (outOfScope) {
    detail.outOfScope = outOfScope;
    detail.outOfScopeHosts = typeof stored['outOfScopeHosts'] === 'number' ? stored['outOfScopeHosts'] : outOfScope.length;
  }
  if (typeof stored['notRendered'] === 'number') {
    detail.notRendered = stored['notRendered'];
    detail.renderTimeLimited = typeof stored['renderTimeLimited'] === 'number' ? stored['renderTimeLimited'] : 0;
    const sample = stored['notRenderedSample'];
    detail.notRenderedSample = Array.isArray(sample)
      ? sample.filter(
          (row): row is { url: string; problem: string } => typeof row?.url === 'string' && typeof row?.problem === 'string'
        )
      : [];
  }
  const problem = stored['robotsTxtProblem'] as { url?: unknown; problem?: unknown } | undefined;
  if (problem && typeof problem.url === 'string' && typeof problem.problem === 'string') {
    detail.robotsTxtProblem = { url: problem.url, problem: problem.problem };
  }
  if (Array.isArray(stored['sitemapProblems'])) {
    const problems = stored['sitemapProblems'].filter(
      (row): row is { url: string; problem: string } => typeof row?.url === 'string' && typeof row?.problem === 'string'
    );
    if (problems.length > 0) detail.sitemapProblems = problems;
  }
  for (const count of ['sitemapsNotRead', 'sitemapUrlLimit', 'shellPages'] as const) {
    const value = stored[count];
    if (typeof value === 'number') detail[count] = value;
  }
  const finalUrls = stored['finalUrls'];
  if (finalUrls && typeof finalUrls === 'object' && !Array.isArray(finalUrls)) {
    detail.finalUrls = Object.fromEntries(
      Object.entries(finalUrls as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    );
  }
  return detail;
}

/** Stored per-host rows that name a host and count its pages */
function hostRows<T extends { host: string; pages: number }>(value: unknown): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows = value.filter((row): row is T => typeof row?.host === 'string' && typeof row?.pages === 'number');
  return rows.length > 0 ? rows : undefined;
}

function isCap(value: unknown): boolean {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { uncappedScore?: unknown }).uncappedScore === 'number' &&
    Array.isArray((value as { caps?: unknown }).caps)
  );
}
