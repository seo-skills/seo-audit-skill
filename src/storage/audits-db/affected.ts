/**
 * Which pages of an audit each check failed or warned on, whichever way the
 * audit is stored: from `audit_findings`, or from the row per check and page
 * that audits before schema 10 have.
 */
import type Database from 'better-sqlite3';
import { hasRuleCounts } from './page-store.js';
import { didYouMean } from '../../config/suggest.js';
import { PageQueryError } from './page-explorer-model.js';

export interface AuditedPage {
  url: string;
  /** The checks ran on it */
  checked: boolean;
  fails: number;
  warnings: number;
  /** Of those, what advisory checks found */
  advisoryFails: number;
  advisoryWarnings: number;
}

export interface AuditRule {
  ruleId: string;
  ruleName: string;
  categoryId: string;
  advisory: boolean;
  /** Pages it took a reading on */
  measured: number;
}

export interface AffectedPages {
  pages: AuditedPage[];
  rules: AuditRule[];
  /** Indexes into `pages`, each page once per check with its worst status */
  on(rule: AuditRule, visit: (page: number, status: 'fail' | 'warn') => void): void;
}

/** Rows that took a reading, in `audit_results` */
export const MEASURED = "(weight IS NOT 0 AND status <> 'not-measured')";

export function affectedPages(db: Database.Database, auditId: number): AffectedPages {
  return hasRuleCounts(db, auditId) ? fromFindings(db, auditId) : fromResults(db, auditId);
}

function fromFindings(db: Database.Database, auditId: number): AffectedPages {
  const indexOf = new Map<number, number>();
  const pages: AuditedPage[] = [];
  const rows = db.prepare('SELECT position, url, state, fail_count, warn_count FROM audit_pages WHERE audit_id = ? ORDER BY position').raw();
  for (const [position, url, state, fails, warnings] of rows.all(auditId) as Array<[number, string, string, number, number]>) {
    indexOf.set(position, pages.length);
    pages.push({ url, checked: state === 'audited' || state === 'redirect' || state === 'redirect-loop', fails, warnings, advisoryFails: 0, advisoryWarnings: 0 });
  }
  const refs = new Map<string, number>();
  const rules = (
    db
      .prepare(
        `SELECT id, rule_id AS ruleId, rule_name AS ruleName, category_id AS categoryId, advisory, pass_pages + warn_pages + fail_pages AS measured
         FROM audit_rules WHERE audit_id = ? ORDER BY position, id`
      )
      .all(auditId) as Array<{ id: number; ruleId: string; ruleName: string; categoryId: string; advisory: number; measured: number }>
  ).map(({ id, advisory, ...rule }) => {
    refs.set(rule.ruleId, id);
    return { ...rule, advisory: advisory === 1 };
  });
  // `position` is the page's, and in the index: the findings with their details are not read
  const positions = db.prepare('SELECT position FROM audit_findings WHERE rule_ref = ? AND status = ?').pluck();
  // Counted as the pages' own counts are, one for each finding
  for (const rule of rules) {
    if (!rule.advisory) continue;
    const each = (status: 'fail' | 'warn', add: (page: AuditedPage) => void) => {
      for (const position of positions.all(refs.get(rule.ruleId)!, status) as number[]) {
        const page = pages[indexOf.get(position) ?? -1];
        if (page) add(page);
      }
    };
    each('fail', (page) => page.advisoryFails++);
    each('warn', (page) => page.advisoryWarnings++);
  }
  return {
    pages,
    rules,
    on: once(pages.length, (rule, status) => (positions.all(refs.get(rule.ruleId)!, status) as number[]).map((position) => indexOf.get(position))),
  };
}

/**
 * The pages of an audit from before schema 10, in crawl order. The index on
 * the URL's hash gives one row of each, so its other rows are not read.
 */
export function resultPages(db: Database.Database, auditId: number): string[] {
  return db
    .prepare('SELECT page_url FROM audit_results WHERE id IN (SELECT MIN(id) FROM audit_results WHERE audit_id = ? GROUP BY page_url_hash) ORDER BY id')
    .pluck()
    .all(auditId) as string[];
}

export interface ResultRule extends AuditRule {
  fail: number;
  warn: number;
}

/** Its checks with their counts. Only a row that is no pass is read: the passes are the rest. */
export function resultRules(db: Database.Database, auditId: number): ResultRule[] {
  const rules = db
    .prepare(
      `SELECT a.rule_id AS ruleId, a.rule_name AS ruleName, a.category_id AS categoryId, t.total
       FROM (SELECT MIN(id) AS id, COUNT(*) AS total FROM audit_results WHERE audit_id = ? GROUP BY rule_id) t JOIN audit_results a ON a.id = t.id ORDER BY a.id`
    )
    .all(auditId) as Array<{ ruleId: string; ruleName: string; categoryId: string; total: number }>;
  const counts = new Map(
    (
      db
        .prepare(
          `SELECT rule_id AS ruleId, SUM(${MEASURED} AND status = 'fail') AS fail, SUM(${MEASURED} AND status = 'warn') AS warn,
             SUM(NOT ${MEASURED}) AS unmeasured, MAX(COALESCE(advisory, 0)) AS advisory
           FROM audit_results WHERE audit_id = ? AND status IN ('fail', 'warn', 'not-measured') GROUP BY rule_id`
        )
        .all(auditId) as Array<{ ruleId: string; fail: number; warn: number; unmeasured: number; advisory: number }>
    ).map((row) => [row.ruleId, row])
  );
  return rules.map(({ total, ...rule }) => {
    const { fail = 0, warn = 0, unmeasured = 0, advisory = 0 } = counts.get(rule.ruleId) ?? {};
    return { ...rule, advisory: advisory === 1, fail, warn, measured: total - unmeasured };
  });
}

function fromResults(db: Database.Database, auditId: number): AffectedPages {
  const indexOf = new Map<string, number>();
  const pages = resultPages(db, auditId).map((url, index): AuditedPage => {
    indexOf.set(url, index);
    return { url, checked: true, fails: 0, warnings: 0, advisoryFails: 0, advisoryWarnings: 0 };
  });
  const rules = resultRules(db, auditId);
  const advisory = new Set(rules.filter((rule) => rule.advisory).map(({ ruleId }) => ruleId));
  // Read once: asked for a check at a time, SQLite goes through every failed row for each
  const found = new Map<string, Record<'fail' | 'warn', number[]>>();
  const rows = db.prepare(`SELECT rule_id, page_url, status FROM audit_results WHERE audit_id = ? AND status IN ('fail', 'warn') AND ${MEASURED}`).raw();
  for (const [ruleId, url, status] of rows.all(auditId) as Array<[string, string, 'fail' | 'warn']>) {
    const page = indexOf.get(url);
    if (page === undefined) continue;
    count(pages[page]!, status, advisory.has(ruleId));
    let rule = found.get(ruleId);
    if (!rule) found.set(ruleId, (rule = { fail: [], warn: [] }));
    rule[status].push(page);
  }
  return { pages, rules, on: once(pages.length, (rule, status) => found.get(rule.ruleId)?.[status] ?? []) };
}

/** One more finding of a page */
export function count(page: AuditedPage, status: 'fail' | 'warn', advisory: boolean): void {
  page[status === 'fail' ? 'fails' : 'warnings']++;
  if (advisory) page[status === 'fail' ? 'advisoryFails' : 'advisoryWarnings']++;
}

/** A check can report a page twice; it counts once, at its worst */
function once(size: number, read: (rule: AuditRule, status: 'fail' | 'warn') => Array<number | undefined>): AffectedPages['on'] {
  const seen = new Uint32Array(size);
  let turn = 0;
  return (rule, visit) => {
    turn++;
    for (const status of ['fail', 'warn'] as const) {
      for (const page of read(rule, status)) {
        if (page === undefined || seen[page] === turn) continue;
        seen[page] = turn;
        visit(page, status);
      }
    }
  };
}

/**
 * The checks a query names, by id or category
 *
 * @throws {PageQueryError} For one the audit does not have: no pages found
 *   would read as a clean site
 */
export function chosenRules<T extends { ruleId: string; categoryId: string }>(
  rules: readonly T[],
  { ruleIds = [], categories = [] }: { ruleIds?: readonly string[]; categories?: readonly string[] }
): T[] {
  for (const id of ruleIds) {
    if (!rules.some((rule) => rule.ruleId === id)) throw new PageQueryError(`This audit did not run a check "${id}".${didYouMean(id, rules.map((rule) => rule.ruleId))}`, 'seomator explain lists every check by its id.');
  }
  const known = [...new Set(rules.map((rule) => rule.categoryId))];
  for (const id of categories) {
    if (!known.includes(id)) throw new PageQueryError(`This audit has no category "${id}".`, `It has: ${known.join(', ')}`);
  }
  return rules.filter((rule) => (ruleIds.length === 0 || ruleIds.includes(rule.ruleId)) && (categories.length === 0 || categories.includes(rule.categoryId)));
}
