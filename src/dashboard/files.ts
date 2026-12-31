/**
 * The files of one stored audit, for every surface: `seomator files`, the
 * dashboard's routes, the desktop app's IPC handlers and the MCP tool call
 * these and nothing else, so they cannot answer differently.
 *
 * Reads only. The SQL is in `storage/audits-db/files.ts`.
 */
import type { FilesNotAsked } from '../site/file-words.js';
import { CSV_BOM, csvRecord, type CsvDelimiter } from '../shared/csv.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { FilesState } from '../storage/audits-db/file-store.js';
import { fileCells, filesLeftOut, filesNotAsked, filesUncounted, getFilesState, readFiles, wasRendered } from '../storage/audits-db/files.js';
import { checkFileQuery, FILE_FILTERS, type FileCell, type FileQuery, type FileRow } from '../storage/audits-db/files-model.js';
import type { HydratedAudit } from '../storage/types.js';
import { endedWithoutPages } from './queries.js';
import { storedBy } from './read-scope.js';

/** `GET /api/audits/:id/files`, the desktop app's `db:files`, and `seomator files --format json` */
export interface AuditFilesDto extends FilesNotAsked {
  auditId: string;
  /** False when the audit has no list of files, which is not the same as having no files; `notice` says why */
  stored: boolean;
  /** False for a crawl that is running or was cut short: these are the files of the pages it stored so far */
  complete: boolean;
  notice: string | null;
  /** A browser loaded pages of this audit: files only a script or a stylesheet asks for are listed too */
  rendered: boolean;
  /** Files of other sites the audit found and did not list, being too many */
  leftOut: number;
  /** Images, scripts and stylesheets pages loaded past the 500 resources a render records of each: not listed, so the list is a minimum */
  uncounted: number;
  /** Every file of the audit, counted by kind, check and scope; the filters do not change it */
  cells: FileCell[];
  /** Files that match the filters */
  total: number;
  rows: FileRow[];
}

/** Why an audit has no whole list of its files; null when it has one */
export function filesNotice(audit: Pick<HydratedAudit, 'engineVersion' | 'status' | 'pagesAudited'>, state: FilesState | null): string | null {
  if (state === null) return `File list not stored for this audit: it was stored by ${storedBy(audit.engineVersion)}. Audit the site again to get one.`;
  if (state === 'missing') return 'File list not stored for this audit: its pages could not be written while it ran, or it was imported without them. Audit the site again to get one.';
  if (state === 'complete') return null;
  const without = endedWithoutPages(audit);
  if (without) return `${without}, so there are no files to list.`;
  const how = audit.status === 'running' ? 'is still running' : audit.status === 'interrupted' ? 'was interrupted' : 'did not finish';
  return `This audit ${how}. These are the files of the pages it stored; what came of each is settled at the end of a crawl, so none is checked.`;
}

/**
 * An audit's files; null when there is no such audit
 *
 * @throws {PageQueryError} When the query names a value that does not exist
 */
export function listAuditFiles(db: AuditsDatabase, auditId: string, query: FileQuery = {}): AuditFilesDto | null {
  checkFileQuery(query);
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const raw = db.getDb();
  const state = getFilesState(raw, audit.id);
  const stored = state === 'complete' || state === 'partial';
  return {
    auditId,
    stored,
    complete: state === 'complete',
    notice: filesNotice(audit, state),
    rendered: wasRendered(raw, audit.id),
    leftOut: filesLeftOut(raw, audit.id),
    uncounted: filesUncounted(raw, audit.id),
    ...filesNotAsked(raw, audit.id),
    ...(stored ? { cells: fileCells(raw, audit.id), ...readFiles(raw, audit.id, query) } : { cells: [], total: 0, rows: [] }),
  };
}

/** Every file that matches, without the pages of each */
export const wholeFiles = (query: FileQuery): FileQuery => ({
  ...(Object.fromEntries(FILE_FILTERS.flatMap((name) => (query[name] ? [[name, query[name]]] : []))) as FileQuery),
  ...(query.sort && { sort: query.sort }),
  limit: -1,
  uses: 1,
});

/** One record per file */
export function filesCsv({ rows }: Pick<AuditFilesDto, 'rows'>, delimiter: CsvDelimiter = ','): string {
  const head = ['URL', 'Kind', 'Format', 'Own site', 'Check', 'Status', 'Size (bytes)', 'Sent (bytes)', 'Redirect status', 'Redirects', 'Redirects to', 'Reason', 'Pages', 'First page', 'Size is a minimum', 'Named in'];
  return (
    CSV_BOM +
    csvRecord(head, delimiter) +
    rows
      .map((row) =>
        csvRecord(
          [row.url, row.kind, row.format, row.own, row.check, row.status, row.bytes, row.transferBytes, row.redirectStatus, row.redirects, row.redirectsTo, row.reason, row.pages, row.usedOn[0]?.url ?? null, row.bytesAtLeast, row.source],
          delimiter
        )
      )
      .join('')
  );
}
