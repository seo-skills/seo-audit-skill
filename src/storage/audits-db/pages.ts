/**
 * Reading an audit's pages: a filtered list, one page with its findings, and
 * what changed between two audits, page by page.
 *
 * `audit_pages` exists for audits stored since schema 10. The functions that
 * need it answer with nothing for an older audit; `getRulePageChanges` reads
 * either kind, so an old audit can still be the "before".
 */
import type Database from 'better-sqlite3';
import { COLUMN_METRICS, PAGE_METRICS, type MetricUnit, type PageMetricValues } from '../../page-metrics.js';
import type { Indexability, PageState, RenderState } from '../../site/page-record.js';
import type { RuleResultStatus } from '../types.js';
import { hasRuleCounts } from './page-store.js';

/** A stored page. `id` is stable: refer to it to store more about the page. */
export interface StoredPageRow {
  id: number;
  auditId: number;
  position: number;
  url: string;
  finalUrl: string | null;
  state: PageState;
  statusCode: number | null;
  firstStatus: number | null;
  redirects: number;
  /** Where the first redirect pointed; null when there was none */
  redirectTarget: string | null;
  error: string | null;
  contentType: string | null;
  depth: number | null;
  indexability: Indexability | null;
  indexabilityReason: string | null;
  nofollow: boolean;
  title: string | null;
  description: string | null;
  h1: string | null;
  canonical: string | null;
  lang: string | null;
  pageKind: string | null;
  wordCount: number | null;
  responseMs: number | null;
  sizeBytes: number | null;
  images: number | null;
  inlinks: number | null;
  outlinks: number | null;
  externalLinks: number | null;
  /** Listed in a sitemap the run read; null when it read none */
  inSitemap: boolean | null;
  contentHash: string | null;
  mainHash: string | null;
  /** What became of the browser render; null when it was not stored */
  render: RenderState | null;
  /** Core Web Vitals; null where nothing was measured */
  lcpMs: number | null;
  cls: number | null;
  inpMs: number | null;
  fcpMs: number | null;
  ttfbMs: number | null;
  tbtMs: number | null;
  domNodes: number | null;
  failCount: number;
  warnCount: number;
  notMeasuredCount: number;
}

/** Field name to column, for every field of {@link StoredPageRow} */
const COLUMNS: Record<keyof StoredPageRow, string> = {
  id: 'id',
  auditId: 'audit_id',
  position: 'position',
  url: 'url',
  finalUrl: 'final_url',
  state: 'state',
  statusCode: 'status_code',
  firstStatus: 'first_status',
  redirects: 'redirects',
  redirectTarget: 'redirect_target',
  error: 'error',
  contentType: 'content_type',
  depth: 'depth',
  indexability: 'indexability',
  indexabilityReason: 'indexability_reason',
  nofollow: 'nofollow',
  title: 'title',
  description: 'description',
  h1: 'h1',
  canonical: 'canonical',
  lang: 'lang',
  pageKind: 'page_kind',
  wordCount: 'word_count',
  responseMs: 'response_ms',
  sizeBytes: 'size_bytes',
  images: 'images',
  inlinks: 'inlinks',
  outlinks: 'outlinks',
  externalLinks: 'external_links',
  inSitemap: 'in_sitemap',
  contentHash: 'content_hash',
  mainHash: 'main_hash',
  render: 'render_state',
  lcpMs: 'lcp_ms',
  cls: 'cls',
  inpMs: 'inp_ms',
  fcpMs: 'fcp_ms',
  ttfbMs: 'ttfb_ms',
  tbtMs: 'tbt_ms',
  domNodes: 'dom_nodes',
  failCount: 'fail_count',
  warnCount: 'warn_count',
  notMeasuredCount: 'not_measured_count',
};

const SELECT = Object.entries(COLUMNS)
  .map(([field, column]) => `p.${column} AS "${field}"`)
  .join(', ');

function hydrate(row: Record<string, unknown>): StoredPageRow {
  const listed = row['inSitemap'];
  return { ...row, nofollow: row['nofollow'] === 1, inSitemap: listed === null ? null : listed === 1 } as StoredPageRow;
}

export interface PageListOptions {
  /** A status code (404) or a class of them ('4xx') */
  status?: number | '2xx' | '3xx' | '4xx' | '5xx';
  state?: PageState;
  indexability?: Indexability;
  /** Text anywhere in the URL or title, whatever its case */
  search?: string;
  contentType?: string;
  pageKind?: string;
  minDepth?: number;
  maxDepth?: number;
  minWords?: number;
  maxWords?: number;
  /** Pages with a failed or warned check (true), or with neither (false) */
  hasIssues?: boolean;
  /** Pages this rule failed or warned on */
  ruleId?: string;
  sort?: keyof StoredPageRow;
  descending?: boolean;
  /** Default 100; -1 for all */
  limit?: number;
  offset?: number;
}

/** A `LIKE` pattern matching `text` itself, wildcards included */
function containing(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * An audit's pages, filtered, sorted and cut to a slice, with how many match.
 * In crawl order unless `sort` names a field; pages without a value for that
 * field come last either way.
 */
export function listPages(
  db: Database.Database,
  auditId: number,
  options: PageListOptions = {}
): { total: number; pages: StoredPageRow[] } {
  const where = ['p.audit_id = ?'];
  const params: unknown[] = [auditId];
  const add = (sql: string, ...values: unknown[]) => {
    where.push(sql);
    params.push(...values);
  };
  if (typeof options.status === 'number') add('p.status_code = ?', options.status);
  else if (options.status) add('p.status_code BETWEEN ? AND ?', Number(options.status[0]) * 100, Number(options.status[0]) * 100 + 99);
  if (options.state) add('p.state = ?', options.state);
  if (options.indexability) add('p.indexability = ?', options.indexability);
  if (options.search) {
    const pattern = containing(options.search);
    add("(p.url LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\')", pattern, pattern);
  }
  if (options.contentType) add("p.content_type LIKE ? ESCAPE '\\'", containing(options.contentType));
  if (options.pageKind) add('p.page_kind = ?', options.pageKind);
  if (options.minDepth !== undefined) add('p.depth >= ?', options.minDepth);
  if (options.maxDepth !== undefined) add('p.depth <= ?', options.maxDepth);
  if (options.minWords !== undefined) add('p.word_count >= ?', options.minWords);
  if (options.maxWords !== undefined) add('p.word_count <= ?', options.maxWords);
  if (options.hasIssues !== undefined) add(`p.fail_count + p.warn_count ${options.hasIssues ? '> 0' : '= 0'}`);
  if (options.ruleId) {
    add(
      `EXISTS (SELECT 1 FROM audit_findings f JOIN audit_rules r ON r.id = f.rule_ref
        WHERE f.page_id = p.id AND f.status IN ('fail', 'warn') AND r.rule_id = ?)`,
      options.ruleId
    );
  }
  const column = COLUMNS[options.sort ?? 'position'];
  if (!column) throw new Error(`Cannot sort pages by ${String(options.sort)}`);
  const from = `FROM audit_pages p WHERE ${where.join(' AND ')}`;
  const total = db.prepare(`SELECT COUNT(*) ${from}`).pluck().get(...params) as number;
  const rows = db
    .prepare(
      `SELECT ${SELECT} ${from}
       ORDER BY p.${column} IS NULL, p.${column} ${options.descending ? 'DESC' : 'ASC'}, p.position
       LIMIT ? OFFSET ?`
    )
    .all(...params, options.limit ?? 100, options.offset ?? 0) as Array<Record<string, unknown>>;
  return { total, pages: rows.map(hydrate) };
}

export function getPage(db: Database.Database, pageId: number): StoredPageRow | null {
  const row = db.prepare(`SELECT ${SELECT} FROM audit_pages p WHERE p.id = ?`).get(pageId) as Record<string, unknown> | undefined;
  return row ? hydrate(row) : null;
}

export function getPageByUrl(db: Database.Database, auditId: number, url: string): StoredPageRow | null {
  const row = db
    .prepare(`SELECT ${SELECT} FROM audit_pages p WHERE p.audit_id = ? AND p.url = ? ORDER BY p.position LIMIT 1`)
    .get(auditId, url) as Record<string, unknown> | undefined;
  return row ? hydrate(row) : null;
}

/** One result listed for a page */
export interface PageFinding {
  categoryId: string;
  ruleId: string;
  ruleName: string;
  status: RuleResultStatus;
  advisory: boolean;
  weight: number;
  message: string;
  /** Why it took no reading, on a not-measured one */
  reason: string | null;
  details: Record<string, unknown> | null;
}

/** What did not pass on one page: fails, then warnings, then what was not measured */
export function getPageFindings(db: Database.Database, pageId: number): PageFinding[] {
  const rows = db
    .prepare(
      `SELECT r.category_id, r.rule_id, r.rule_name, r.advisory, r.weight, f.status, f.message, f.reason, f.details_json
       FROM audit_findings f JOIN audit_rules r ON r.id = f.rule_ref
       WHERE f.page_id = ?
       ORDER BY CASE f.status WHEN 'fail' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END, r.position`
    )
    .all(pageId) as Array<{
    category_id: string;
    rule_id: string;
    rule_name: string;
    advisory: number;
    weight: number;
    status: RuleResultStatus;
    message: string;
    reason: string | null;
    details_json: string | null;
  }>;
  return rows.map((row) => ({
    categoryId: row.category_id,
    ruleId: row.rule_id,
    ruleName: row.rule_name,
    status: row.status,
    advisory: row.advisory === 1,
    weight: row.status === 'not-measured' ? 0 : row.weight,
    message: row.message,
    reason: row.reason,
    details: row.details_json ? (JSON.parse(row.details_json) as Record<string, unknown>) : null,
  }));
}

/**
 * How one rule's affected pages (failed or warned) moved between two audits.
 * Pages are matched by URL.
 */
export interface RulePageChange {
  ruleId: string;
  affected: number;
  previouslyAffected: number;
  /** In both audits, affected only now */
  appeared: number;
  /** A page in both audits, affected only before */
  fixed: number;
  /** Affected in both */
  stayed: number;
  /** Affected now, on a page the previous audit did not have */
  onNewPages: number;
  /**
   * Affected before, on a URL that is no page in the current audit: not
   * requested, no answer, or an answer other than a 2xx. Not fixed.
   */
  onGonePages: number;
  /** Affected in one audit and not measured in the other: neither new nor fixed */
  unclear: number;
}

/** A page's result for each rule that did not pass it, whichever way the audit is stored */
function outcomesSql(db: Database.Database, auditId: number): string {
  return hasRuleCounts(db, auditId)
    ? `SELECT r.rule_id, p.url, MAX(f.status <> 'not-measured') AS affected
       FROM audit_rules r JOIN audit_findings f ON f.rule_ref = r.id JOIN audit_pages p ON p.id = f.page_id
       WHERE r.audit_id = ? GROUP BY r.rule_id, p.url`
    : `SELECT rule_id, page_url AS url, MAX(NOT (COALESCE(weight, 1) = 0 OR status = 'not-measured')) AS affected
       FROM audit_results
       WHERE audit_id = ? AND (status <> 'pass' OR weight = 0) GROUP BY rule_id, page_url`;
}

/** The URLs an audit has results for; with `served`, only those that answered with a page */
function urlsSql(db: Database.Database, auditId: number, served = false): string {
  return hasRuleCounts(db, auditId)
    ? served
      ? "SELECT DISTINCT url FROM audit_pages WHERE audit_id = ? AND state = 'audited' AND (status_code IS NULL OR status_code BETWEEN 200 AND 299)"
      : "SELECT DISTINCT url FROM audit_pages WHERE audit_id = ? AND state IN ('audited', 'redirect-loop')"
    : 'SELECT DISTINCT page_url AS url FROM audit_results WHERE audit_id = ?';
}

/** Per rule, how its affected pages changed; rules with none in either audit are left out */
export function getRulePageChanges(db: Database.Database, currentAuditId: number, previousAuditId: number): RulePageChange[] {
  const rows = db
    .prepare(
      `WITH
        now AS MATERIALIZED (${outcomesSql(db, currentAuditId)}),
        was AS MATERIALIZED (${outcomesSql(db, previousAuditId)}),
        now_urls AS MATERIALIZED (${urlsSql(db, currentAuditId, true)}),
        was_urls AS MATERIALIZED (${urlsSql(db, previousAuditId)}),
        moved AS (
          SELECT n.rule_id, n.affected AS now, w.affected AS was, wu.url IS NOT NULL AS in_was, 1 AS in_now
          FROM now n
          LEFT JOIN was w ON w.rule_id = n.rule_id AND w.url = n.url
          LEFT JOIN was_urls wu ON wu.url = n.url
          UNION ALL
          SELECT w.rule_id, NULL, w.affected, 1, nu.url IS NOT NULL
          FROM was w
          LEFT JOIN now n ON n.rule_id = w.rule_id AND n.url = w.url
          LEFT JOIN now_urls nu ON nu.url = w.url
          WHERE n.url IS NULL
        )
      SELECT rule_id AS ruleId,
        SUM(now IS 1) AS affected,
        SUM(was IS 1) AS previouslyAffected,
        SUM(now IS 1 AND was IS NULL AND in_was) AS appeared,
        SUM(was IS 1 AND now IS NULL AND in_now) AS fixed,
        SUM(now IS 1 AND was IS 1) AS stayed,
        SUM(now IS 1 AND NOT in_was) AS onNewPages,
        SUM(was IS 1 AND NOT in_now) AS onGonePages,
        SUM((now IS 1 AND was IS 0) OR (was IS 1 AND now IS 0)) AS unclear
      FROM moved
      GROUP BY rule_id
      HAVING affected + previouslyAffected > 0
      ORDER BY rule_id`
    )
    .all(currentAuditId, previousAuditId, currentAuditId, previousAuditId) as RulePageChange[];
  return rows;
}

/** Page facts two audits can be compared on */
export const COMPARABLE_FACTS = [
  'statusCode',
  'finalUrl',
  'redirectTarget',
  'indexability',
  'title',
  'description',
  'h1',
  'canonical',
  'lang',
  'wordCount',
  'inlinks',
  'inSitemap',
  'mainHash',
] as const satisfies ReadonlyArray<keyof StoredPageRow>;
export type ComparableFact = (typeof COMPARABLE_FACTS)[number];

export interface FactChangeOptions {
  /** Default: all of {@link COMPARABLE_FACTS} */
  facts?: readonly ComparableFact[];
}

/** One page whose facts changed; `mainHash` says its main content did. `inSitemap` reads 1 or 0. */
export interface PageFactChange {
  url: string;
  pageId: number;
  previousPageId: number;
  changes: Array<{ fact: ComparableFact; before: string | number | null; after: string | number | null }>;
}

/**
 * Pages in both audits whose facts differ, in the current audit's crawl
 * order, with the value before and after. Pages in one audit only are not
 * changes; an audit from before schema 10 has no facts to compare.
 */
export function getPageFactChanges(
  db: Database.Database,
  currentAuditId: number,
  previousAuditId: number,
  options: FactChangeOptions = {}
): PageFactChange[] {
  const facts = options.facts ?? COMPARABLE_FACTS;
  if (facts.length === 0) return [];
  const rows = db
    .prepare(
      `SELECT n.url, n.id AS pageId, w.id AS previousPageId,
         ${facts.map((fact) => `w.${COLUMNS[fact]} AS "before_${fact}", n.${COLUMNS[fact]} AS "after_${fact}"`).join(', ')}
       FROM audit_pages n JOIN audit_pages w ON w.audit_id = ? AND w.url = n.url
       WHERE n.audit_id = ? AND (${facts.map((fact) => `n.${COLUMNS[fact]} IS NOT w.${COLUMNS[fact]}`).join(' OR ')})
       ORDER BY n.position`
    )
    .all(previousAuditId, currentAuditId) as Array<Record<string, string | number | null>>;
  return rows.map((row) => ({
    url: row['url'] as string,
    pageId: row['pageId'] as number,
    previousPageId: row['previousPageId'] as number,
    changes: facts
      .map((fact) => ({ fact, before: row[`before_${fact}`] ?? null, after: row[`after_${fact}`] ?? null }))
      .filter((change) => change.before !== change.after),
  }));
}

/** A measured number as it is described to a reader */
export interface MetricInfo {
  name: string;
  unit: MetricUnit;
  label: string;
}

/** Every number a page can have, those with a column first: the names {@link getPageMetrics} uses */
export const METRICS: readonly MetricInfo[] = [
  ...COLUMN_METRICS,
  ...PAGE_METRICS.filter(({ name }) => !COLUMN_METRICS.some((column) => column.name === name)).map(({ name, unit, label }) => ({ name, unit, label })),
];

const COLUMN_NAMES = COLUMN_METRICS.map(({ name }) => name);

/** Every number measured on a page, by metric name. A name that is missing was not measured. */
export function getPageMetrics(db: Database.Database, pageId: number): PageMetricValues {
  const values: PageMetricValues = {};
  const columns = db.prepare(`SELECT ${COLUMN_NAMES.join(', ')} FROM audit_pages WHERE id = ?`).get(pageId) as Record<string, number | null> | undefined;
  for (const [name, value] of Object.entries(columns ?? {})) if (value !== null) values[name] = value;
  const rows = db
    .prepare('SELECT m.name, v.value FROM audit_page_metrics v JOIN metrics m ON m.id = v.metric_ref WHERE v.page_id = ? ORDER BY m.id')
    .all(pageId) as Array<{ name: string; value: number }>;
  for (const { name, value } of rows) values[name] = value;
  return values;
}

/** One number that differs between two audits of a page */
export interface PageMetricChange {
  url: string;
  pageId: number;
  previousPageId: number;
  metric: string;
  before: number;
  after: number;
}

export interface MetricChangeOptions {
  /** Metric names; default: all. Response times differ on every run, so name what you compare. */
  metrics?: readonly string[];
}

/**
 * Numbers measured in both audits that differ, page by page, in the current
 * audit's crawl order. A number only one of them measured is no change:
 * read `render` and the rule filters to say why it is missing.
 */
export function getPageMetricChanges(
  db: Database.Database,
  currentAuditId: number,
  previousAuditId: number,
  options: MetricChangeOptions = {}
): PageMetricChange[] {
  const wanted = options.metrics && new Set(options.metrics);
  const columns = COLUMN_NAMES.filter((name) => !wanted || wanted.has(name));
  const names = METRICS.map(({ name }) => name).filter((name) => !(COLUMN_NAMES as string[]).includes(name) && (!wanted || wanted.has(name)));
  const both = 'FROM audit_pages n JOIN audit_pages w ON w.audit_id = @previous AND w.url = n.url';
  const parts = columns.map(
    (name) =>
      `SELECT n.position, n.url, n.id AS pageId, w.id AS previousPageId, '${name}' AS metric, w.${name} AS before, n.${name} AS after
       ${both} WHERE n.audit_id = @current AND n.${name} <> w.${name}`
  );
  if (names.length > 0) {
    parts.push(
      `SELECT n.position, n.url, n.id, w.id, m.name, wv.value, nv.value
       ${both}
       JOIN audit_page_metrics nv ON nv.page_id = n.id
       JOIN audit_page_metrics wv ON wv.page_id = w.id AND wv.metric_ref = nv.metric_ref
       JOIN metrics m ON m.id = nv.metric_ref
       WHERE n.audit_id = @current AND nv.value <> wv.value AND m.name IN (SELECT value FROM json_each(@names))`
    );
  }
  if (parts.length === 0) return [];
  const rows = db
    .prepare(`SELECT * FROM (${parts.join(' UNION ALL ')}) ORDER BY position`)
    .all({ current: currentAuditId, previous: previousAuditId, ...(names.length > 0 && { names: JSON.stringify(names) }) }) as Array<PageMetricChange & { position: number }>;
  return rows.map(({ position: _, ...change }) => change);
}
