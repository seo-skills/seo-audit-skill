/**
 * Reading every link of an audit: one by one, by the URL they lead to and by
 * their text. The three lists are groupings of the same rows (`matching`), so
 * a number in one is as many rows in another.
 *
 * A crawl can have a million of them. A list is first read as numbers, row
 * ids and counts, in the order asked for; what the rows say is read for the
 * ones on the slice, or for a file a batch at a time.
 */
import type Database from 'better-sqlite3';
import { LINK_FLAGS } from './link-store.js';
import {
  ANCHOR,
  CANONICAL,
  LINK,
  NOT_FOLLOWED,
  REDIRECT,
  REPEATED,
  SELF,
  SOURCE,
  TARGET,
  VERDICT,
  direction,
  linkRow,
  statusCondition,
  targetConditions,
  targetOf,
  type LinkSql,
  type SourceSql,
  type TargetSql,
} from './links.js';
import {
  checkAllLinksQuery,
  LINK_CHECKS,
  LINK_TYPES,
  type AllLinksCounts,
  type AllLinksQuery,
  type AnchorNumbers,
  type AnchorSummary,
  type LinkCheckCounts,
  type LinkRow,
  type TargetSummary,
} from './links-model.js';
import { pageAliases, pageKey } from './page-aliases.js';
import { extend, foldText } from './page-explorer.js';

type Params = Record<string, unknown>;

/** By linked URL: the link indexes hold all these joins need but the link's own row, so nothing is read in random order */
const LINKS = `FROM audit_link_targets t CROSS JOIN audit_links l ON l.target_id = t.id CROSS JOIN audit_link_edges e ON e.link_id = l.id`;
/** By page, in the order of the crawl: a slice of it ends where it is full */
const PAGES = `FROM audit_pages s CROSS JOIN audit_link_edges e ON e.page_id = s.id CROSS JOIN audit_links l ON l.id = e.link_id CROSS JOIN audit_link_targets t ON t.id = l.target_id`;
const POSITION = 's.position, e.position';

/**
 * Links of a page the crawl has only under a URL that redirects to it, to its
 * own address: links to itself, as `readLinks` has them.
 */
function standInLinks(db: Database.Database, auditId: number): Array<[page: number, target: number]> {
  const { leading, repeated } = pageAliases(db, auditId);
  const onPage = db.prepare('SELECT DISTINCT t.id, t.url FROM audit_link_edges e CROSS JOIN audit_links l ON l.id = e.link_id CROSS JOIN audit_link_targets t ON t.id = l.target_id WHERE e.page_id = ?');
  const found: Array<[number, number]> = [];
  for (const [page, rows] of leading) {
    for (const id of rows) {
      if (repeated.has(id)) continue;
      for (const { id: target, url } of onPage.all(id) as Array<{ id: number; url: string }>) if (pageKey(url) === page) found.push([id, target]);
    }
  }
  return found;
}

/** Which rows are repeats and links to the page itself, and the values that say so */
function kinds(db: Database.Database, auditId: number): { self: string; params: Params } {
  const own = standInLinks(db, auditId);
  return {
    self: own.length === 0 ? SELF : `(${SELF} OR (l.type <> ${REDIRECT} AND (e.page_id, t.id) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(@own))))`,
    params: { audit: auditId, repeated: JSON.stringify([...pageAliases(db, auditId).repeated]), ...(own.length > 0 && { own: JSON.stringify(own) }) },
  };
}

/** The conditions a link meets under a query; that on `check` stands apart, for the count of each */
function matching(db: Database.Database, auditId: number, query: AllLinksQuery): { where: string; check: string; params: Params } {
  checkAllLinksQuery(query);
  extend(db);
  const { self, params } = kinds(db, auditId);
  const { list = 'links', check, scope, ...asked } = query;
  const where = ['t.audit_id = @audit', ...targetConditions({ scope }, params)];
  where.push(asked.type ? `l.type = ${LINK_TYPES.indexOf(asked.type)}` : ANCHOR);
  if (!asked.repeated) where.push(`NOT ${REPEATED}`);
  // A repeat is only that, whatever it links to
  if (!asked.self) where.push(asked.repeated ? `(${REPEATED} OR NOT ${self})` : `NOT ${self}`);
  if (asked.rel) where.push(asked.rel === 'followed' ? `l.flags & ${NOT_FOLLOWED} = 0` : `l.flags & ${LINK_FLAGS[asked.rel]} <> 0`);
  if (asked.placement) where.push(`l.flags & ${LINK_FLAGS.navigation} ${asked.placement === 'navigation' ? '<>' : '='} 0`);
  if (asked.status) where.push(statusCondition('t.status', asked.status, params));
  if (asked.target) {
    params['target'] = asked.target;
    where.push('t.url = @target');
  }
  if (asked.anchor) {
    params['anchor'] = asked.anchor;
    where.push('l.anchor = @anchor');
  }
  if (asked.withoutAnchor) where.push("l.anchor = ''");
  if (list === 'anchors') where.push(ANCHOR);
  if (asked.search) {
    params['search'] = foldText(asked.search);
    const has = (column: string) => `instr(fold_text(${column}), @search) > 0`;
    // Each address and text is folded once, not on every link that has it
    const inUrl = `t.id IN (SELECT id FROM audit_link_targets WHERE audit_id = @audit AND ${has('url')})`;
    const inAnchor = `l.id IN (SELECT id FROM audit_links WHERE audit_id = @audit AND ${has('anchor')})`;
    const inSource = `e.page_id IN (SELECT id FROM audit_pages WHERE audit_id = @audit AND ${has('url')})`;
    where.push({ links: `(${inUrl} OR ${inAnchor} OR ${inSource})`, targets: inUrl, anchors: inAnchor }[list]);
  }
  return { where: where.join(' AND '), check: targetConditions({ check }, params).join('') || '1', params };
}

/** The numbers of every row, one row after another, in one array: a million rows are 16 MB, not a million objects */
function numbersOf(db: Database.Database, sql: string, params: Params, width: number): Float64Array {
  let numbers = new Float64Array(1024 * width);
  let used = 0;
  for (const row of db.prepare(sql).raw().iterate(params) as IterableIterator<number[]>) {
    if (used === numbers.length) {
      const larger = new Float64Array(numbers.length * 2);
      larger.set(numbers);
      numbers = larger;
    }
    numbers.set(row, used);
    used += width;
  }
  return numbers.subarray(0, used);
}

/** Counts of finished audits, which do not change: moving through a list asks for the same ones each time */
const known = new WeakMap<Database.Database, Map<string, unknown>>();
const REMEMBERED = 100;

function remembered<T>(db: Database.Database, auditId: number, of: unknown, make: () => T): T {
  // By its public id: a row id can be given again once its audit is deleted
  const name = db.prepare("SELECT audit_id FROM audits WHERE id = ? AND links_state = 'complete'").pluck().get(auditId) as string | undefined;
  if (name === undefined) return make();
  let cache = known.get(db);
  if (!cache) known.set(db, (cache = new Map()));
  const key = `${name} ${JSON.stringify(of)}`;
  if (!cache.has(key)) {
    const made = make();
    if (cache.size >= REMEMBERED) cache.clear();
    cache.set(key, made);
  }
  return cache.get(key) as T;
}

const count = (condition: string) => `COALESCE(SUM(${condition}), 0)`;

/** What the audit has of links before any filter */
export const countAllLinks = (db: Database.Database, auditId: number): AllLinksCounts =>
  remembered(db, auditId, 'counts', () => {
    const { self, params } = kinds(db, auditId);
    const link = (condition: string) => count(`(${condition}) * others`);
    const counted = db
      .prepare(
        `SELECT ${link('a')} AS links, COUNT(DISTINCT CASE WHEN a AND others > 0 THEN target_id END) AS targets,
          ${link(`a AND flags & ${NOT_FOLLOWED} = 0`)} AS followed, ${link(`a AND flags & ${LINK_FLAGS.nofollow} <> 0`)} AS nofollow,
          ${link('a AND internal')} AS internal, ${link('a AND NOT internal')} AS external,
          ${link("a AND verdict = 'broken'")} AS broken, ${link("a AND verdict = 'unverified'")} AS unverified, ${link("a AND verdict = 'not-checked'")} AS notChecked,
          ${link('a AND redirects_to IS NOT NULL')} AS redirected, ${count('own')} AS self,
          ${link(`type = ${CANONICAL}`)} AS canonicals, ${link(`type = ${REDIRECT}`)} AS redirects, ${count('repeated')} AS repeated
         FROM (SELECT *, edges - own - repeated AS others FROM (
           SELECT ${ANCHOR} AS a, l.type, l.flags, t.id AS target_id, t.internal, ${VERDICT} AS verdict, t.redirects_to,
             COUNT(*) AS edges, SUM(${REPEATED}) AS repeated, SUM(NOT ${REPEATED} AND ${self}) AS own
           ${LINKS} WHERE t.audit_id = @audit GROUP BY l.id))`
      )
      .get(params) as Omit<AllLinksCounts, 'pages'>;
    const pages = db
      .prepare(
        `SELECT COUNT(*) FROM audit_pages s WHERE s.audit_id = @audit AND EXISTS (
          SELECT 1 FROM audit_link_edges e CROSS JOIN audit_links l ON l.id = e.link_id CROSS JOIN audit_link_targets t ON t.id = l.target_id
          WHERE e.page_id = s.id AND ${ANCHOR} AND NOT ${REPEATED} AND NOT ${self})`
      )
      .pluck()
      .get(params) as number;
    return { ...counted, pages };
  });

const CHECKS = [...LINK_CHECKS, 'redirect', 'all'] as const;

/** Rows the list has with each check, and the links behind those of the query's own */
export function countAllLinkRows(db: Database.Database, auditId: number, query: AllLinksQuery): { checks: LinkCheckCounts; links: number } {
  checkAllLinksQuery(query);
  const { limit: _slice, offset: _from, sort: _order, ...asked } = query;
  return remembered(db, auditId, asked, () => readRowCounts(db, auditId, asked));
}

function readRowCounts(db: Database.Database, auditId: number, query: AllLinksQuery): { checks: LinkCheckCounts; links: number } {
  const { where, params } = matching(db, auditId, { ...query, check: undefined });
  const { list = 'links', check = 'all' } = query;
  const meets = { redirect: 't.redirects_to IS NOT NULL', all: '1' } as Record<string, string>;
  const sums = CHECKS.map((name, i) => `SUM(${meets[name] ?? `${VERDICT} = '${name}'`}) AS c${i}`);
  // A URL or a text is a row of a check's list when any of its links is
  const rows = CHECKS.map((_, i) => count(list === 'links' ? `c${i}` : `c${i} > 0`));
  const [links, ...counts] = db
    .prepare(
      `SELECT ${count(`c${CHECKS.indexOf(check)}`)}, ${rows.join(', ')}
       FROM (SELECT ${sums.join(', ')} ${LINKS} WHERE ${where}${list === 'anchors' ? " AND l.anchor <> ''" : ''} GROUP BY ${list === 'anchors' ? 'l.anchor' : 't.id'})`
    )
    .raw()
    .get(params) as number[];
  return { links: links!, checks: Object.fromEntries(CHECKS.map((name, i) => [name, counts[i]])) as LinkCheckCounts };
}

/** The links without a text among those a query leaves, whatever text it searches for */
export function countWithoutAnchor(db: Database.Database, auditId: number, query: AllLinksQuery): AnchorNumbers {
  const { where, check, params } = matching(db, auditId, { ...query, list: 'anchors', search: undefined });
  return db.prepare(`SELECT COUNT(*) AS links, COUNT(DISTINCT e.page_id) AS pages, COUNT(DISTINCT t.id) AS targets ${LINKS} WHERE ${where} AND ${check} AND l.anchor = ''`).get(params) as AnchorNumbers;
}

/** The rows of a list, read when asked for */
export interface LinkRows<Row> {
  length: number;
  /** @throws When the audit was deleted since the list was read */
  read: (from: number, to: number) => Row[];
}

/** Each row by its numbers, the first of them its id */
function rowsBy<Row>(numbers: Float64Array, width: number, one: (row: Float64Array) => Row | undefined): LinkRows<Row> {
  return {
    length: numbers.length / width,
    read: (from, to) =>
      Array.from({ length: Math.max(0, Math.min(to, numbers.length / width) - from) }, (_, i) => {
        const row = one(numbers.subarray((from + i) * width, (from + i + 1) * width));
        // A file that silently lacks rows is worse than none
        if (row === undefined) throw new Error('The audit was deleted while its links were being read.');
        return row;
      }),
  };
}

const sliced = (query: AllLinksQuery, params: Params): Params => ({ ...params, limit: query.limit === undefined ? 100 : query.limit < 0 ? -1 : query.limit, offset: query.offset ?? 0 });
const SLICE = 'LIMIT @limit OFFSET @offset';
const sortOf = (query: AllLinksQuery, fallback: string) => {
  const sort = query.sort ?? fallback;
  return { by: sort.replace(/^-/, ''), way: direction(sort) };
};

/** @throws {PageQueryError} When the query names a value that does not exist */
export function findAllLinks(db: Database.Database, auditId: number, query: AllLinksQuery): LinkRows<LinkRow> {
  const { where, check, params } = matching(db, auditId, query);
  const { by, way } = sortOf(query, 'position');
  const key = {
    source: `s.url COLLATE NOCASE ${way}, `,
    url: `t.url COLLATE NOCASE ${way}, `,
    anchor: `l.anchor = '', l.anchor COLLATE NOCASE ${way}, `,
    status: `t.status IS NULL, t.status ${way}, `,
    type: `l.type ${way}, `,
  }[by];
  const numbers = numbersOf(
    db,
    key
      ? `SELECT e.page_id, e.position ${LINKS} CROSS JOIN audit_pages s ON s.id = e.page_id WHERE ${where} AND ${check} ORDER BY ${key}${POSITION} ${SLICE}`
      : `SELECT e.page_id, e.position ${PAGES} WHERE s.audit_id = @audit AND ${where} AND ${check} ORDER BY s.position ${way}, e.position ${way} ${SLICE}`,
    sliced(query, params),
    2
  );
  const link = db.prepare(`SELECT ${SOURCE}, ${TARGET}, ${LINK} ${PAGES} WHERE s.id = ? AND e.position = ?`);
  return rowsBy(numbers, 2, ([page, position]) => {
    const row = link.get(page, position) as (SourceSql & TargetSql & LinkSql) | undefined;
    return row && linkRow(row);
  });
}

/** @throws {PageQueryError} When the query names a value that does not exist */
export function findTargets(db: Database.Database, auditId: number, query: AllLinksQuery): LinkRows<TargetSummary> {
  const { where, check, params } = matching(db, auditId, { ...query, list: 'targets' });
  const { by, way } = sortOf(query, '-links');
  const key = { url: 't.url COLLATE NOCASE', status: 't.status' }[by] ?? by;
  const numbers = numbersOf(
    db,
    `SELECT t.id, COUNT(*) AS links, COUNT(DISTINCT e.page_id) AS pages, SUM(l.flags & ${LINK_FLAGS.nofollow} <> 0) AS nofollow, COUNT(DISTINCT NULLIF(l.anchor, '')) AS anchors
     ${LINKS} WHERE ${where} AND ${check} GROUP BY t.id ORDER BY ${key} IS NULL, ${key} ${way}, t.url ${SLICE}`,
    sliced(query, params),
    5
  );
  const target = db.prepare(`SELECT ${TARGET} FROM audit_link_targets t WHERE t.id = ?`);
  return rowsBy(numbers, 5, ([id, links, pages, nofollow, anchors]) => {
    const row = target.get(id) as TargetSql | undefined;
    return row && { target: targetOf(row), links: links!, pages: pages!, nofollow: nofollow!, anchors: anchors! };
  });
}

/** The texts of the links; those without one are in `countWithoutAnchor`. @throws {PageQueryError} When the query names a value that does not exist */
export function findAnchors(db: Database.Database, auditId: number, query: AllLinksQuery): LinkRows<AnchorSummary> {
  const { where, check, params } = matching(db, auditId, { ...query, list: 'anchors' });
  const { by, way } = sortOf(query, '-links');
  const key = by === 'anchor' ? 'l.anchor COLLATE NOCASE' : by;
  const numbers = numbersOf(
    db,
    `SELECT MIN(l.id), COUNT(*) AS links, COUNT(DISTINCT e.page_id) AS pages, COUNT(DISTINCT t.id) AS targets, SUM(l.type = ${LINK_TYPES.indexOf('image')}) AS images
     ${LINKS} WHERE ${where} AND ${check} AND l.anchor <> '' GROUP BY l.anchor ORDER BY ${key} ${way}, l.anchor ${SLICE}`,
    sliced(query, params),
    5
  );
  const text = db.prepare(`SELECT l.anchor, ${TARGET} FROM audit_links l CROSS JOIN audit_link_targets t ON t.id = l.target_id WHERE l.id = ?`);
  return rowsBy(numbers, 5, ([id, links, pages, targets, images]) => {
    const row = text.get(id) as (TargetSql & { anchor: string }) | undefined;
    return row && { anchor: row.anchor, links: links!, pages: pages!, targets: targets!, images: images!, onlyTarget: targets === 1 ? targetOf(row) : null };
  });
}
