import type Database from 'better-sqlite3';
import type {
  DbAuditResult,
  DbAuditCategory,
  HydratedAuditResult,
  HydratedAuditCategory,
  RuleResultQueryOptions,
  InsertResultInput,
  InsertCategoryInput,
  RuleResultStatus,
  StoredRuleSummary,
} from '../types.js';
import { adviceSpread, type AdviceDiffers } from '../../reporters/fix-kinds.js';
import { adviceText, isOlderThanAdvice } from '../../reporters/own-advice.js';
import { CONTRAST_RULE, contrastPairsOf, pairsAcrossPages } from '../../shared/contrast-pairs.js';
import { hashUrl } from '../utils/hash.js';
import { parseSqliteUtc } from '../sqlite-time.js';
import { PASS_SAMPLES } from '../../scoring/rule-tally.js';
import { hasRuleCounts, otherPasses, readTallies, type DbAuditRule } from './page-store.js';

/**
 * Hydrate a category result record
 */
function hydrateCategory(row: DbAuditCategory): HydratedAuditCategory {
  return {
    id: row.id,
    auditId: row.audit_id,
    categoryId: row.category_id,
    categoryName: row.category_name,
    score: row.score,
    weight: row.weight,
    passCount: row.pass_count,
    warnCount: row.warn_count,
    failCount: row.fail_count,
  };
}

/**
 * Hydrate an audit result record
 */
function hydrateResult(row: DbAuditResult): HydratedAuditResult {
  return {
    id: row.id,
    auditId: row.audit_id,
    categoryId: row.category_id,
    ruleId: row.rule_id,
    ruleName: row.rule_name,
    pageUrl: row.page_url,
    pageUrlHash: row.page_url_hash || hashUrl(row.page_url),
    status: row.status as RuleResultStatus,
    score: row.score,
    message: row.message,
    details: row.page_url_hash === '' ? detailsWithPage(row.details_json, row.page_url) : row.details_json ? JSON.parse(row.details_json) : null,
    executedAt: parseSqliteUtc(row.executed_at),
    weight: row.weight ?? null,
  };
}

// =============================================================================
// Category Operations
// =============================================================================

/**
 * Insert a category result
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @param input - Category data
 * @returns Inserted category result
 */
export function insertCategory(
  db: Database.Database,
  auditId: number,
  input: InsertCategoryInput
): HydratedAuditCategory {
  const result = db
    .prepare(
      `
    INSERT INTO audit_categories (
      audit_id, category_id, category_name, score, weight,
      pass_count, warn_count, fail_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING *
  `
    )
    .get(
      auditId,
      input.categoryId,
      input.categoryName,
      input.score,
      input.weight,
      input.passCount,
      input.warnCount,
      input.failCount
    ) as DbAuditCategory;

  return hydrateCategory(result);
}

/**
 * Insert multiple category results in a transaction
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @param categories - Array of category inputs
 * @returns Number of categories inserted
 */
export function insertCategories(
  db: Database.Database,
  auditId: number,
  categories: InsertCategoryInput[]
): number {
  if (categories.length === 0) return 0;

  const stmt = db.prepare(`
    INSERT INTO audit_categories (
      audit_id, category_id, category_name, score, weight,
      pass_count, warn_count, fail_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertAll = db.transaction((inputs: InsertCategoryInput[]) => {
    let count = 0;
    for (const input of inputs) {
      stmt.run(
        auditId,
        input.categoryId,
        input.categoryName,
        input.score,
        input.weight,
        input.passCount,
        input.warnCount,
        input.failCount
      );
      count++;
    }
    return count;
  });

  return insertAll(categories);
}

/**
 * Get category results for an audit
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @returns Array of category results
 */
export function getCategories(
  db: Database.Database,
  auditId: number
): HydratedAuditCategory[] {
  const rows = db
    .prepare('SELECT * FROM audit_categories WHERE audit_id = ? ORDER BY weight DESC')
    .all(auditId) as DbAuditCategory[];

  return rows.map(hydrateCategory);
}

/**
 * Get a specific category result
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @param categoryId - Category ID
 * @returns Category result or null
 */
export function getCategory(
  db: Database.Database,
  auditId: number,
  categoryId: string
): HydratedAuditCategory | null {
  const row = db
    .prepare('SELECT * FROM audit_categories WHERE audit_id = ? AND category_id = ?')
    .get(auditId, categoryId) as DbAuditCategory | undefined;

  return row ? hydrateCategory(row) : null;
}

// =============================================================================
// Rule Result Operations
// =============================================================================

/**
 * Insert a single rule result
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @param input - Result data
 * @returns Inserted result
 */
export function insertResult(
  db: Database.Database,
  auditId: number,
  input: InsertResultInput
): HydratedAuditResult {
  const pageUrlHash = hashUrl(input.pageUrl);

  const result = db
    .prepare(
      `
    INSERT INTO audit_results (
      audit_id, category_id, rule_id, rule_name,
      page_url, page_url_hash, status, score, message, details_json, weight,
      reason, advisory
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    RETURNING *
  `
    )
    .get(
      auditId,
      input.categoryId,
      input.ruleId,
      input.ruleName,
      input.pageUrl,
      pageUrlHash,
      input.status,
      input.score,
      input.message,
      input.details ? JSON.stringify(input.details) : null,
      input.weight ?? 1,
      input.reason ?? null,
      input.advisory ? 1 : null
    ) as DbAuditResult;

  return hydrateResult(result);
}

/**
 * Insert multiple rule results in a transaction
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @param results - Array of result inputs
 * @returns Number of results inserted
 */
export function insertResults(
  db: Database.Database,
  auditId: number,
  results: InsertResultInput[]
): number {
  if (results.length === 0) return 0;

  const stmt = db.prepare(`
    INSERT INTO audit_results (
      audit_id, category_id, rule_id, rule_name,
      page_url, page_url_hash, status, score, message, details_json, weight,
      reason, advisory
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertAll = db.transaction((inputs: InsertResultInput[]) => {
    let count = 0;
    for (const input of inputs) {
      const pageUrlHash = hashUrl(input.pageUrl);
      stmt.run(
        auditId,
        input.categoryId,
        input.ruleId,
        input.ruleName,
        input.pageUrl,
        pageUrlHash,
        input.status,
        input.score,
        input.message,
        input.details ? JSON.stringify(input.details) : null,
        input.weight ?? 1,
        input.reason ?? null,
        input.advisory ? 1 : null
      );
      count++;
    }
    return count;
  });

  return insertAll(results);
}

/**
 * An audit's findings as `audit_results` rows, in page order then rule order.
 * Passes are not among them: they are counted in `audit_rules`.
 */
const FINDING_ROWS_SQL = `
  SELECT f.id, r.audit_id, r.category_id, r.rule_id, r.rule_name, p.url AS page_url, '' AS page_url_hash,
    f.status, f.score, f.message, f.details_json, a.started_at AS executed_at,
    CASE WHEN f.status = 'not-measured' THEN 0 ELSE r.weight END AS weight,
    f.position AS rank, r.position AS rule_rank
  FROM audit_rules r
  JOIN audits a ON a.id = r.audit_id
  JOIN audit_findings f ON f.rule_ref = r.id
  JOIN audit_pages p ON p.id = f.page_id
  WHERE r.audit_id = ?`;

/**
 * Get rule results with filtering. An audit stored since schema 10 lists what
 * did not pass; an older one lists every result.
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @param options - Query options
 * @returns Array of results
 */
export function getResults(
  db: Database.Database,
  auditId: number,
  options: RuleResultQueryOptions = {}
): HydratedAuditResult[] {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const stored = hasRuleCounts(db, auditId);

  if (options.categoryId) {
    conditions.push('category_id = ?');
    params.push(options.categoryId);
  }

  if (options.ruleId) {
    conditions.push('rule_id = ?');
    params.push(options.ruleId);
  }

  if (options.status) {
    conditions.push('status = ?');
    params.push(options.status);
  }

  if (options.pageUrl) {
    conditions.push(stored ? 'page_url = ?' : 'page_url_hash = ?');
    params.push(stored ? options.pageUrl : hashUrl(options.pageUrl));
  }

  const rows = db
    .prepare(
      `
    SELECT * FROM (${stored ? FINDING_ROWS_SQL : 'SELECT *, id AS rank FROM audit_results WHERE audit_id = ?'})
    ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}
    ORDER BY ${stored ? 'rank, rule_rank' : 'rank'}
    LIMIT ? OFFSET ?
  `
    )
    .all(auditId, ...params, options.limit ?? 1000, options.offset ?? 0) as DbAuditResult[];

  return rows.map(hydrateResult);
}

/**
 * Every stored result row of an audit, with no page cap: fail, warn and
 * not-measured, plus the passes of an audit stored before schema 10.
 *
 * `getResults()` stops at 1,000 by default. Use this for export, and
 * `getRuleSummaries()` for display and for comparing two audits.
 */
export function getAllResults(db: Database.Database, auditId: number): HydratedAuditResult[] {
  return getResults(db, auditId, { limit: -1 });
}

/**
 * Whether a stored row carries no reading, across all three encodings.
 *
 * A: `status='warn', weight=NULL` (pre-3.4.0) — **measured**, and stays so.
 * B: `status='warn', weight=0`    (3.4.0-3.5.0)
 * C: `status='not-measured'`      (3.6.0 onward)
 *
 * `weight = 0` is NULL for encoding A under SQL's three-valued logic, so A
 * falls through to measured without needing an explicit guard.
 */
const NOT_MEASURED_SQL = `(weight = 0 OR status = 'not-measured')`;

/** How a stored row ranks when picking a rule's worst page: unmeasured rows lose to everything */
const SEVERITY_SQL = `CASE
  WHEN ${NOT_MEASURED_SQL} THEN -1
  WHEN status = 'fail' THEN 2
  WHEN status = 'warn' THEN 1
  ELSE 0
END`;

/** Sample pages kept per rule in a summary */
export const RULE_SUMMARY_SAMPLE_PAGES = PASS_SAMPLES;

/**
 * Aggregate an audit's results per rule, in SQL.
 *
 * Three fixed queries regardless of page count: one GROUP BY for the counts,
 * one window query for the worst rows, and one for the advice pages differ in. A row with weight 0 was not measured
 * (the rule could not take a reading on that page); such rows count toward
 * `totalPages` but never toward the status. A rule whose rows are all
 * unmeasured comes back with `notMeasured: true`, status 'warn' and score 50,
 * which is exactly what `notMeasured()` produces live.
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @returns One summary per rule, in first-seen order
 */
export function getRuleSummaries(db: Database.Database, auditId: number): StoredRuleSummary[] {
  const summaries = hasRuleCounts(db, auditId) ? summariesFromCounts(db, auditId) : summariesFromRows(db, auditId);
  const older = isOlderThanAdvice(db.prepare('SELECT engine_version FROM audits WHERE id = ?').pluck().get(auditId) as string | null | undefined);
  const many = summaries.some(({ affectedPages }) => affectedPages > 1);
  if (!many && !older) return summaries;
  const spreads = many ? adviceSpreads(db, auditId) : new Map<string, AdviceDiffers>();
  return summaries.map((summary) => {
    const adviceDiffers = spreads.get(summary.ruleId) ?? (older && adviceText(summary.details) ? 'older' : undefined);
    return adviceDiffers ? { ...summary, adviceDiffers } : summary;
  });
}

/** Of audits that ended, whose reasons do not change any more: by `audits.audit_id`, which no later audit takes over */
const knownReasons = new WeakMap<Database.Database, Map<string, ReadonlyMap<number, string | null>>>();

/**
 * Why each rule took no reading, by `audit_rules.id`: the last by name where
 * its pages differ. Read page by page, as the findings are stored: rule by
 * rule, a crawl of 10,000 pages went through the whole file once per rule.
 */
function largestReasons(db: Database.Database, auditId: number): ReadonlyMap<number, string | null> {
  const audit = db.prepare('SELECT audit_id AS name, status FROM audits WHERE id = ?').get(auditId) as { name: string; status: string } | undefined;
  const known = knownReasons.get(db) ?? new Map<string, ReadonlyMap<number, string | null>>();
  knownReasons.set(db, known);
  const before = audit && known.get(audit.name);
  if (before) return before;
  const rows = db
    .prepare(
      `SELECT rule, MAX(reason) FROM (
         SELECT DISTINCT f.rule_ref AS rule, f.reason FROM audit_pages p
         CROSS JOIN audit_findings f INDEXED BY idx_findings_page ON f.page_id = p.id
         WHERE p.audit_id = ? AND f.status = 'not-measured'
       ) GROUP BY rule`
    )
    .raw()
    .all(auditId) as Array<[number, string | null]>;
  const reasons = new Map(rows);
  if (audit?.status === 'completed') known.set(audit.name, reasons);
  return reasons;
}

/** Of audits that ended, kept like `knownReasons` */
const knownSpreads = new WeakMap<Database.Database, Map<string, ReadonlyMap<string, AdviceDiffers>>>();

/** The advice in a finding's details, as `own-advice.ts` reads it */
const ADVICE_SQL = `CASE WHEN json_valid(details_json) THEN COALESCE(json_extract(details_json, '$.suggestion'), json_extract(details_json, '$.recommendation')) END`;

/**
 * How the advice of each check differs over its pages, by rule id. The summary
 * keeps the details of one page: without this its "redirect /a to /b" would
 * read as what to do on all of them.
 */
function adviceSpreads(db: Database.Database, auditId: number): ReadonlyMap<string, AdviceDiffers> {
  const audit = db.prepare('SELECT audit_id AS name, status FROM audits WHERE id = ?').get(auditId) as { name: string; status: string } | undefined;
  const known = knownSpreads.get(db) ?? new Map<string, ReadonlyMap<string, AdviceDiffers>>();
  knownSpreads.set(db, known);
  const before = audit && known.get(audit.name);
  if (before) return before;
  // Read page by page, for the reason `largestReasons` is
  const texts = hasRuleCounts(db, auditId)
    ? `SELECT r.rule_id, a.advice FROM (
         SELECT DISTINCT f.rule_ref AS rule, ${ADVICE_SQL} AS advice FROM audit_pages p
         CROSS JOIN audit_findings f INDEXED BY idx_findings_page ON f.page_id = p.id
         WHERE p.audit_id = ? AND f.status IN ('fail', 'warn')
       ) a JOIN audit_rules r ON r.id = a.rule`
    : `SELECT DISTINCT rule_id, ${ADVICE_SQL} FROM audit_results
       WHERE audit_id = ? AND status IN ('fail', 'warn') AND NOT ${NOT_MEASURED_SQL}`;
  const byRule = new Map<string, Array<Record<string, unknown>>>();
  for (const [ruleId, recommendation] of db.prepare(texts).raw().iterate(auditId) as Iterable<[string, unknown]>) {
    const list = byRule.get(ruleId);
    if (list) list.push({ recommendation });
    else byRule.set(ruleId, [{ recommendation }]);
  }
  const spreads = new Map<string, AdviceDiffers>();
  for (const [ruleId, advice] of byRule) {
    const spread = adviceSpread(ruleId, advice);
    if (spread) spreads.set(ruleId, spread);
  }
  if (audit?.status === 'completed') known.set(audit.name, spreads);
  return spreads;
}

/** The counts are stored; the sample pages come off an index, a few per rule */
function summariesFromCounts(db: Database.Database, auditId: number): StoredRuleSummary[] {
  const rules = db.prepare('SELECT * FROM audit_rules WHERE audit_id = ? ORDER BY position, id').all(auditId) as DbAuditRule[];
  const firstPages = db.prepare(`
    SELECT p.url, f.message, f.score, f.details_json
    FROM audit_findings f JOIN audit_pages p ON p.id = f.page_id
    WHERE f.rule_ref = ? AND f.status = ?
    ORDER BY f.position LIMIT ?
  `);
  const reasons = rules.some((rule) => rule.not_measured_pages > 0) ? largestReasons(db, auditId) : new Map<number, string | null>();

  const detailsOfPages = db.prepare("SELECT details_json FROM audit_findings WHERE rule_ref = ? AND status IN ('fail', 'warn') ORDER BY position").pluck();

  return rules.map((rule) => {
    type Sample = { url: string; message: string; score: number; details_json: string | null; status: RuleResultStatus };
    const samples: Sample[] = [];
    const add = (status: RuleResultStatus, pages: number) => {
      const room = RULE_SUMMARY_SAMPLE_PAGES - samples.length;
      if (pages === 0 || room <= 0) return;
      for (const row of firstPages.all(rule.id, status, room) as Array<Omit<Sample, 'status'>>) samples.push({ ...row, status });
    };
    // Worst first
    add('fail', rule.fail_pages);
    add('warn', rule.warn_pages);
    if (rule.pass_message !== null && samples.length < RULE_SUMMARY_SAMPLE_PAGES) {
      samples.push({
        url: rule.pass_page_url ?? '',
        message: rule.pass_message,
        score: 100,
        details_json: rule.pass_details_json,
        status: 'pass',
      });
      for (const { pageUrl, message } of otherPasses(rule).slice(0, RULE_SUMMARY_SAMPLE_PAGES - samples.length)) {
        samples.push({ url: pageUrl, message, score: 100, details_json: null, status: 'pass' });
      }
    }
    add('not-measured', rule.not_measured_pages);

    const worst = samples[0];
    const measuredPages = rule.pass_pages + rule.warn_pages + rule.fail_pages;
    const contrastPairs =
      rule.rule_id === CONTRAST_RULE && rule.warn_pages + rule.fail_pages > 0
        ? pairsAcrossPages((detailsOfPages.all(rule.id) as Array<string | null>).map((json) => contrastPairsOf(json ? JSON.parse(json) : null)))
        : [];
    const notMeasured = measuredPages === 0;
    return {
      categoryId: rule.category_id,
      ruleId: rule.rule_id,
      ruleName: rule.rule_name,
      status: notMeasured ? 'warn' : (worst?.status ?? 'pass'),
      score: notMeasured ? 50 : (worst?.score ?? 100),
      message: worst?.message ?? '',
      details: worst ? detailsWithPage(worst.details_json, worst.url) : null,
      totalPages: measuredPages + rule.not_measured_pages,
      measuredPages,
      affectedPages: rule.warn_pages + rule.fail_pages,
      failedPages: rule.fail_pages,
      notMeasured,
      advisory: rule.advisory === 1,
      reason: reasons.get(rule.id) ?? null,
      samplePages: samples.map((sample) => ({ pageUrl: sample.url, status: sample.status, message: sample.message })),
      ...(contrastPairs.length > 0 && { contrastPairs }),
    };
  });
}

/** A finding's details with the page it is about, as the rule returned them */
function detailsWithPage(json: string | null, pageUrl: string): Record<string, unknown> {
  return { pageUrl, ...(json ? (JSON.parse(json) as Record<string, unknown>) : {}) };
}

/** Audits from before schema 10: counted from their row per rule per page */
function summariesFromRows(db: Database.Database, auditId: number): StoredRuleSummary[] {
  const counts = db
    .prepare(
      `
    SELECT category_id, rule_id, rule_name,
      COUNT(*) AS total_pages,
      SUM(CASE WHEN ${NOT_MEASURED_SQL} THEN 0 ELSE 1 END) AS measured_pages,
      SUM(CASE WHEN NOT ${NOT_MEASURED_SQL} AND status <> 'pass' THEN 1 ELSE 0 END) AS affected_pages,
      SUM(CASE WHEN NOT ${NOT_MEASURED_SQL} AND status = 'fail' THEN 1 ELSE 0 END) AS failed_pages,
      MAX(COALESCE(advisory, 0)) AS advisory,
      MAX(CASE WHEN ${NOT_MEASURED_SQL} THEN reason END) AS reason,
      MIN(id) AS first_id
    FROM audit_results
    WHERE audit_id = ?
    GROUP BY category_id, rule_id
    ORDER BY first_id
  `
    )
    .all(auditId) as Array<{
    category_id: string;
    rule_id: string;
    rule_name: string;
    total_pages: number;
    measured_pages: number;
    affected_pages: number;
    failed_pages: number;
    advisory: number;
    reason: string | null;
  }>;

  const samples = db
    .prepare(
      `
    WITH ranked AS (
      SELECT rule_id, page_url, score, message, details_json,
        CASE WHEN ${NOT_MEASURED_SQL} THEN 'not-measured' ELSE status END AS status,
        ROW_NUMBER() OVER (PARTITION BY rule_id ORDER BY (${SEVERITY_SQL}) DESC, id) AS rn
      FROM audit_results
      WHERE audit_id = ?
    )
    SELECT * FROM ranked WHERE rn <= ? ORDER BY rule_id, rn
  `
    )
    .all(auditId, RULE_SUMMARY_SAMPLE_PAGES) as Array<{
    rule_id: string;
    page_url: string;
    status: RuleResultStatus;
    score: number;
    message: string;
    details_json: string | null;
    rn: number;
  }>;

  const samplesByRule = new Map<string, typeof samples>();
  for (const row of samples) {
    const list = samplesByRule.get(row.rule_id);
    if (list) list.push(row);
    else samplesByRule.set(row.rule_id, [row]);
  }

  return counts.map((row) => {
    const ruleSamples = samplesByRule.get(row.rule_id) ?? [];
    const worst = ruleSamples[0];
    const notMeasured = row.measured_pages === 0;
    return {
      categoryId: row.category_id,
      ruleId: row.rule_id,
      ruleName: row.rule_name,
      status: notMeasured ? 'warn' : (worst?.status ?? 'pass'),
      score: notMeasured ? 50 : (worst?.score ?? 100),
      message: worst?.message ?? '',
      details: worst?.details_json ? (JSON.parse(worst.details_json) as Record<string, unknown>) : null,
      totalPages: row.total_pages,
      measuredPages: row.measured_pages,
      affectedPages: row.affected_pages,
      failedPages: row.failed_pages,
      notMeasured,
      advisory: row.advisory === 1,
      reason: row.reason,
      samplePages: ruleSamples.map((s) => ({
        pageUrl: s.page_url,
        status: s.status,
        message: s.message,
      })),
    };
  });
}

/**
 * Get results by rule ID
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @param ruleId - Rule ID
 * @returns Array of results for that rule
 */
export function getResultsByRule(
  db: Database.Database,
  auditId: number,
  ruleId: string
): HydratedAuditResult[] {
  return getResults(db, auditId, { ruleId, limit: -1 });
}

/**
 * Get results by status
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @param status - Result status
 * @returns Array of results with that status
 */
export function getResultsByStatus(
  db: Database.Database,
  auditId: number,
  status: RuleResultStatus
): HydratedAuditResult[] {
  return getResults(db, auditId, { status });
}

/**
 * Get results for a specific page
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @param pageUrl - Page URL
 * @returns Array of results for that page
 */
export function getResultsByPage(
  db: Database.Database,
  auditId: number,
  pageUrl: string
): HydratedAuditResult[] {
  return getResults(db, auditId, { pageUrl });
}

/**
 * Get failed results
 *
 * @param db - Database instance
 * @param auditId - Database audit ID
 * @returns Array of failed results
 */
export function getFailedResults(
  db: Database.Database,
  auditId: number
): HydratedAuditResult[] {
  return getResults(db, auditId, { status: 'fail' });
}

/**
 * Get result counts by status
 */
export function getResultCounts(
  db: Database.Database,
  auditId: number
): { pass: number; warn: number; fail: number; notMeasured: number; total: number } {
  if (hasRuleCounts(db, auditId)) {
    const counts = { pass: 0, warn: 0, fail: 0, notMeasured: 0, total: 0 };
    for (const rule of [...readTallies(db, auditId).values()].flat()) {
      counts.pass += rule.passed;
      counts.warn += rule.warned;
      counts.fail += rule.failed;
      counts.notMeasured += rule.notMeasured;
      counts.total += rule.passed + rule.warned + rule.failed + rule.notMeasured;
    }
    return counts;
  }
  // Four buckets, and they sum. Bucketing by status alone left unmeasured rows
  // counted as warnings under the old encoding and unaccounted for under the
  // new one, so `pass + warn + fail` quietly fell short of `total`.
  const result = db
    .prepare(
      `
    SELECT
      SUM(CASE WHEN ${NOT_MEASURED_SQL} THEN 0 WHEN status = 'pass' THEN 1 ELSE 0 END) as pass,
      SUM(CASE WHEN ${NOT_MEASURED_SQL} THEN 0 WHEN status = 'warn' THEN 1 ELSE 0 END) as warn,
      SUM(CASE WHEN ${NOT_MEASURED_SQL} THEN 0 WHEN status = 'fail' THEN 1 ELSE 0 END) as fail,
      SUM(CASE WHEN ${NOT_MEASURED_SQL} THEN 1 ELSE 0 END) as notMeasured,
      COUNT(*) as total
    FROM audit_results
    WHERE audit_id = ?
  `
    )
    .get(auditId) as { pass: number; warn: number; fail: number; notMeasured: number; total: number };

  return result;
}

/**
 * Get unique rules that failed
 */
export function getFailedRules(
  db: Database.Database,
  auditId: number
): Array<{ ruleId: string; ruleName: string; failCount: number }> {
  if (hasRuleCounts(db, auditId)) {
    return db
      .prepare(
        `SELECT rule_id AS ruleId, rule_name AS ruleName, fail_pages AS failCount FROM audit_rules
         WHERE audit_id = ? AND fail_pages > 0 ORDER BY fail_pages DESC, position`
      )
      .all(auditId) as Array<{ ruleId: string; ruleName: string; failCount: number }>;
  }
  const rows = db
    .prepare(
      `
    SELECT rule_id, rule_name, COUNT(*) as fail_count
    FROM audit_results
    WHERE audit_id = ? AND status = 'fail'
    GROUP BY rule_id, rule_name
    ORDER BY fail_count DESC
  `
    )
    .all(auditId) as Array<{ rule_id: string; rule_name: string; fail_count: number }>;

  return rows.map((r) => ({
    ruleId: r.rule_id,
    ruleName: r.rule_name,
    failCount: r.fail_count,
  }));
}

/**
 * Every page this audit stored results for.
 *
 * The HTML report used to reconstruct its page list by scraping `pageUrl` out
 * of rule details. Aggregation keeps only a capped sample per rule, so a page
 * whose findings all landed outside that sample vanished from the list
 * entirely: an eight-page crawl advertised eight pages in its header and
 * offered seven in its filter.
 */
export function getAuditPages(db: Database.Database, auditId: number): string[] {
  if (hasRuleCounts(db, auditId)) {
    // A page that could not be fetched has no results; `audit_pages` says so
    return db
      .prepare("SELECT url FROM audit_pages WHERE audit_id = ? AND state IN ('audited', 'redirect', 'redirect-loop') ORDER BY position")
      .pluck()
      .all(auditId) as string[];
  }
  const rows = db
    .prepare(
      `SELECT page_url, MIN(id) AS first_seen
         FROM audit_results
        WHERE audit_id = ?
          AND page_url IS NOT NULL
        GROUP BY page_url
        ORDER BY first_seen`
    )
    .all(auditId) as Array<{ page_url: string }>;
  return rows.map((r) => r.page_url);
}
