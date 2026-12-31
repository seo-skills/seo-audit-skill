/**
 * The links of one stored audit, for every surface: `seomator links`, the
 * dashboard's routes, the desktop app's IPC handlers and the MCP tool call
 * these and nothing else, so they cannot answer differently.
 *
 * Reads only. The SQL is in `storage/audits-db/links.ts`.
 */
import { CSV_BOM, csvRecord, type CsvDelimiter, type CsvDelimiterName } from '../shared/csv.js';
import { spellings } from '../diff/stored.js';
import { endedWithoutPages } from './queries.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { LinksState } from '../storage/audits-db/link-store.js';
import { findLinkedUrl, getLinksState, linkedSpelling, readLinks, readLinkTargets } from '../storage/audits-db/links.js';
import { countAllLinkRows, countAllLinks, countWithoutAnchor, findAllLinks, findAnchors, findTargets, type LinkRows } from '../storage/audits-db/all-links.js';
import {
  checkAllLinksQuery,
  checkLinkQuery,
  checkLinkTargetQuery,
  type AllLinksCounts,
  type AllLinksQuery,
  type AnchorNumbers,
  type AnchorSummary,
  type LinkCheckCounts,
  type LinkCounts,
  type LinkQuery,
  type LinkRow,
  type LinkTargetQuery,
  type LinkTargetRow,
  type TargetSummary,
} from '../storage/audits-db/links-model.js';
import type { HydratedAudit } from '../storage/types.js';

interface LinkAnswer {
  auditId: string;
  /** False when the audit has no list of links, which is not the same as having no links; `notice` says why */
  stored: boolean;
  /** False for a crawl that is running or was cut short: these are the links it stored so far */
  complete: boolean;
  notice: string | null;
}

/** `GET /api/audits/:id/links`, the desktop app's `db:list-links`, and `seomator links --format json` */
export interface AuditLinksDto extends LinkAnswer {
  /** The address as the audit knows it */
  url: string;
  /** The audit requested it. A page it did not request has inlinks, and no outlinks that are known. */
  crawled: boolean;
  direction: 'in' | 'out';
  /** Links that match the filters */
  total: number;
  /** Null when the audit has no list of links */
  counts: LinkCounts | null;
  rows: LinkRow[];
}

/** `GET /api/audits/:id/links/broken`, and the desktop app's `db:broken-links` */
export interface BrokenLinksDto extends LinkAnswer {
  /** Linked URLs that match the filters */
  total: number;
  /** Links to them, on all pages */
  links: number;
  rows: LinkTargetRow[];
}

/** `GET /api/audits/:id/links/all`, the desktop app's `db:all-links`, and `seomator links --all --format json` */
export type AllLinksDto = LinkAnswer & {
  /** Rows that match the filters */
  total: number;
  /** Links behind those rows; for the list of links, `total` */
  links: number;
  /** `total` with each `check` instead of the query's own; null when the audit has no list of links */
  checks: LinkCheckCounts | null;
  /** The whole audit, before any filter; null when it has no list of links */
  counts: AllLinksCounts | null;
} & (
    | { list: 'links'; rows: LinkRow[] }
    | { list: 'targets'; rows: TargetSummary[] }
    | {
        list: 'anchors';
        /** The links that match and have no text, which are in no row; a `search` does not narrow them */
        withoutAnchor: AnchorNumbers;
        rows: AnchorSummary[];
      }
  );

function answerFor(audit: HydratedAudit, state: LinksState | null): LinkAnswer {
  const { auditId, status, engineVersion } = audit;
  const by = engineVersion ? ` (SEOmator ${engineVersion})` : '';
  const without = endedWithoutPages(audit);
  const notice =
    state === null
      ? `Link list not stored for this audit: it was stored by an older version${by}. Audit the site again to get one.`
      : state === 'missing'
        ? 'Link list not stored for this audit: its pages could not be written while it ran, or it was imported without them. Audit the site again to get one.'
        : state === 'complete'
          ? null
          : without
            ? `${without}, so there are no links to list.`
            : `This audit ${status === 'running' ? 'is still running' : status === 'interrupted' ? 'was interrupted' : 'did not finish'}. These are the links of the pages it stored; which of them are broken is settled at the end of a crawl, so most are not checked.`;
  return { auditId, stored: state !== null && state !== 'missing', complete: state === 'complete', notice };
}

/**
 * The links to an address, or on its page. Null when there is no such audit,
 * or its links are stored and it neither requested this URL nor found a link to it.
 *
 * @throws {PageQueryError} When the query names a value that does not exist
 */
export function listAuditLinks(db: AuditsDatabase, auditId: string, asked: string, query: LinkQuery = {}): AuditLinksDto | null {
  checkLinkQuery(query);
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const raw = db.getDb();
  const answer = answerFor(audit, getLinksState(raw, audit.id));
  const direction = query.direction ?? 'in';
  if (!answer.stored) return { ...answer, url: asked, crawled: false, direction, total: 0, counts: null, rows: [] };
  const linked = findLinkedUrl(raw, audit.id, spellings(asked));
  if (!linked) return null;
  const crawled = linked.pageId !== null;
  const notice = direction === 'out' && !crawled ? 'This audit did not request this URL, so the links on it are not known.' : answer.notice;
  return { ...answer, notice, url: linked.url, crawled, direction, ...readLinks(raw, audit.id, linked, query) };
}

/** An audit that links to a URL it is asked about from outside */
export interface LinkingAudit {
  auditId: string;
  domain: string;
  startedAt: string;
}

/**
 * The stored audits that link to a URL, on whatever site it is: each site's
 * latest completed audit when it does, newest first. When none does, `older`
 * is the newest audit that did, a crawl that did not finish included.
 */
export function auditsLinkingTo(db: AuditsDatabase, ...asked: string[]): { latest: LinkingAudit[]; older: LinkingAudit | null } {
  const forms = asked.flatMap(spellings);
  const linking = db
    .getDb()
    .prepare(
      `SELECT a.audit_id AS auditId, a.domain, a.started_at AS startedAt,
         a.id = (SELECT id FROM audits WHERE domain = a.domain AND status = 'completed' ORDER BY started_at DESC, id DESC LIMIT 1) AS isLatest
       FROM audits a
       WHERE EXISTS (SELECT 1 FROM audit_link_targets t WHERE t.audit_id = a.id AND t.url IN (${forms.map(() => '?').join(', ')}))
       ORDER BY a.started_at DESC, a.id DESC`
    )
    .all(...forms) as Array<LinkingAudit & { isLatest: number | null }>;
  const plain = ({ auditId, domain, startedAt }: LinkingAudit): LinkingAudit => ({ auditId, domain, startedAt });
  const latest = linking.filter(({ isLatest }) => isLatest === 1).map(plain);
  return { latest, older: latest.length === 0 && linking[0] ? plain(linking[0]) : null };
}

/**
 * The broken links of a whole audit: each URL with the pages that carry it.
 * Null when there is no such audit. `check` asks for the other linked URLs.
 *
 * @throws {PageQueryError} When the query names a value that does not exist
 */
export function listBrokenLinks(db: AuditsDatabase, auditId: string, query: LinkTargetQuery = {}): BrokenLinksDto | null {
  checkLinkTargetQuery(query);
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const answer = answerFor(audit, getLinksState(db.getDb(), audit.id));
  return { ...answer, ...(answer.stored ? readLinkTargets(db.getDb(), audit.id, query) : { total: 0, links: 0, rows: [] }) };
}

/** Rows read at a time where all of them go to a file */
const BATCH = 500;

const FIND = { links: findAllLinks, targets: findTargets, anchors: findAnchors } as const;
type AnyRow = LinkRow | TargetSummary | AnchorSummary;

/**
 * {@link answerFor} for the lists of a whole audit. One that ended before any
 * page was read has nothing they could count: what the site has is not known,
 * which is not 0.
 */
function answerForAll(db: AuditsDatabase, audit: HydratedAudit): LinkAnswer {
  const answer = answerFor(audit, getLinksState(db.getDb(), audit.id));
  const without = endedWithoutPages(audit);
  return answer.stored && without ? { ...answer, stored: false, notice: `${without}, so there are no links to list.` } : answer;
}

/** Everything of the answer but its rows, and a way to read those */
function openAllLinks(db: AuditsDatabase, auditId: string, query: AllLinksQuery): { answer: AllLinksDto; rows: LinkRows<AnyRow> } | null {
  checkAllLinksQuery(query);
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const raw = db.getDb();
  const answer = answerForAll(db, audit);
  const { list = 'links' } = query;
  const empty = { list, rows: [], ...(list === 'anchors' && { withoutAnchor: { links: 0, pages: 0, targets: 0 } }) };
  if (!answer.stored) return { answer: { ...answer, total: 0, links: 0, checks: null, counts: null, ...empty } as AllLinksDto, rows: { length: 0, read: () => [] } };
  const { checks, links } = countAllLinkRows(raw, audit.id, query);
  return {
    answer: {
      ...answer,
      total: checks[query.check ?? 'all'],
      links,
      checks,
      counts: countAllLinks(raw, audit.id),
      ...empty,
      ...(list === 'anchors' && { withoutAnchor: countWithoutAnchor(raw, audit.id, query) }),
    } as AllLinksDto,
    rows: FIND[list](raw, audit.id, query),
  };
}

/**
 * Every link of an audit, the URLs they lead to, or their texts: a slice of
 * what matches. Null when there is no such audit.
 *
 * @throws {PageQueryError} When the query names a value that does not exist
 */
export function listAllLinks(db: AuditsDatabase, auditId: string, query: AllLinksQuery = {}): AllLinksDto | null {
  const found = openAllLinks(db, auditId, query);
  return found && ({ ...found.answer, rows: found.rows.read(0, found.rows.length) } as AllLinksDto);
}

/**
 * The same answer as JSON, a piece at a time: a million links are more text
 * than one string holds.
 */
export function allLinksJson(db: AuditsDatabase, auditId: string, query: AllLinksQuery): { answer: AllLinksDto; pieces: Generator<string> } | null {
  const found = openAllLinks(db, auditId, query);
  if (!found) return null;
  const { answer, rows } = found;
  return {
    answer,
    pieces: (function* () {
      const { rows: _none, ...head } = answer;
      yield `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "rows": [`;
      for (let at = 0; at < rows.length; at += BATCH) {
        yield rows.read(at, at + BATCH).map((row, i) => `${at + i > 0 ? ',' : ''}\n${JSON.stringify(row, null, 2).replace(/^/gm, '    ')}`).join('');
      }
      yield rows.length > 0 ? '\n  ]\n}\n' : ']\n}\n';
    })(),
  };
}

const CSV_COLUMNS = [
  'Source URL', 'Source status', 'Source redirects to', 'Target URL', 'Internal', 'Check', 'Target status', 'Target redirects to', 'Reason',
  'Anchor text', 'Type', 'Nofollow', 'Sponsored', 'UGC', 'Placement',
];

const csvLine = ({ source, target, ...link }: LinkRow, delimiter: CsvDelimiter): string =>
  csvRecord(
    [
      source.url, source.status, source.redirectsTo, target.url, target.internal, target.check, target.status, target.redirectsTo, target.reason,
      link.anchor, link.type, link.nofollow, link.sponsored, link.ugc, link.placement,
    ],
    delimiter
  );

/** Links as CSV, one record each, the same columns whichever list they come from */
export function* linksCsv(rows: Iterable<LinkRow>, delimiter: CsvDelimiter = ','): Generator<string> {
  yield CSV_BOM + csvRecord(CSV_COLUMNS, delimiter);
  for (const row of rows) yield csvLine(row, delimiter);
}

/**
 * Every link that matches, as CSV; null when {@link listAuditLinks} has nothing to list.
 *
 * @throws {PageQueryError} When the query names a value that does not exist
 */
export function auditLinksCsv(db: AuditsDatabase, auditId: string, url: string, query: LinkQuery = {}, delimiter: CsvDelimiter = ','): Generator<string> | null {
  const links = listAuditLinks(db, auditId, url, { ...query, limit: -1, offset: 0 });
  return links && links.stored ? linksCsv(links.rows, delimiter) : null;
}

const TARGET_COLUMNS = ['Target URL', 'Internal', 'Check', 'Target status', 'Target redirects to', 'Reason', 'Links', 'Pages', 'Nofollow links', 'Anchor texts'];
const ANCHOR_COLUMNS = ['Anchor text', 'Links', 'Pages', 'Target URLs', 'Image links', 'Only target URL'];

/**
 * Every row that matches, as CSV: a link, a linked URL or a text each. In the
 * file of texts the links without one are the last record. Null when
 * {@link listAllLinks} has nothing to list. `limit` and `offset` count here only when they are given.
 *
 * @throws {PageQueryError} When the query names a value that does not exist
 */
export function allLinksCsv(db: AuditsDatabase, auditId: string, query: AllLinksQuery = {}, delimiter: CsvDelimiter = ','): Generator<string> | null {
  checkAllLinksQuery(query);
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const raw = db.getDb();
  if (!answerForAll(db, audit).stored) return null;
  const { list = 'links' } = query;
  const all = { ...query, limit: query.limit ?? -1 };
  const line = (row: AnyRow): string => {
    if ('source' in row) return csvLine(row, delimiter);
    if ('target' in row) {
      const { target, links, pages, nofollow, anchors } = row;
      return csvRecord([target.url, target.internal, target.check, target.status, target.redirectsTo, target.reason, links, pages, nofollow, anchors], delimiter);
    }
    return csvRecord([row.anchor, row.links, row.pages, row.targets, row.images, row.onlyTarget?.url], delimiter);
  };
  return (function* () {
    const rows: LinkRows<AnyRow> = FIND[list](raw, audit.id, all);
    yield CSV_BOM + csvRecord({ links: CSV_COLUMNS, targets: TARGET_COLUMNS, anchors: ANCHOR_COLUMNS }[list], delimiter);
    for (let at = 0; at < rows.length; at += BATCH) yield rows.read(at, at + BATCH).map(line).join('');
    if (list !== 'anchors' || query.search || all.limit >= 0) return;
    const { links, pages, targets } = countWithoutAnchor(raw, audit.id, query);
    if (links > 0) yield csvRecord([null, links, pages, targets, null, null], delimiter);
  })();
}

/** What a file of a whole audit's links is called */
export const allLinksFileName = (auditId: string, list: AllLinksQuery['list'], delimiter?: CsvDelimiterName): string =>
  `${{ links: 'all-links', targets: 'linked-urls', anchors: 'anchor-texts' }[list ?? 'links']}-${auditId}.${delimiter === 'tab' ? 'tsv' : 'csv'}`;

/** What a file of one page's links is called */
export const linksFileName = (auditId: string, direction: LinkQuery['direction'], delimiter?: CsvDelimiterName): string =>
  `links-${direction ?? 'in'}-${auditId}.${delimiter === 'tab' ? 'tsv' : 'csv'}`;

/** Every link to the URLs of a broken-link list, one by one */
export function* linksToTargets(db: AuditsDatabase, auditId: string, rows: readonly LinkTargetRow[]): Generator<LinkRow> {
  const audit = db.getAudit(auditId)!;
  for (const { target } of rows) {
    // This spelling alone, as the list counts it
    const id = db.getDb().prepare('SELECT id FROM audit_link_targets WHERE audit_id = ? AND url = ?').pluck().get(audit.id, target.url) as number;
    yield* readLinks(db.getDb(), audit.id, linkedSpelling(target.url, id), { direction: 'in', limit: -1 }).rows;
  }
}
