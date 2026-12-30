/**
 * On how many pages each check failed or warned, audit by audit of a site.
 *
 * Counts only. That a count went down is not that something was fixed: the
 * page may be gone, or not crawled this time. `crawl-diff.ts` settles that
 * page by page; here, `pageOverlap` says how far two audits read the same pages.
 */
import type Database from 'better-sqlite3';
import { hasRuleCounts } from './page-store.js';
import { chosenRules, resultPages, resultRules } from './affected.js';
import type { RuleHistoryQuery, RuleHistoryRow } from './site-views-model.js';

/** The crawl flag of a run; an audit that kept no run options is a crawl when it has several pages */
const IS_CRAWL = `COALESCE(CASE WHEN json_valid(run_json) THEN json_extract(run_json, '$.crawl') END, pages_audited > 1)`;

export interface HistoryAudits {
  /** Oldest first, the audit asked for last */
  ids: number[];
  /** Audits of the same time left out, by why */
  leftOut: { partial: number; otherKind: number };
}

/** The audits of a site up to and including one of them */
export function historyAudits(db: Database.Database, auditId: number, query: Pick<RuleHistoryQuery, 'limit' | 'partial' | 'allKinds'> = {}): HistoryAudits {
  const rows = db
    .prepare(
      `SELECT a.id, a.status, ${IS_CRAWL.replace(/run_json|pages_audited/g, 'a.$&')} AS crawl
       FROM audits a JOIN audits me ON me.id = @id
       WHERE a.domain = me.domain AND (a.started_at < me.started_at OR (a.started_at = me.started_at AND a.id <= me.id))
         AND (a.id = me.id OR a.status <> 'running')
       ORDER BY a.started_at DESC, a.id DESC`
    )
    .all({ id: auditId }) as Array<{ id: number; status: string; crawl: number }>;
  const crawl = rows[0]?.crawl;
  const { limit = 10, partial = true, allKinds = false } = query;
  const ids: number[] = [];
  const leftOut = { partial: 0, otherKind: 0 };
  for (const row of rows) {
    if (ids.length === limit) break;
    if (row.id !== auditId) {
      if (!allKinds && row.crawl !== crawl) {
        leftOut.otherKind++;
        continue;
      }
      if (!partial && row.status !== 'completed') {
        leftOut.partial++;
        continue;
      }
    }
    ids.push(row.id);
  }
  return { ids: ids.reverse(), leftOut };
}

interface Counts {
  ruleId: string;
  ruleName: string;
  categoryId: string;
  advisory: number | boolean;
  fail: number;
  warn: number;
  checked: number;
}

/**
 * A completed audit does not change, and one from before schema 10 is counted
 * from a row per check and page: kept per connection, by its public id.
 */
const counted = new WeakMap<Database.Database, Map<string, Counts[]>>();
const KEPT_AUDITS = 200;

function countsOf(db: Database.Database, id: number): Counts[] {
  if (hasRuleCounts(db, id)) {
    return db
      .prepare(
        `SELECT rule_id AS ruleId, rule_name AS ruleName, category_id AS categoryId, advisory, fail_pages AS fail, warn_pages AS warn,
           pass_pages + warn_pages + fail_pages AS checked
         FROM audit_rules WHERE audit_id = ? ORDER BY position, id`
      )
      .all(id) as Counts[];
  }
  const { audit_id: name, status } = db.prepare('SELECT audit_id, status FROM audits WHERE id = ?').get(id) as { audit_id: string; status: string };
  let kept = counted.get(db);
  if (!kept) counted.set(db, (kept = new Map()));
  const known = kept.get(name);
  if (known) return known;
  const rows = resultRules(db, id).map(({ measured, ...rule }): Counts => ({ ...rule, checked: measured }));
  if (status === 'completed') {
    if (kept.size >= KEPT_AUDITS) kept.delete(kept.keys().next().value!);
    kept.set(name, rows);
  }
  return rows;
}

/** The checks any of these audits ran */
export function ruleIdsOf(db: Database.Database, ids: readonly number[]): string[] {
  return [...new Set(ids.flatMap((id) => countsOf(db, id).map((row) => row.ruleId)))];
}

/**
 * A row per check, with a value per audit
 *
 * @param ids - `audits.id`, oldest first; the checks are the last one's, or the
 *   ones named, whichever audit has them
 * @throws {PageQueryError} For a check or category none of the audits has
 */
export function ruleHistory(db: Database.Database, ids: readonly number[], query: RuleHistoryQuery = {}): RuleHistoryRow[] {
  const audits = ids.map((id) => countsOf(db, id));
  const byRule = audits.map((rows) => new Map(rows.map((row) => [row.ruleId, row])));
  const latest = audits[audits.length - 1] ?? [];
  // A check named that the latest audit no longer has still has its past
  const known = query.ruleIds?.length ? [...new Map([...audits].reverse().flatMap((rows) => rows.map((row) => [row.ruleId, row] as const)).reverse()).values()] : latest;
  const rows = chosenRules(known, query).map(({ ruleId, ruleName, categoryId, advisory }): RuleHistoryRow => {
    const points = byRule.map((rules) => rules.get(ruleId));
    const measured = (read: (point: Counts) => number) => points.map((point) => (point && point.checked > 0 ? read(point) : null));
    return {
      ruleId,
      ruleName,
      categoryId,
      advisory: Boolean(advisory),
      fail: measured((point) => point.fail),
      warn: measured((point) => point.warn),
      checked: points.map((point) => point?.checked ?? null),
      share: measured((point) => Math.round(((point.fail + point.warn) / point.checked) * 10_000) / 10_000),
    };
  });
  return query.affected ? rows.filter((row) => [...row.fail, ...row.warn].some((value) => value !== null && value > 0)) : rows;
}

/** The URLs an audit's checks ran on */
export function checkedUrls(db: Database.Database, id: number): Set<string> {
  return new Set(
    hasRuleCounts(db, id)
      ? (db.prepare("SELECT url FROM audit_pages WHERE audit_id = ? AND state IN ('audited', 'redirect', 'redirect-loop')").pluck().all(id) as string[])
      : resultPages(db, id)
  );
}

/** Of two audits' pages: how many the later one did not check, and how many only it did */
export function pageOverlap(earlier: ReadonlySet<string>, later: ReadonlySet<string>): { missingPages: number; newPages: number } {
  let both = 0;
  for (const url of later) if (earlier.has(url)) both++;
  return { missingPages: earlier.size - both, newPages: later.size - both };
}
