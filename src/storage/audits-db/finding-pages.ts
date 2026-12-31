/**
 * What was found on which page, whichever way the audit is stored: from
 * `audit_findings`, or from the row per check and page that audits before
 * schema 10 have.
 */
import type Database from 'better-sqlite3';
import { hashUrl } from '../utils/hash.js';
import { MEASURED } from './affected.js';
import type { PageFinding } from './pages.js';
import { hasRuleCounts } from './page-store.js';

export type FindingStatus = 'fail' | 'warn' | 'not-measured';

/** A stored row's status, in an audit from before schema 10; see `NOT_MEASURED_SQL` in `results.ts` for its encodings */
const OLD_STATUS = `CASE WHEN ${MEASURED} THEN status ELSE 'not-measured' END`;
const WORST_FIRST = "CASE status WHEN 'fail' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END";

/** The pages where a rule had one of these outcomes, fails first and then in crawl order: a slice, and how many there are */
export function listRuleFindingPages(
  db: Database.Database,
  auditId: number,
  ruleId: string,
  statuses: readonly FindingStatus[],
  limit: number,
  offset: number
): { total: number; pages: Array<{ url: string; status: FindingStatus; message: string }> } {
  const rows = hasRuleCounts(db, auditId)
    ? `SELECT p.url, f.status, f.message, f.position AS place FROM audit_rules r
       JOIN audit_findings f ON f.rule_ref = r.id JOIN audit_pages p ON p.id = f.page_id
       WHERE r.audit_id = @auditId AND r.rule_id = @ruleId`
    : `SELECT page_url AS url, ${OLD_STATUS} AS status, message, id AS place FROM audit_results
       WHERE audit_id = @auditId AND rule_id = @ruleId`;
  const from = `FROM (${rows}) WHERE status IN (SELECT value FROM json_each(@statuses))`;
  const params = { auditId, ruleId, statuses: JSON.stringify(statuses) };
  return {
    total: db.prepare(`SELECT COUNT(*) ${from}`).pluck().get(params) as number,
    pages: db
      .prepare(`SELECT url, status, message ${from} ORDER BY ${WORST_FIRST}, place LIMIT @limit OFFSET @offset`)
      .all({ ...params, limit, offset }) as Array<{ url: string; status: FindingStatus; message: string }>,
  };
}

/** One page of an audit from before schema 10: what did not pass, worst first, and how many checks have a row; null when it has none */
export function getOldPageFindings(db: Database.Database, auditId: number, url: string): { url: string; checks: number; findings: PageFinding[] } | null {
  const rows = db
    .prepare(
      `SELECT category_id AS categoryId, rule_id AS ruleId, rule_name AS ruleName, ${OLD_STATUS} AS status, advisory, weight, message, reason, details_json AS details
       FROM audit_results WHERE audit_id = ? AND page_url_hash = ? AND page_url = ? ORDER BY ${WORST_FIRST}, id`
    )
    .all(auditId, hashUrl(url), url) as Array<Omit<PageFinding, 'advisory' | 'weight' | 'details'> & { advisory: number | null; weight: number | null; details: string | null }>;
  if (rows.length === 0) return null;
  const findings = rows
    .filter(({ status }) => status !== 'pass')
    .map((row) => ({ ...row, advisory: row.advisory === 1, weight: row.weight ?? 1, details: row.details ? (JSON.parse(row.details) as Record<string, unknown>) : null }));
  return { url, checks: rows.length, findings };
}
