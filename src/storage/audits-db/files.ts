/**
 * Reading an audit's files: the images, scripts and stylesheets its pages use.
 * The tables are described in `file-store.ts`.
 */
import type Database from 'better-sqlite3';
import { HOST_REFUSED, HOST_STOPPED, OUT_OF_BUDGET, OUT_OF_TIME, type FilesNotAsked } from '../../site/file-words.js';
import type { FilesState } from './file-store.js';
import { extend, foldText } from './page-explorer.js';
import { statusRange } from './links-model.js';
import { checkFileQuery, rangeOf, type FileCell, type FileQuery, type FileRow } from './files-model.js';

/** What the audit has of its files; null when an older version stored it */
export const getFilesState = (db: Database.Database, auditId: number): FilesState | null =>
  (db.prepare('SELECT files_state FROM audits WHERE id = ?').pluck().get(auditId) as FilesState | null | undefined) ?? null;

/** Files the audit found and did not list, being too many */
export const filesLeftOut = (db: Database.Database, auditId: number): number =>
  (db.prepare('SELECT files_left_out FROM audits WHERE id = ?').pluck().get(auditId) as number | null | undefined) ?? 0;

/** Files browsers loaded past the 500 resources a render records of a page, once per page */
export const filesUncounted = (db: Database.Database, auditId: number): number =>
  (db.prepare('SELECT files_uncounted FROM audits WHERE id = ?').pluck().get(auditId) as number | null | undefined) ?? 0;

/** Files found and never asked for, by what held the run back */
export function filesNotAsked(db: Database.Database, auditId: number): FilesNotAsked {
  const rows = db.prepare("SELECT reason, COUNT(*) FROM audit_files WHERE audit_id = ? AND verdict = 'not-checked' GROUP BY reason").raw().all(auditId) as Array<[string | null, number]>;
  const by = new Map(rows);
  return { pastLimit: by.get(OUT_OF_BUDGET) ?? 0, outOfTime: by.get(OUT_OF_TIME) ?? 0, hostStopped: (by.get(HOST_STOPPED) ?? 0) + (by.get(HOST_REFUSED) ?? 0) };
}

/** Whether a browser loaded any of the audit's pages: only then are files that scripts and styles ask for among them */
export const wasRendered = (db: Database.Database, auditId: number): boolean =>
  db.prepare("SELECT 1 FROM audit_pages WHERE audit_id = ? AND render_state = 'done' LIMIT 1").get(auditId) !== undefined;

const VERDICT = "COALESCE(f.verdict, 'not-checked')";
/** One in a loop, or cut off on the way, redirects as well: where it ends is not known */
const REDIRECTED = '(f.redirects_to IS NOT NULL OR f.redirect_status IS NOT NULL)';
const FILE_PAGES = '(SELECT COUNT(*) FROM audit_file_uses u WHERE u.file_id = f.id)';

/** The filters as conditions on `audit_files f`, their values put in `params` */
export function fileConditions(query: FileQuery, params: Record<string, unknown>): string[] {
  const where = ['f.audit_id = @audit'];
  const same = (column: string, name: string, value: string) => {
    params[name] = value;
    where.push(`${column} = @${name}`);
  };
  const between = (column: string, name: string, [from, to]: [number, number]) => {
    params[`${name}From`] = from;
    params[`${name}To`] = to;
    where.push(`${column} BETWEEN @${name}From AND @${name}To`);
  };
  if (query.kind) same('f.kind', 'kind', query.kind);
  if (query.check === 'redirect') where.push(REDIRECTED);
  else if (query.check) same(VERDICT, 'check', query.check);
  if (query.scope) where.push(`f.own = ${query.scope === 'own' ? 1 : 0}`);
  if (query.search) {
    params['search'] = foldText(query.search);
    where.push('instr(fold_text(f.url), @search) > 0');
  }
  if (query.file) same('f.url', 'file', query.file);
  if (query.status === 'none') where.push('f.status IS NULL');
  else if (query.status) between('f.status', 'status', statusRange(query.status));
  if (query.format === 'none') where.push('f.format IS NULL');
  else if (query.format) same('f.format', 'format', query.format);
  if (query.host) same('url_host(f.url)', 'host', query.host.toLowerCase());
  if (query.bytes === 'none') where.push('f.bytes IS NULL');
  else if (query.bytes) between('f.bytes', 'bytes', rangeOf('bytes', query.bytes));
  if (query.pages) between(FILE_PAGES, 'pages', rangeOf('pages', query.pages));
  return where;
}

/** Every file, counted by kind, check, redirect and scope */
export function fileCells(db: Database.Database, auditId: number): FileCell[] {
  const rows = db
    .prepare(`SELECT f.kind, ${VERDICT} AS "check", ${REDIRECTED} AS redirected, f.own, COUNT(*) AS files FROM audit_files f WHERE f.audit_id = ? GROUP BY 1, 2, 3, 4`)
    .all(auditId) as Array<Omit<FileCell, 'redirected' | 'own'> & { redirected: number; own: number }>;
  return rows.map((row) => ({ ...row, redirected: row.redirected === 1, own: row.own === 1 }));
}

/**
 * The files that match, each with the first of the pages that use it.
 *
 * @throws {PageQueryError} When the query names a value that does not exist
 */
export function readFiles(db: Database.Database, auditId: number, query: FileQuery): { total: number; rows: FileRow[] } {
  checkFileQuery(query);
  extend(db);
  const params: Record<string, unknown> = { audit: auditId };
  const where = fileConditions(query, params).join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) FROM audit_files f WHERE ${where}`).pluck().get(params) as number;
  const sort = query.sort ?? '-pages';
  const key = { pages: 'pages', bytes: 'f.bytes', status: 'f.status', url: 'f.url COLLATE NOCASE' }[sort.replace('-', '') as 'pages'];
  const found = db
    .prepare(
      `SELECT f.id, f.url, f.kind, f.source, f.format, f.own, ${VERDICT} AS "check", f.status, f.bytes, f.bytes_at_least AS atLeast, f.transfer_bytes AS transferBytes,
         f.redirects_to AS redirectsTo, f.redirects, f.redirect_status AS redirectStatus, f.reason, ${FILE_PAGES} AS pages
       FROM audit_files f WHERE ${where}
       ORDER BY ${key} IS NULL, ${key} ${sort.startsWith('-') ? 'DESC' : 'ASC'}, f.url LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, limit: query.limit ?? 100, offset: query.offset ?? 0 }) as Array<Omit<FileRow, 'own' | 'usedOn' | 'bytesAtLeast'> & { id: number; own: number; atLeast: number | null }>;
  const uses = db.prepare(`
    SELECT p.url, p.status_code AS status FROM audit_file_uses u CROSS JOIN audit_pages p ON p.id = u.page_id
    WHERE u.file_id = ? ORDER BY u.page_id LIMIT ? OFFSET ?
  `);
  const { uses: perFile = 10, usesOffset = 0 } = query;
  return {
    total,
    rows: found.map(({ id, atLeast, ...row }) => ({ ...row, bytesAtLeast: atLeast === 1, own: row.own === 1, usedOn: perFile === 0 ? [] : (uses.all(id, perFile, usesOffset) as FileRow['usedOn']) })),
  };
}
