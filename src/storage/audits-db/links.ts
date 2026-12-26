/**
 * Reading an audit's links: those to a page, those on it, and the linked
 * URLs with a problem. The tables are described in `link-store.ts`.
 *
 * The joins are written in the order they have to run (`CROSS JOIN` keeps
 * SQLite from reordering them): it has no statistics on these tables, and
 * the wrong order reads every edge of every audit.
 */
import type Database from 'better-sqlite3';
import { LINK_FLAGS, type LinksState } from './link-store.js';
import { extend, foldText } from './page-explorer.js';
import {
  checkLinkQuery,
  checkLinkTargetQuery,
  LINK_TYPES,
  statusRange,
  type LinkCheck,
  type LinkCounts,
  type LinkQuery,
  type LinkRow,
  type LinkTargetQuery,
  type LinkTargetRow,
} from './links-model.js';

/** What the audit has of its links; null when an older version stored it */
export const getLinksState = (db: Database.Database, auditId: number): LinksState | null =>
  (db.prepare('SELECT links_state FROM audits WHERE id = ?').pluck().get(auditId) as LinksState | null | undefined) ?? null;

/** What an address is in an audit: a page it requested, a URL it found links to, or both */
export interface LinkedUrl {
  url: string;
  /** `audit_pages.id` of the page at exactly this address */
  pageId: number | null;
  /** `audit_link_targets.id` of every form of it that is linked */
  targetIds: number[];
}

/** @param forms - Spellings of one address; the first the audit knows is taken */
export function findLinkedUrl(db: Database.Database, auditId: number, forms: readonly string[]): LinkedUrl | null {
  const pageAt = db.prepare('SELECT id FROM audit_pages WHERE audit_id = ? AND url = ?').pluck();
  const targets = db.prepare('SELECT id FROM audit_link_targets WHERE audit_id = @audit AND (url = @url OR page_id = @page)').pluck();
  for (const url of forms) {
    const pageId = (pageAt.get(auditId, url) as number | undefined) ?? null;
    const targetIds = targets.all({ audit: auditId, url, page: pageId }) as number[];
    if (pageId !== null || targetIds.length > 0) return { url, pageId, targetIds };
  }
  return null;
}

const NOT_FOLLOWED = LINK_FLAGS.nofollow | LINK_FLAGS.sponsored | LINK_FLAGS.ugc;
const REDIRECT = LINK_TYPES.indexOf('redirect');
/** A page that redirects to another form of itself still leads somewhere */
const SELF = `(t.page_id IS e.page_id AND l.type <> ${REDIRECT})`;
const VERDICT = "COALESCE(t.verdict, 'not-checked')";
const SOURCE_STATUS = 'COALESCE(NULLIF(s.first_status, 0), NULLIF(s.status_code, 0))';
const SOURCE = `s.url AS source_url, ${SOURCE_STATUS} AS source_status,
  CASE WHEN s.redirects > 0 THEN COALESCE(s.final_url, s.redirect_target) END AS source_redirects_to`;
const TARGET = `t.url AS target_url, t.internal, ${VERDICT} AS verdict, t.status, t.redirects_to, t.reason,
  (SELECT p.url FROM audit_pages p WHERE p.id = t.page_id) AS page_url`;
const LINK = 'l.type, l.flags, l.anchor';

interface TargetSql {
  target_url: string;
  internal: number;
  verdict: LinkCheck;
  status: number | null;
  redirects_to: string | null;
  reason: string | null;
  page_url: string | null;
}
interface SourceSql {
  source_url: string;
  source_status: number | null;
  source_redirects_to: string | null;
}
interface LinkSql {
  type: number;
  flags: number;
  anchor: string;
}

const targetOf = (row: TargetSql): LinkRow['target'] => ({
  url: row.target_url,
  internal: row.internal === 1,
  check: row.verdict,
  status: row.status,
  redirectsTo: row.redirects_to,
  reason: row.reason,
  page: row.page_url,
});
const sourceOf = (row: SourceSql): LinkRow['source'] => ({ url: row.source_url, status: row.source_status, redirectsTo: row.source_redirects_to });
const linkOf = ({ type, flags, anchor }: LinkSql) => ({
  anchor,
  type: LINK_TYPES[type]!,
  placement: flags & LINK_FLAGS.navigation ? ('navigation' as const) : ('content' as const),
});

/** Conditions on the linked URL, and the values they name */
function targetConditions(query: Pick<LinkTargetQuery, 'scope' | 'check'>, params: Record<string, unknown>): string[] {
  const where: string[] = [];
  if (query.scope) where.push(`t.internal = ${query.scope === 'internal' ? 1 : 0}`);
  if (query.check === 'redirect') where.push('t.redirects_to IS NOT NULL');
  // While a crawl runs nothing is known of a URL yet, stored as NULL
  else if (query.check === 'not-checked') where.push("(t.verdict = 'not-checked' OR t.verdict IS NULL)");
  else if (query.check) {
    params['check'] = query.check;
    where.push('t.verdict = @check');
  }
  return where;
}

function statusCondition(expression: string, status: string, params: Record<string, unknown>): string {
  [params['statusFrom'], params['statusTo']] = statusRange(status);
  return `${expression} BETWEEN @statusFrom AND @statusTo`;
}

const direction = (sort: string) => (sort.startsWith('-') ? 'DESC' : 'ASC');
const slice = ({ limit = 100, offset = 0 }: { limit?: number; offset?: number }) => ({ limit: limit < 0 ? -1 : limit, offset });

/**
 * The links to an address or on its page, filtered, sorted and cut to a slice
 *
 * @throws {PageQueryError} When the query names a value that does not exist
 */
export function readLinks(db: Database.Database, linked: LinkedUrl, query: LinkQuery): { total: number; counts: LinkCounts; rows: LinkRow[] } {
  checkLinkQuery(query);
  extend(db);
  const incoming = (query.direction ?? 'in') === 'in';
  const params: Record<string, unknown> = incoming ? { targets: JSON.stringify(linked.targetIds) } : { page: linked.pageId };
  const from = incoming
    ? `FROM audit_link_targets t CROSS JOIN audit_links l ON l.target_id = t.id CROSS JOIN audit_link_edges e ON e.link_id = l.id
       CROSS JOIN audit_pages s ON s.id = e.page_id WHERE t.id IN (SELECT value FROM json_each(@targets))`
    : `FROM audit_link_edges e CROSS JOIN audit_links l ON l.id = e.link_id CROSS JOIN audit_link_targets t ON t.id = l.target_id
       CROSS JOIN audit_pages s ON s.id = e.page_id WHERE e.page_id = @page`;
  const sum = (condition: string) => `COALESCE(SUM(NOT ${SELF} AND ${condition}), 0)`;
  const counts = db
    .prepare(
      `SELECT ${sum('1')} AS links, COUNT(DISTINCT CASE WHEN NOT ${SELF} THEN ${incoming ? 'e.page_id' : 't.id'} END) AS pages,
        ${sum(`l.flags & ${NOT_FOLLOWED} = 0`)} AS followed, ${sum(`l.flags & ${LINK_FLAGS.nofollow} <> 0`)} AS nofollow,
        ${sum('t.internal')} AS internal, ${sum('NOT t.internal')} AS external,
        ${sum("t.verdict IS 'broken'")} AS broken, ${sum("t.verdict IS 'unverified'")} AS unverified,
        ${sum(`${VERDICT} = 'not-checked'`)} AS notChecked, ${sum('t.redirects_to IS NOT NULL')} AS redirected,
        COALESCE(SUM(${SELF}), 0) AS self ${from}`
    )
    .get(params) as LinkCounts;

  const otherUrl = incoming ? 's.url' : 't.url';
  const otherStatus = incoming ? SOURCE_STATUS : 't.status';
  const where = targetConditions(query, params);
  if (!query.self) where.push(`NOT ${SELF}`);
  if (query.type) where.push(`l.type = ${LINK_TYPES.indexOf(query.type)}`);
  if (query.rel) where.push(query.rel === 'followed' ? `l.flags & ${NOT_FOLLOWED} = 0` : `l.flags & ${LINK_FLAGS[query.rel]} <> 0`);
  if (query.placement) where.push(`l.flags & ${LINK_FLAGS.navigation} ${query.placement === 'navigation' ? '<>' : '='} 0`);
  if (query.status) where.push(statusCondition(otherStatus, query.status, params));
  if (query.search) {
    params['search'] = foldText(query.search);
    where.push(`(instr(fold_text(${otherUrl}), @search) > 0 OR instr(fold_text(l.anchor), @search) > 0)`);
  }
  const matching = [from, ...where].join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) ${matching}`).pluck().get(params) as number;

  const sort = query.sort ?? 'position';
  const way = direction(sort);
  const byPosition = (order: string) => `s.position ${order}, e.position ${order}`;
  const key = {
    position: '',
    url: `${otherUrl} COLLATE NOCASE ${way}, `,
    anchor: `l.anchor = '', l.anchor COLLATE NOCASE ${way}, `,
    status: `${otherStatus} IS NULL, ${otherStatus} ${way}, `,
    type: `l.type ${way}, `,
  }[sort.replace('-', '') as 'position'];
  const rows = db
    .prepare(`SELECT ${SOURCE}, ${TARGET}, ${LINK} ${matching} ORDER BY ${key}${byPosition(key ? 'ASC' : way)} LIMIT @limit OFFSET @offset`)
    .all({ ...params, ...slice(query) }) as Array<SourceSql & TargetSql & LinkSql>;
  return {
    total,
    counts,
    rows: rows.map((row) => ({
      source: sourceOf(row),
      target: targetOf(row),
      ...linkOf(row),
      nofollow: (row.flags & LINK_FLAGS.nofollow) !== 0,
      sponsored: (row.flags & LINK_FLAGS.sponsored) !== 0,
      ugc: (row.flags & LINK_FLAGS.ugc) !== 0,
    })),
  };
}

/**
 * The linked URLs that match, broken ones unless asked otherwise, each with
 * the pages that carry it
 *
 * @throws {PageQueryError} When the query names a value that does not exist
 */
export function readLinkTargets(db: Database.Database, auditId: number, query: LinkTargetQuery): { total: number; links: number; rows: LinkTargetRow[] } {
  checkLinkTargetQuery(query);
  extend(db);
  const params: Record<string, unknown> = { audit: auditId };
  const where = ['t.audit_id = @audit', ...targetConditions({ ...query, check: query.check ?? 'broken' }, params)];
  if (query.status) where.push(statusCondition('t.status', query.status, params));
  if (query.search) {
    params['search'] = foldText(query.search);
    where.push('instr(fold_text(t.url), @search) > 0');
  }
  const grouped = `SELECT t.id, COUNT(*) AS links, COUNT(DISTINCT e.page_id) AS pages
    FROM audit_link_targets t CROSS JOIN audit_links l ON l.target_id = t.id CROSS JOIN audit_link_edges e ON e.link_id = l.id
    WHERE ${where.join(' AND ')} GROUP BY t.id`;
  const sort = query.sort ?? '-pages';
  const key = { pages: 'g.pages', links: 'g.links', url: 't.url COLLATE NOCASE', status: 't.status' }[sort.replace('-', '') as 'pages'];
  const found = db
    .prepare(
      `WITH g AS MATERIALIZED (${grouped})
       SELECT t.id, g.links, g.pages, (SELECT COUNT(*) FROM g) AS total, (SELECT SUM(links) FROM g) AS all_links, ${TARGET} FROM g CROSS JOIN audit_link_targets t ON t.id = g.id
       ORDER BY ${key} IS NULL, ${key} ${direction(sort)}, t.url LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, ...slice(query) }) as Array<TargetSql & { id: number; links: number; pages: number; total: number; all_links: number }>;
  // A slice past the end has no row to carry the totals
  const { total, all_links: links } =
    found[0] ??
    (db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(links), 0) AS all_links FROM (${grouped})`).get(params) as { total: number; all_links: number });

  // Which pages is settled on ids alone: joining each page first would read all of them for a link in every footer
  const sources = db.prepare(`
    SELECT ${SOURCE}, ${LINK}
    FROM (SELECT e.page_id, MIN(e.position) AS position, e.link_id
          FROM audit_links l CROSS JOIN audit_link_edges e ON e.link_id = l.id
          WHERE l.target_id = ? GROUP BY e.page_id ORDER BY e.page_id LIMIT ?) e
    CROSS JOIN audit_pages s ON s.id = e.page_id CROSS JOIN audit_links l ON l.id = e.link_id
    ORDER BY e.page_id
  `);
  const { sources: perTarget = 10 } = query;
  return {
    total,
    links,
    rows: found.map((row) => ({
      target: targetOf(row),
      links: row.links,
      pages: row.pages,
      sources: (sources.all(row.id, perTarget < 0 ? -1 : perTarget) as Array<SourceSql & LinkSql>).map((source) => ({ ...sourceOf(source), ...linkOf(source) })),
    })),
  };
}
