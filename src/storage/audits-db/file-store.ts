/**
 * Writing the files an audit's pages use.
 *
 * Two tables, because files repeat: a layout puts the same few dozen on every
 * page. `audit_files` holds each file once with what came of it,
 * `audit_file_uses` which pages use it: two numbers a row.
 *
 * `audits.files_state` says what an audit has, as `links_state` does of its
 * links: `complete`; `partial` while a crawl runs and when it was cut short;
 * `missing` when this version stored it without them; NULL when an older one did.
 */
import type Database from 'better-sqlite3';
import type { FileKind, FileSource } from '../../types.js';
import type { AuditFiles, StoredFile } from '../../site/file-records.js';

export type FilesState = 'complete' | 'partial' | 'missing';

/** Most row ids remembered while a crawl is written; past it they are looked up again */
const REMEMBERED = 50_000;

export function setFilesState(db: Database.Database, auditId: number, state: FilesState, leftOut = 0, uncounted = 0): void {
  db.prepare('UPDATE audits SET files_state = ?, files_left_out = ?, files_uncounted = ? WHERE id = ?').run(state, leftOut, uncounted, auditId);
}

export class FileStore {
  private files = new Map<string, number>();
  private readonly statements;

  constructor(
    db: Database.Database,
    /** `audits.id` */
    private readonly auditId: number
  ) {
    this.statements = {
      // The no-op update makes RETURNING answer for a row that exists
      file: db.prepare(`
        INSERT INTO audit_files (audit_id, url, kind, source, own) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(audit_id, url) DO UPDATE SET kind = kind
        RETURNING id
      `),
      use: db.prepare('INSERT OR IGNORE INTO audit_file_uses (file_id, page_id) VALUES (?, ?)'),
      settle: db.prepare(`
        UPDATE audit_files
        SET format = @format, verdict = @check, status = @status, bytes = @bytes, bytes_at_least = @atLeast, transfer_bytes = @transferBytes,
            redirects_to = @redirectsTo, redirects = @redirects, redirect_status = @redirectStatus, reason = @reason
        WHERE audit_id = @audit AND url = @url
      `),
    };
  }

  /** Store the files of one page. Call it once per page, inside a transaction. */
  writePage(pageId: number, files: ReadonlyArray<{ url: string; kind: FileKind; source?: FileSource; own: boolean }>): void {
    for (const { url, kind, source, own } of files) {
      let id = this.files.get(url);
      if (id === undefined) {
        ({ id } = this.statements.file.get(this.auditId, url, kind, source ?? null, own ? 1 : 0) as { id: number });
        if (this.files.size >= REMEMBERED) this.files.clear();
        this.files.set(url, id);
      }
      this.statements.use.run(id, pageId);
    }
  }

  /** Store what the run learned about each file */
  settle(files: readonly StoredFile[]): void {
    for (const { url, format, check, status, bytes, bytesAtLeast, transferBytes, redirectsTo, redirects, redirectStatus, reason } of files) {
      this.statements.settle.run({ audit: this.auditId, url, format, check, status, bytes, atLeast: bytesAtLeast ? 1 : null, transferBytes, redirectsTo, redirects, redirectStatus, reason });
    }
  }

  /** Drop the row ids remembered from a transaction that was rolled back */
  forget(): void {
    this.files.clear();
  }
}

/** Store the files of an audit that is saved in one go, after its pages. Call it inside a transaction. */
export function writeAuditFiles(db: Database.Database, auditId: number, files: AuditFiles | undefined): void {
  if (!files) return setFilesState(db, auditId, 'missing');
  const store = new FileStore(db, auditId);
  const pageAt = db.prepare('SELECT id FROM audit_pages WHERE audit_id = ? AND position = ?').pluck();
  for (const [position, list] of files.pages) {
    const pageId = pageAt.get(auditId, position) as number | undefined;
    if (pageId !== undefined) store.writePage(pageId, list);
  }
  store.settle(files.files);
  setFilesState(db, auditId, 'complete', files.leftOut, files.uncounted);
}

/** Remove an audit's files; their uses go with them */
export function clearFiles(db: Database.Database, auditId: number): void {
  db.prepare('DELETE FROM audit_files WHERE audit_id = ?').run(auditId);
}
