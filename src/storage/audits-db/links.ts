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
import { pageAliases, pageKey } from './page-aliases.js';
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
  /** `audit_link_targets.id` of the URLs that redirect to it */
  viaIds: number[];
  /** `audit_pages.id` of the rows that are this page: its own, or that of a URL redirecting to it when the audit has no other */
  ownIds: number[];
}

/** One linked URL as it is spelled, and nothing of the page behind it */
export const linkedSpelling = (url: string, targetId: number): LinkedUrl => ({ url, pageId: null, targetIds: [targetId], viaIds: [], ownIds: [] });

/** @param forms - Spellings of one address; the first the audit knows is taken */
export function findLinkedUrl(db: Database.Database, auditId: number, forms: readonly string[]): LinkedUrl | null {
  const pageAt = db.prepare('SELECT id FROM audit_pages WHERE audit_id = ? AND url = ?').pluck();
  const targets = db.prepare('SELECT id FROM audit_link_targets WHERE audit_id = @audit AND (url = @url OR page_id = @page)').pluck();
  for (const url of forms) {
    const pageId = (pageAt.get(auditId, url) as number | undefined) ?? null;
    const targetIds = targets.all({ audit: auditId, url, page: pageId }) as number[];
    if (pageId === null && targetIds.length === 0) continue;
    const { leading, repeated } = pageAliases(db, auditId);
    const aliases = leading.get(pageKey(url)) ?? [];
    const via = db
      .prepare(
        `SELECT id FROM audit_link_targets WHERE audit_id = @audit AND page_id IN (SELECT value FROM json_each(@aliases))
         UNION SELECT id FROM audit_link_targets WHERE audit_id = @audit AND page_id IS NULL AND redirects_to IN (SELECT value FROM json_each(@forms))`
      )
      .pluck()
      .all({ audit: auditId, aliases: JSON.stringify(aliases), forms: JSON.stringify(forms) }) as number[];
    const direct = new Set(targetIds);
    return {
      url,
      pageId,
      targetIds,
      viaIds: via.filter((id) => !direct.has(id)),
      ownIds: [...(pageId === null ? [] : [pageId]), ...aliases.filter((id) => !repeated.has(id))],
    };
  }
  return null;
}

export const NOT_FOLLOWED = LINK_FLAGS.nofollow | LINK_FLAGS.sponsored | LINK_FLAGS.ugc;
export const REDIRECT = LINK_TYPES.indexOf('redirect');
export const CANONICAL = LINK_TYPES.indexOf('canonical');
/** An `<a>`, with text or an image */
export const ANCHOR = `l.type NOT IN (${CANONICAL}, ${REDIRECT})`;
/** A page that redirects to another form of itself still leads somewhere */
export const SELF = `(t.page_id IS e.page_id AND l.type <> ${REDIRECT})`;
const isIn = (column: string, list: string) => `${column} IN (SELECT value FROM json_each(@${list}))`;
/** What a URL that only redirects says is said by the page it leads to; that it redirects is its own */
export const REPEATED = `(l.type <> ${REDIRECT} AND ${isIn('e.page_id', 'repeated')})`;
export const VERDICT = "COALESCE(t.verdict, 'not-checked')";
const SOURCE_STATUS = 'COALESCE(NULLIF(s.first_status, 0), NULLIF(s.status_code, 0))';
export const SOURCE = `s.url AS source_url, ${SOURCE_STATUS} AS source_status,
  CASE WHEN s.redirects > 0 THEN COALESCE(s.final_url, s.redirect_target) END AS source_redirects_to`;
export const TARGET = `t.url AS target_url, t.internal, ${VERDICT} AS verdict, t.status, t.redirects_to, t.reason,
  (SELECT p.url FROM audit_pages p WHERE p.id = t.page_id) AS page_url`;
export const LINK = 'l.type, l.flags, l.anchor';

export interface TargetSql {
  target_url: string;
  internal: number;
  verdict: LinkCheck;
  status: number | null;
  redirects_to: string | null;
  reason: string | null;
  page_url: string | null;
}
export interface SourceSql {
  source_url: string;
  source_status: number | null;
  source_redirects_to: string | null;
}
export interface LinkSql {
  type: number;
  flags: number;
  anchor: string;
}

export const targetOf = (row: TargetSql): LinkRow['target'] => ({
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

export const linkRow = (row: SourceSql & TargetSql & LinkSql): LinkRow => ({
  source: sourceOf(row),
  target: targetOf(row),
  ...linkOf(row),
  nofollow: (row.flags & LINK_FLAGS.nofollow) !== 0,
  sponsored: (row.flags & LINK_FLAGS.sponsored) !== 0,
  ugc: (row.flags & LINK_FLAGS.ugc) !== 0,
});

/** Conditions on the linked URL, and the values they name */
export function targetConditions(query: Pick<LinkTargetQuery, 'scope' | 'check'>, params: Record<string, unknown>): string[] {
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

export function statusCondition(expression: string, status: string, params: Record<string, unknown>): string {
  [params['statusFrom'], params['statusTo']] = statusRange(status);
  return `${expression} BETWEEN @statusFrom AND @statusTo`;
}

export const direction = (sort: string) => (sort.startsWith('-') ? 'DESC' : 'ASC');
const slice = ({ limit = 100, offset = 0 }: { limit?: number; offset?: number }) => ({ limit: limit < 0 ? -1 : limit, offset });

/**
 * The links to an address or on its page, filtered, sorted and cut to a slice
 *
 * @throws {PageQueryError} When the query names a value that does not exist
 */
export function readLinks(db: Database.Database, auditId: number, linked: LinkedUrl, query: LinkQuery): { total: number; counts: LinkCounts; rows: LinkRow[] } {
  checkLinkQuery(query);
  extend(db);
  const incoming = (query.direction ?? 'in') === 'in';
  const params: Record<string, unknown> = incoming
    ? {
        targets: JSON.stringify([...linked.targetIds, ...linked.viaIds]),
        via: JSON.stringify(linked.viaIds),
        own: JSON.stringify(linked.ownIds),
        repeated: JSON.stringify([...pageAliases(db, auditId).repeated]),
      }
    : { page: linked.pageId };
  const from = incoming
    ? `FROM audit_link_targets t CROSS JOIN audit_links l ON l.target_id = t.id CROSS JOIN audit_link_edges e ON e.link_id = l.id
       CROSS JOIN audit_pages s ON s.id = e.page_id WHERE ${isIn('t.id', 'targets')}`
    : `FROM audit_link_edges e CROSS JOIN audit_links l ON l.id = e.link_id CROSS JOIN audit_link_targets t ON t.id = l.target_id
       CROSS JOIN audit_pages s ON s.id = e.page_id WHERE e.page_id = @page`;
  // Which of its kinds a row is. Asked for the links on a URL that redirects, there is no other page to leave them to.
  const repeated = incoming ? REPEATED : '0';
  const self = incoming ? `(${SELF} OR (l.type <> ${REDIRECT} AND ${isIn('e.page_id', 'own')}))` : SELF;
  const via = incoming ? isIn('t.id', 'via') : '0';
  // Settled once a row, in this order: a repeat is only that, whatever it links to
  const kinds = `CASE WHEN ${repeated} THEN CASE WHEN ${via} THEN 'other' ELSE 'repeated' END WHEN ${self} THEN CASE WHEN ${via} THEN 'other' ELSE 'self' END
    WHEN ${via} THEN CASE WHEN ${ANCHOR} THEN 'via' ELSE 'other' END WHEN l.type = ${CANONICAL} THEN 'canonical' WHEN l.type = ${REDIRECT} THEN 'redirect' ELSE 'link' END`;
  const link = "kind = 'link'";
  const sum = (condition: string, of = link) => `COALESCE(SUM(${of} AND ${condition}), 0)`;
  const listed = "kind IN ('link', 'canonical', 'redirect')";
  const { viaLinks, viaPages, ...counted } = db
    .prepare(
      `SELECT ${sum('1')} AS links, COUNT(DISTINCT CASE WHEN ${link} THEN other END) AS pages,
        ${sum(`flags & ${NOT_FOLLOWED} = 0`)} AS followed, ${sum(`flags & ${LINK_FLAGS.nofollow} <> 0`)} AS nofollow,
        ${sum('internal')} AS internal, ${sum('NOT internal')} AS external,
        ${sum("verdict = 'broken'")} AS broken, ${sum("verdict = 'unverified'")} AS unverified,
        ${sum("verdict = 'not-checked'")} AS notChecked, ${sum('redirects_to IS NOT NULL')} AS redirected,
        ${sum('1', "kind = 'self'")} AS self, ${sum('1', "kind = 'canonical'")} AS canonicals, ${sum('1', "kind = 'redirect'")} AS redirects,
        ${sum('1', "kind = 'repeated'")} AS repeated, ${sum('1', listed)} AS listed, ${sum("verdict = 'broken'", listed)} AS listedBroken,
        ${sum('1', "kind = 'via'")} AS viaLinks, COUNT(DISTINCT CASE WHEN kind = 'via' THEN other END) AS viaPages
       FROM (SELECT ${kinds} AS kind, l.flags, t.internal, ${VERDICT} AS verdict, t.redirects_to, ${incoming ? 'e.page_id' : 't.id'} AS other ${from})`
    )
    .get(params) as Omit<LinkCounts, 'viaRedirects'> & { viaLinks: number; viaPages: number };
  const counts: LinkCounts = { ...counted, viaRedirects: { links: viaLinks, pages: viaPages } };

  const otherUrl = incoming ? 's.url' : 't.url';
  const otherStatus = incoming ? SOURCE_STATUS : 't.status';
  const where = targetConditions(query, params);
  const shown = ['link', 'canonical', 'redirect', ...(query.self ? ['self'] : []), ...(query.viaRedirects ? ['via'] : []), ...(query.repeated ? ['repeated'] : [])];
  where.push(`${kinds} IN (${shown.map((kind) => `'${kind}'`).join(', ')})`);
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
  return { total, counts, rows: rows.map(linkRow) };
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
  const params: Record<string, unknown> = { audit: auditId, repeated: JSON.stringify([...pageAliases(db, auditId).repeated]) };
  const where = ['t.audit_id = @audit', ...targetConditions({ ...query, check: query.check ?? 'broken' }, params)];
  if (query.status) where.push(statusCondition('t.status', query.status, params));
  if (query.search) {
    params['search'] = foldText(query.search);
    where.push('instr(fold_text(t.url), @search) > 0');
  }
  const other = `NOT ${REPEATED} AND NOT ${SELF}`;
  const sum = (condition: string) => `SUM(${condition})`;
  const grouped = `SELECT t.id, ${sum(`${other} AND ${ANCHOR}`)} AS links, COUNT(DISTINCT CASE WHEN ${other} AND ${ANCHOR} THEN e.page_id END) AS pages,
      ${sum(`${other} AND l.type = ${CANONICAL}`)} AS canonicals, ${sum(`${other} AND l.type = ${REDIRECT}`)} AS redirects,
      ${sum(`${SELF} AND NOT ${REPEATED}`)} AS self, ${sum(REPEATED)} AS repeated, COUNT(DISTINCT CASE WHEN ${other} THEN e.page_id END) AS carriers
    FROM audit_link_targets t CROSS JOIN audit_links l ON l.target_id = t.id CROSS JOIN audit_link_edges e ON e.link_id = l.id
    WHERE ${where.join(' AND ')} GROUP BY t.id`;
  const sort = query.sort ?? '-pages';
  const key = { pages: 'g.pages', links: 'g.links', url: 't.url COLLATE NOCASE', status: 't.status' }[sort.replace('-', '') as 'pages'];
  const found = db
    .prepare(
      `WITH g AS MATERIALIZED (${grouped})
       SELECT t.id, g.links, g.pages, g.canonicals, g.redirects, g.self, g.repeated, g.carriers, (SELECT COUNT(*) FROM g) AS total, (SELECT SUM(links) FROM g) AS all_links, ${TARGET} FROM g CROSS JOIN audit_link_targets t ON t.id = g.id
       ORDER BY ${key} IS NULL, ${key} ${direction(sort)}, t.url LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, ...slice(query) }) as Array<
    TargetSql & Omit<LinkTargetRow, 'target' | 'sources'> & { id: number; total: number; all_links: number }
  >;
  // A slice past the end has no row to carry the totals
  const { total, all_links: links } =
    found[0] ??
    (db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(links), 0) AS all_links FROM (${grouped})`).get(params) as { total: number; all_links: number });

  // Which pages is settled on ids alone: joining each page first would read all of them for a link in every footer
  const sources = db.prepare(`
    SELECT ${SOURCE}, ${LINK}
    FROM (SELECT e.page_id, MIN(e.position) AS position, e.link_id
          FROM audit_link_targets t CROSS JOIN audit_links l ON l.target_id = t.id CROSS JOIN audit_link_edges e ON e.link_id = l.id
          WHERE t.id = @target AND ${other} GROUP BY e.page_id ORDER BY e.page_id LIMIT @most) e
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
      canonicals: row.canonicals,
      redirects: row.redirects,
      self: row.self,
      repeated: row.repeated,
      carriers: row.carriers,
      sources: (sources.all({ target: row.id, most: perTarget < 0 ? -1 : perTarget, repeated: params['repeated'] }) as Array<SourceSql & LinkSql>).map((source) => ({ ...sourceOf(source), ...linkOf(source) })),
    })),
  };
}
