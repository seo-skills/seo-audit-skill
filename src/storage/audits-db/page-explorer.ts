/**
 * An audit's pages, filtered, sorted and cut to a slice in SQL, with any
 * column: what the page list, `seomator pages` and every CSV of pages read.
 *
 * The fields and the filter language are in `page-explorer-model.ts`.
 */
import type Database from 'better-sqlite3';
import { COLUMN_METRICS } from '../../pages/page-metrics.js';
import { readableUrl } from '../../shared/readable-url.js';
import { pageKey } from './page-aliases.js';
import { PAGE_FIELDS, pageField, parsePageFilter, resolvePageQuery, type PageField, type PageFilter, type PageQuery, type PageRow, type PageRows } from './page-explorer-model.js';
import { inFolder, parseFolder } from './site-views-model.js';

/** Whether an audit keeps a row per page: those stored since schema 10 */
export function hasPageRows(db: Database.Database, auditId: number): boolean {
  return db.prepare('SELECT 1 FROM audit_pages WHERE audit_id = ? LIMIT 1').get(auditId) !== undefined;
}

const COLUMN_NAMES = new Set<string>(COLUMN_METRICS.map(({ name }) => name));

/** Fields that are not a column of `audit_pages` under their own name */
const EXPRESSIONS: Record<string, string> = {
  host: 'url_host(p.url)',
  protocol: "lower(substr(p.url, 1, instr(p.url, ':') - 1))",
  media_type: "NULLIF(lower(trim(CASE WHEN instr(p.content_type, ';') > 0 THEN substr(p.content_type, 1, instr(p.content_type, ';') - 1) ELSE p.content_type END)), '')",
  // Read off the address and not off `indexability`, which says noindex of a page that also names another
  canonical_to: `CASE WHEN p.state = 'audited' AND p.redirects = 0 THEN
    CASE WHEN p.canonical IS NULL OR trim(p.canonical) = '' THEN 'none' WHEN same_page(p.canonical, p.url) THEN 'self' ELSE 'other' END END`,
  // Kept as 0 when nothing answered, which is no status
  status: 'COALESCE(NULLIF(p.first_status, 0), NULLIF(p.status_code, 0))',
  final_status: 'NULLIF(p.status_code, 0)',
  // A URL that redirects and stands in for a page has that page's record
  indexability: "CASE WHEN p.redirects > 0 AND p.state = 'audited' THEN 'redirect' ELSE p.indexability END",
  indexability_reason:
    "CASE WHEN p.redirects > 0 AND p.state = 'audited' THEN 'redirects to ' || COALESCE(p.final_url, p.redirect_target) ELSE p.indexability_reason END",
  // Read apart from `indexability`, which names the first thing that keeps a page out
  robots: "CASE WHEN p.noindex IS NOT NULL THEN (CASE p.noindex WHEN 1 THEN 'noindex' ELSE 'index' END) || (CASE p.nofollow WHEN 1 THEN '-nofollow' ELSE '-follow' END) END",
  modified_days: "CAST(julianday((SELECT date(started_at) FROM audits WHERE id = @audit)) - julianday(NULLIF(p.modified_on, '')) AS INTEGER)",
  fails: 'p.fail_count',
  warnings: 'p.warn_count',
  scored_fails: 'p.fail_count - COALESCE(unscored.fails, 0)',
  scored_warnings: 'p.warn_count - COALESCE(unscored.warnings, 0)',
  advisory_fails: 'COALESCE(unscored.fails, 0)',
  advisory_warnings: 'COALESCE(unscored.warnings, 0)',
  unmeasured: 'p.not_measured_count',
  link_score: 'ls.score',
};

/**
 * What advisory checks found, by the page's position. The index of the
 * findings by check has all of it, so no finding is read.
 */
const UNSCORED = `LEFT JOIN (SELECT f.position, SUM(f.status = 'fail') AS fails, SUM(f.status = 'warn') AS warnings
    FROM audit_rules r JOIN audit_findings f ON f.rule_ref = r.id AND f.status IN ('fail', 'warn')
    WHERE r.audit_id = @audit AND r.advisory = 1 GROUP BY f.position) unscored
  ON unscored.position = p.position`;
const BY_ADVISORY = new Set(['scored_fails', 'scored_warnings', 'advisory_fails', 'advisory_warnings']);

/** Fields that count the other indexable pages with the same value, and the column it is in */
const DUPLICATES: Record<string, string> = {
  duplicates: 'content_hash',
  title_duplicates: 'title',
  description_duplicates: 'description',
  h1_duplicates: 'h1',
};
const INDEXABLE = (page: string) => `${page}.indexability = 'indexable' AND ${page}.redirects = 0`;

const extended = new WeakSet<Database.Database>();

/** The host in a URL, with its port when that is not the scheme's own; null for what is no URL */
export function urlHost(url: string): string | null {
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

/** The folder a query names, read once and not for every page */
let folder = { text: '', is: parseFolder('') };
const folderOf = (text: string) => (folder.text === text ? folder : (folder = { text, is: parseFolder(text) })).is;

/** Whether two addresses are one page, as the crawl keys them: a slash at the end or a campaign parameter aside */
const samePage = (a: string, b: string): boolean => a === b || pageKey(a) === pageKey(b);

/** The functions these queries use that SQLite does not have */
export function extend(db: Database.Database): void {
  if (extended.has(db)) return;
  // SQLite's own LIKE ignores the case of ASCII letters only
  db.function('fold_text', { deterministic: true }, (value) => (value === null ? null : foldStored(String(value))));
  db.function('url_host', { deterministic: true }, (value) => urlHost(String(value)));
  db.function('in_folder', { deterministic: true }, (url, folder) => (inFolder(String(url), folderOf(String(folder))) ? 1 : 0));
  db.function('same_page', { deterministic: true }, (a, b) => (samePage(String(a), String(b)) ? 1 : 0));
  extended.add(db);
}

/** Text as a search compares it: `İSTANBUL`, `istanbul` and `ıstanbul` are one word, and so are `Ürün` and `urun` */
export function foldText(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/ı/g, 'i');
}

/** Stored text as a search reads it: an address also as it is shown, so `çanta` finds `/%C3%A7anta` */
export function foldStored(text: string): string {
  const read = text.includes('%') ? readableUrl(text) : text;
  return foldText(read === text ? text : `${text}\n${read}`);
}

/** Everything a query's SQL is put together from */
class Query {
  private readonly joins = new Map<string, string>();
  private readonly metricIds: Map<string, number>;
  readonly params: Record<string, unknown>;
  private where: string[] = ['p.audit_id = @audit'];
  /** The checks the pages are filtered by: what `finding` is the words of */
  private readonly rules: string[];

  constructor(
    private readonly db: Database.Database,
    auditId: number,
    filters: readonly PageFilter[] = []
  ) {
    this.rules = filters.flatMap((filter) => (filter.kind === 'rule' ? filter.values : []));
    this.params = { audit: auditId };
    this.metricIds = new Map(db.prepare('SELECT name, id FROM metrics').raw().all() as Array<[string, number]>);
    extend(db);
  }

  param(value: unknown): string {
    const name = `v${Object.keys(this.params).length}`;
    this.params[name] = value;
    return `@${name}`;
  }

  /** The SQL of a field, joining what it needs. Names come from the model, never from the user. */
  expression(field: PageField): string {
    const { name } = field;
    if (name === 'link_score') {
      this.joins.set('ls', 'LEFT JOIN (SELECT url, MAX(score) AS score FROM audit_link_scores WHERE audit_id = @audit GROUP BY url) ls ON ls.url = p.url');
    }
    if (BY_ADVISORY.has(name)) this.joins.set('unscored', UNSCORED);
    if (name === 'finding') {
      if (this.rules.length === 0) return 'NULL';
      return `(SELECT group_concat(f.message, ' · ') FROM audit_findings f JOIN audit_rules r ON r.id = f.rule_ref
        WHERE f.page_id = p.id AND f.status <> 'pass' AND r.rule_id IN (SELECT value FROM json_each(${this.param(JSON.stringify(this.rules))})))`;
    }
    const same = DUPLICATES[name];
    if (same) {
      this.joins.set(
        name,
        `LEFT JOIN (SELECT d.${same} AS value, COUNT(*) AS n FROM audit_pages d
           WHERE d.audit_id = @audit AND ${INDEXABLE('d')} AND d.${same} IS NOT NULL GROUP BY d.${same}) ${name}
         ON ${name}.value = p.${same}`
      );
      return `CASE WHEN ${INDEXABLE('p')} AND p.${same} IS NOT NULL THEN ${name}.n - 1 END`;
    }
    if (EXPRESSIONS[name]) return `(${EXPRESSIONS[name]})`;
    if (field.type !== 'number' || COLUMN_NAMES.has(name)) return `p.${name}`;
    const metric = this.metricIds.get(name);
    return metric === undefined ? 'NULL' : `(SELECT v.value FROM audit_page_metrics v WHERE v.page_id = p.id AND v.metric_ref = ${metric})`;
  }

  filter(filter: PageFilter): void {
    this.where.push(this.condition(filter));
  }

  /** A filter as SQL, joining what it needs */
  condition(filter: PageFilter): string {
    if (filter.kind === 'rule') {
      const status = { issue: "'fail', 'warn'", fail: "'fail'", warn: "'warn'", not_measured: "'not-measured'" }[filter.name];
      return `p.id IN (SELECT f.page_id FROM audit_rules r JOIN audit_findings f ON f.rule_ref = r.id AND f.status IN (${status})
          WHERE r.audit_id = @audit AND r.rule_id IN (SELECT value FROM json_each(${this.param(JSON.stringify(filter.values))})))`;
    }
    if (filter.kind === 'folder') {
      return `in_folder(p.url, ${this.param(filter.values[0])})`;
    }
    const { field, op, values } = filter;
    const x = this.expression(field);
    if (op === ':empty') return field.type === 'text' ? `(${x} IS NULL OR trim(${x}) = '')` : `${x} IS NULL`;
    if (op === ':set') return field.type === 'text' ? `trim(${x}) <> ''` : `${x} IS NOT NULL`;
    if (field.list && (op === '=' || op === '!=')) {
      const has = `instr(', ' || COALESCE(${x}, '') || ', ', ${this.param(`, ${values[0]!.toLowerCase()}, `)})`;
      return `${has} ${op === '=' ? '> 0' : '= 0'}`;
    }
    if (field.type === 'text') {
      if (op === '=') return `${x} = ${this.param(values[0])}`;
      // A page without the text does not contain it, and is not it
      if (op === '!=') return `${x} IS NOT ${this.param(values[0])}`;
      return `${op === '~' ? '' : 'NOT '}instr(COALESCE(fold_text(${x}), ''), ${this.param(foldText(values[0]!))}) ${op === '~' ? '> 0' : ''}`;
    }
    if (field.type === 'yesno') return `${x} IN (${values.map((value) => (value === 'yes' ? 1 : 0)).join(', ')})`;
    if (op === '=' || op === '!=') {
      // Pages with no value are neither the value nor known to be another
      const any = values.map((value) => {
        if (field.type === 'choice') return `${x} = ${this.param(value)}`;
        const from = /^([1-5])xx$/i.exec(value);
        return from ? `${x} BETWEEN ${Number(from[1]) * 100} AND ${Number(from[1]) * 100 + 99}` : `${x} = ${this.param(Number(value))}`;
      });
      return op === '=' ? `(${any.join(' OR ')})` : `NOT (${any.join(' OR ')})`;
    }
    return `${x} ${op} ${this.param(Number(values[0]))}`;
  }

  search(text: string): void {
    const words = this.param(foldText(text));
    this.where.push(`(instr(fold_text(p.url), ${words}) > 0 OR instr(fold_text(COALESCE(p.title, '')), ${words}) > 0)`);
  }

  only(condition: string): void {
    this.where.push(condition);
  }

  /** `FROM … WHERE …`, once every field used has been asked for */
  get from(): string {
    return `FROM audit_pages p ${[...this.joins.values()].join(' ')} WHERE ${this.where.join(' AND ')}`;
  }

  pluck<T>(sql: string): T[] {
    return this.db.prepare(sql).pluck().all(this.params) as T[];
  }
}

/** The ids of the matching pages, in order: small even for the largest crawl */
export function findPages(db: Database.Database, auditId: number, request: PageQuery): number[] {
  const { filters, search, sort } = resolvePageQuery(request);
  const query = new Query(db, auditId, filters);
  for (const filter of filters) query.filter(filter);
  if (search) query.search(search);
  let order = 'p.position';
  if (sort) {
    const x = query.expression(sort.field);
    // Pages without a value come last either way; ties stay in crawl order
    order = `${x} IS NULL, ${x}${sort.field.type === 'text' ? ' COLLATE NOCASE' : ''} ${sort.descending ? 'DESC' : 'ASC'}, p.position`;
  }
  return query.pluck<number>(`SELECT p.id ${query.from} ORDER BY ${order}`);
}

/** The asked columns of the pages with these ids, in the ids' order. `filters` are the ones the pages were found by. */
export function readPages(db: Database.Database, auditId: number, ids: readonly number[], columns: readonly PageField[], filters: readonly PageFilter[] = []): PageRow[] {
  const query = new Query(db, auditId, filters);
  const wanted = columns.some(({ name }) => name === 'url') ? columns : [PAGE_FIELDS.find(({ name }) => name === 'url')!, ...columns];
  const select = wanted.map((field) => `${query.expression(field)} AS "${field.name}"`).join(', ');
  query.only(`p.id IN (SELECT value FROM json_each(${query.param(JSON.stringify(ids))}))`);
  const rows = new Map(
    (db.prepare(`SELECT p.id AS "#", ${select} ${query.from}`).all(query.params) as Array<Record<string, string | number | null>>).map(({ '#': id, ...row }) => [id as number, row as PageRow])
  );
  const yesno = wanted.filter((field) => field.type === 'yesno').map(({ name }) => name);
  return ids.flatMap((id) => {
    const row = rows.get(id);
    if (!row) return [];
    for (const name of yesno) if (row[name] !== null) row[name] = row[name] === 1;
    return [row];
  });
}

/**
 * One slice of an audit's pages, with how many match
 *
 * @throws {PageQueryError} When the query names a field, view or value that does not exist
 */
export function explorePages(db: Database.Database, auditId: number, request: PageQuery = {}): PageRows {
  const { columns, filters } = resolvePageQuery(request);
  const ids = findPages(db, auditId, request);
  const { limit = 100, offset = 0 } = request;
  const slice = ids.slice(offset, limit < 0 ? undefined : offset + limit);
  return { total: ids.length, columns: columns.map(({ name }) => name), rows: readPages(db, auditId, slice, columns, filters) };
}

/** Where a page is in a list of pages, and what is before and after it; `urls` are the ways its address is written */
export function placeOfPage(
  db: Database.Database,
  auditId: number,
  request: PageQuery,
  urls: readonly string[]
): { total: number; position: number | null; previous: string | null; next: string | null } {
  const ids = findPages(db, auditId, request);
  const idOf = db.prepare('SELECT id FROM audit_pages WHERE audit_id = ? AND url = ?').pluck();
  const own = urls.map((url) => idOf.get(auditId, url) as number | undefined).find((id) => id !== undefined);
  const position = own === undefined ? -1 : ids.indexOf(own);
  const urlAt = (at: number) => (ids[at] === undefined ? null : (db.prepare('SELECT url FROM audit_pages WHERE id = ?').pluck().get(ids[at]) as string));
  return position < 0
    ? { total: ids.length, position: null, previous: null, next: null }
    : { total: ids.length, position, previous: urlAt(position - 1), next: urlAt(position + 1) };
}

/** How many pages match, without reading one */
export function countPages(db: Database.Database, auditId: number, request: PageQuery): number {
  const { filters, search } = resolvePageQuery(request);
  const query = new Query(db, auditId, filters);
  for (const filter of filters) query.filter(filter);
  if (search) query.search(search);
  return query.pluck<number>(`SELECT COUNT(*) ${query.from}`)[0]!;
}

/** An audit's rows: every URL it requested, and those of them that answered with a file. The rest are its pages, which is what `pagesAudited` counts. */
export interface UrlCounts {
  total: number;
  files: number;
}

/** Null when the audit kept no row per page */
export const urlCounts = (db: Database.Database, auditId: number): UrlCounts | null =>
  hasPageRows(db, auditId) ? { total: countPages(db, auditId, {}), files: countPages(db, auditId, { filters: ['state=not-html'] }) } : null;

/** SQLite takes 2,000 columns; past a few hundred they are asked for in turns */
const COUNTED_AT_ONCE = 250;

/**
 * How many pages match each list of filters, in one reading of the pages.
 * The conditions are the ones {@link findPages} runs, so a list opened with
 * the same filters has as many rows.
 *
 * @throws {PageQueryError}
 */
export function countEach(db: Database.Database, auditId: number, lists: ReadonlyArray<readonly string[]>): number[] {
  const keys = lists.map((filters) => JSON.stringify(filters));
  const distinct = [...new Map(keys.map((key, index) => [key, lists[index]!]))];
  const counts = new Map<string, number>();
  for (let from = 0; from < distinct.length; from += COUNTED_AT_ONCE) {
    const part = distinct.slice(from, from + COUNTED_AT_ONCE);
    const query = new Query(db, auditId);
    const columns = part.map(([, filters]) => {
      const all = filters.map((filter) => `(${query.condition(parsePageFilter(filter))})`);
      return all.length === 0 ? 'COUNT(*)' : `COUNT(CASE WHEN ${all.join(' AND ')} THEN 1 END)`;
    });
    const row = db.prepare(`SELECT ${columns.join(', ')} ${query.from}`).raw().get(query.params) as number[];
    part.forEach(([key], index) => counts.set(key, row[index]!));
  }
  return keys.map((key) => counts.get(key)!);
}

/** Every value of a field on the matching pages, with how many have it: most first */
export function valuesOf(db: Database.Database, auditId: number, name: string, filters: readonly string[] = []): Array<{ value: string | number; count: number }> {
  const query = new Query(db, auditId);
  for (const filter of filters) query.filter(parsePageFilter(filter));
  const x = query.expression(pageField(name)!);
  query.only(`${x} IS NOT NULL AND ${x} <> ''`);
  return db.prepare(`SELECT ${x} AS value, COUNT(*) AS count ${query.from} GROUP BY 1 ORDER BY 2 DESC, 1`).all(query.params) as Array<{ value: string | number; count: number }>;
}

/** Of these fields, the ones at least one page has a value for */
export function knownFields(db: Database.Database, auditId: number, names: readonly string[]): Set<string> {
  const query = new Query(db, auditId);
  const row = db.prepare(`SELECT ${names.map((name) => `MAX(${query.expression(pageField(name)!)} IS NOT NULL)`).join(', ')} ${query.from}`).raw().get(query.params) as Array<number | null>;
  return new Set(names.filter((_, index) => row[index] === 1));
}

/** The hosts of an audit's pages, most pages first */
export function hostCounts(db: Database.Database, auditId: number): Array<{ host: string; count: number }> {
  extend(db);
  return db
    .prepare('SELECT url_host(url) AS host, COUNT(*) AS count FROM audit_pages WHERE audit_id = ? GROUP BY 1 HAVING host IS NOT NULL ORDER BY 2 DESC, 1')
    .all(auditId) as Array<{ host: string; count: number }>;
}

/** Fields at least one page of the audit has a value for: a column that is empty throughout is said to be */
export function measuredFields(db: Database.Database, auditId: number): string[] {
  const query = new Query(db, auditId);
  const stored = new Set(
    db
      .prepare(
        `SELECT m.name FROM metrics m WHERE EXISTS (
           SELECT 1 FROM audit_pages p JOIN audit_page_metrics v ON v.page_id = p.id AND v.metric_ref = m.id WHERE p.audit_id = ?)`
      )
      .pluck()
      .all(auditId) as string[]
  );
  const own = PAGE_FIELDS.filter((field) => field.type !== 'number' || COLUMN_NAMES.has(field.name) || EXPRESSIONS[field.name]);
  const counts = db.prepare(`SELECT ${own.map((field) => `COUNT(${query.expression(field)}) AS "${field.name}"`).join(', ')} ${query.from}`).get(query.params) as Record<string, number>;
  return PAGE_FIELDS.filter(({ name }) => (counts[name] ?? 0) > 0 || stored.has(name) || name in DUPLICATES || name === 'finding').map(({ name }) => name);
}
