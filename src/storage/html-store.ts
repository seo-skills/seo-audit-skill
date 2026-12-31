/**
 * The HTML of audited pages, for reading it later and for showing what
 * changed between two audits.
 *
 * It lives in a file of its own, `html.db`, beside `audits.db`. Page HTML is
 * most of the bytes and the least of the history: apart from it, audits.db
 * stays small to copy and back up, its writes do not wait for blobs, and the
 * space of dropped HTML goes back to the disk in small steps (incremental
 * vacuum), where a VACUUM of audits.db would copy the whole history under an
 * exclusive lock. Deleting `html.db` loses the HTML and nothing else.
 *
 * Each distinct document is stored once, compressed, under the SHA-256 of its
 * text; pages point to it. A page that did not change between two crawls
 * costs one small row the second time.
 *
 * HTML is kept for the last few crawls of a site and up to a total size. Over
 * either limit the oldest crawl's HTML goes, never its audit: the crawl's row
 * here stays and says that its HTML was removed, and why.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { openDatabase } from './open-database.js';
import type { StorageConfig } from '../config/schema.js';

/** What to keep, and how much of it */
export interface HtmlPolicy {
  /** Store HTML at all */
  save: boolean;
  /** Store the browser-rendered DOM too, on a run that renders */
  rendered: boolean;
  /** Crawls of one site whose HTML is kept */
  crawlsPerSite: number;
  /** Most bytes `html.db` holds */
  maxBytes: number;
}

export function htmlPolicy(config: StorageConfig): HtmlPolicy {
  return {
    save: config.save_html,
    rendered: config.save_rendered_html,
    crawlsPerSite: config.html_crawls_per_site,
    maxBytes: config.html_max_mb * 1024 * 1024,
  };
}

/** Why an audit's HTML was removed: newer crawls of the site, or the size limit */
export type HtmlRemovalReason = 'newer-crawls' | 'size-limit';

/**
 * Whether an audit's HTML can be read.
 *
 * `partial`: storing stopped while the crawl ran (the size limit was reached,
 * or the file could not be written), so its last pages are missing. `removed`: it was stored and has been dropped since.
 * `not-stored`: it never was (an older version, a run told not to, `analyze`).
 */
export type HtmlState = 'stored' | 'partial' | 'removed' | 'not-stored';

export interface HtmlStatus {
  state: HtmlState;
  /** Pages with HTML */
  pages: number;
  /** Of those, pages with a rendered DOM as well */
  renderedPages: number;
  /** Bytes of their documents, uncompressed */
  rawBytes: number;
  /** Bytes the same documents take on disk; some may be shared with other audits */
  storedBytes: number;
  removedReason: HtmlRemovalReason | null;
  /** What to tell a reader who asks for HTML that is not there; null when all of it is */
  message: string | null;
}

export interface StoredPageHtml {
  url: string;
  html: string;
  /** Which of the two documents this is */
  kind: 'source' | 'rendered';
  /** SHA-256 of the text: equal in two audits when the page is the same byte for byte */
  hash: string;
  rawBytes: number;
  storedBytes: number;
}

/** The documents of a page by their ids in the store */
export interface PageDocuments {
  source: number;
  /** null when no rendered DOM is stored */
  rendered: number | null;
  /** Of the source, uncompressed */
  bytes: number;
}

export interface HtmlStats {
  /** Size of `html.db` */
  fileBytes: number;
  /** Audits whose HTML is stored, and whose HTML was removed */
  audits: number;
  removedAudits: number;
  pages: number;
  /** Distinct documents: identical pages share one */
  documents: number;
  /** What the pages would take, each on its own and uncompressed */
  rawBytes: number;
  /** What the documents take, compressed */
  storedBytes: number;
}

/** Pages deleted per transaction, so another process never waits long for the lock */
const DELETE_STEP = 200;
/** Database pages given back to the disk per step (about 4 MB) */
const VACUUM_STEP = 1000;
/** A surrogate half without its partner, which UTF-8 cannot carry */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export const HTML_REMOVED_MESSAGE = 'HTML no longer stored for this crawl';
const REASON_TEXT: Record<HtmlRemovalReason, string> = {
  'newer-crawls': 'newer crawls of the site took its place ([storage] html_crawls_per_site)',
  'size-limit': 'the storage limit was reached ([storage] html_max_mb)',
};

/** A document ready to be written */
export interface PreparedDocument {
  hash: Buffer;
  rawBytes: number;
  encoding: 'utf8' | 'utf16le';
  bytes: Buffer;
}

/** The store's file for an audits database: `html.db` beside `audits.db` */
export function htmlStorePath(auditsPath: string): string {
  const name = path.basename(auditsPath);
  return path.join(path.dirname(auditsPath), name === 'audits.db' ? 'html.db' : `${name}.html.db`);
}

interface CrawlRow {
  id: number;
  auditId: string;
  series: string;
}

export class HtmlStore {
  readonly path: string;
  private connection: Database.Database | undefined;

  /** @param audits - The audits database the HTML belongs to */
  constructor(private readonly audits: Database.Database, auditsPath: string) {
    this.path = htmlStorePath(auditsPath);
  }

  /** The open file. Null when there is none and `create` is not asked for. */
  private open(create = false): Database.Database | null {
    if (this.connection) return this.connection;
    if (!fs.existsSync(this.path)) {
      if (!create) return null;
      // Whole pages, perhaps of a site not public yet: its owner's alone
      try {
        fs.closeSync(fs.openSync(this.path, 'wx', 0o600));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    const db = openDatabase(this.path);
    try {
      // Short: a wait blocks the crawl, and a page that cannot be written now
      // goes with the next one (see `html-recorder.ts`)
      db.pragma('busy_timeout = 100');
      // Only takes effect on a file with no tables yet
      db.pragma('auto_vacuum = INCREMENTAL');
      db.pragma('journal_mode = WAL');
      db.pragma('synchronous = NORMAL');
      db.pragma('foreign_keys = ON');
      db.exec(`
        CREATE TABLE IF NOT EXISTS crawls (
          id INTEGER PRIMARY KEY,
          audit_id TEXT NOT NULL UNIQUE,
          series TEXT NOT NULL,
          started_at TEXT NOT NULL,
          incomplete INTEGER NOT NULL DEFAULT 0,
          removed_at TEXT,
          removed_reason TEXT
        );
        CREATE TABLE IF NOT EXISTS documents (
          id INTEGER PRIMARY KEY,
          hash BLOB NOT NULL UNIQUE,
          raw_bytes INTEGER NOT NULL,
          stored_bytes INTEGER NOT NULL,
          encoding TEXT NOT NULL,
          codec TEXT NOT NULL,
          data BLOB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pages (
          crawl_id INTEGER NOT NULL REFERENCES crawls(id) ON DELETE CASCADE,
          url TEXT NOT NULL,
          source_id INTEGER NOT NULL REFERENCES documents(id),
          rendered_id INTEGER REFERENCES documents(id),
          PRIMARY KEY (crawl_id, url)
        ) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS idx_pages_source ON pages(source_id);
        CREATE INDEX IF NOT EXISTS idx_pages_rendered ON pages(rendered_id);
      `);
    } catch (error) {
      db.close();
      throw error;
    }
    return (this.connection = db);
  }

  close(): void {
    this.connection?.close();
    this.connection = undefined;
  }

  // ===========================================================================
  // Reading
  // ===========================================================================

  /** One page's HTML in an audit; null when it is not stored (see {@link status}) */
  page(auditId: string, url: string, kind: StoredPageHtml['kind'] = 'source'): StoredPageHtml | null {
    const row = this.open()
      ?.prepare(
        `SELECT p.url, d.hash, d.raw_bytes, d.stored_bytes, d.encoding, d.data
         FROM crawls c JOIN pages p ON p.crawl_id = c.id
         JOIN documents d ON d.id = ${kind === 'rendered' ? 'p.rendered_id' : 'p.source_id'}
         WHERE c.audit_id = ? AND c.removed_at IS NULL AND p.url = ?`
      )
      .get(auditId, url) as
      | { url: string; hash: Buffer; raw_bytes: number; stored_bytes: number; encoding: 'utf8' | 'utf16le'; data: Buffer }
      | undefined;
    if (!row) return null;
    return {
      url: row.url,
      html: zlib.brotliDecompressSync(row.data).toString(row.encoding),
      kind,
      hash: row.hash.toString('hex'),
      rawBytes: row.raw_bytes,
      storedBytes: row.stored_bytes,
    };
  }

  /** Every audit that has this page's HTML, newest first, with the hash that says whether it differs */
  versions(url: string, kind: StoredPageHtml['kind'] = 'source'): Array<Omit<StoredPageHtml, 'html'> & { auditId: string }> {
    const rows = this.open()
      ?.prepare(
        `SELECT c.audit_id AS auditId, p.url, d.hash, d.raw_bytes AS rawBytes, d.stored_bytes AS storedBytes
         FROM crawls c JOIN pages p ON p.crawl_id = c.id AND p.url = ?
         JOIN documents d ON d.id = ${kind === 'rendered' ? 'p.rendered_id' : 'p.source_id'}
         WHERE c.removed_at IS NULL ORDER BY c.started_at DESC, c.id DESC`
      )
      .all(url) as Array<{ auditId: string; url: string; hash: Buffer; rawBytes: number; storedBytes: number }> | undefined;
    return (rows ?? []).map((row) => ({ ...row, kind, hash: row.hash.toString('hex') }));
  }

  /** The pages of an audit whose HTML is stored, by URL */
  pages(auditId: string): Array<{ url: string; rawBytes: number; storedBytes: number; rendered: boolean }> {
    const rows = this.open()
      ?.prepare(
        `SELECT p.url, d.raw_bytes AS rawBytes, d.stored_bytes AS storedBytes, p.rendered_id IS NOT NULL AS rendered
         FROM crawls c JOIN pages p ON p.crawl_id = c.id JOIN documents d ON d.id = p.source_id
         WHERE c.audit_id = ? AND c.removed_at IS NULL ORDER BY p.url`
      )
      .all(auditId) as Array<{ url: string; rawBytes: number; storedBytes: number; rendered: number }> | undefined;
    return (rows ?? []).map((row) => ({ ...row, rendered: row.rendered === 1 }));
  }

  /** Which document each page of an audit is, without reading any: one text has one id, in every audit */
  documents(auditId: string): Map<string, PageDocuments> {
    const rows = this.open()
      ?.prepare(
        `SELECT p.url, p.source_id AS source, p.rendered_id AS rendered, d.raw_bytes AS bytes
         FROM crawls c JOIN pages p ON p.crawl_id = c.id JOIN documents d ON d.id = p.source_id
         WHERE c.audit_id = ? AND c.removed_at IS NULL`
      )
      .all(auditId) as Array<PageDocuments & { url: string }> | undefined;
    return new Map((rows ?? []).map(({ url, ...documents }) => [url, documents]));
  }

  /** Whether an audit's HTML is stored, and if not, what to say about it */
  status(auditId: string): HtmlStatus {
    const none = { pages: 0, renderedPages: 0, rawBytes: 0, storedBytes: 0, removedReason: null };
    const db = this.open();
    const crawl = db?.prepare('SELECT id, incomplete, removed_reason AS reason FROM crawls WHERE audit_id = ?').get(auditId) as
      | { id: number; incomplete: number; reason: HtmlRemovalReason | null }
      | undefined;
    if (!db || !crawl) return { ...none, state: 'not-stored', message: 'HTML was not stored for this audit' };
    if (crawl.reason) {
      return { ...none, state: 'removed', removedReason: crawl.reason, message: `${HTML_REMOVED_MESSAGE}: ${REASON_TEXT[crawl.reason]}` };
    }
    const counts = db
      .prepare('SELECT COUNT(*) AS pages, COUNT(rendered_id) AS renderedPages FROM pages WHERE crawl_id = ?')
      .get(crawl.id) as { pages: number; renderedPages: number };
    const sizes = db
      .prepare(
        `SELECT COALESCE(SUM(raw_bytes), 0) AS rawBytes, COALESCE(SUM(stored_bytes), 0) AS storedBytes FROM documents
         WHERE id IN (SELECT source_id FROM pages WHERE crawl_id = ? UNION SELECT rendered_id FROM pages WHERE crawl_id = ?)`
      )
      .get(crawl.id, crawl.id) as { rawBytes: number; storedBytes: number };
    return {
      ...counts,
      ...sizes,
      removedReason: null,
      state: crawl.incomplete ? 'partial' : 'stored',
      message: crawl.incomplete
        ? `HTML is stored for only ${counts.pages} pages of this crawl: the storage limit was reached ([storage] html_max_mb), or html.db could not be written`
        : null,
    };
  }

  /** Disk use; null when no HTML was ever stored */
  stats(): HtmlStats | null {
    const db = this.open();
    if (!db) return null;
    const counts = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM crawls WHERE removed_at IS NULL) AS audits,
           (SELECT COUNT(*) FROM crawls WHERE removed_at IS NOT NULL) AS removedAudits,
           (SELECT COUNT(*) FROM pages) AS pages,
           (SELECT COUNT(*) FROM documents) AS documents,
           (SELECT COALESCE(SUM(stored_bytes), 0) FROM documents) AS storedBytes,
           (SELECT COALESCE(SUM(d.raw_bytes), 0) FROM pages p JOIN documents d ON d.id = p.source_id)
             + (SELECT COALESCE(SUM(d.raw_bytes), 0) FROM pages p JOIN documents d ON d.id = p.rendered_id) AS rawBytes`
      )
      .get() as Omit<HtmlStats, 'fileBytes'>;
    return { ...counts, fileBytes: fs.statSync(this.path).size };
  }

  // ===========================================================================
  // Writing
  // ===========================================================================

  /**
   * Start an audit's HTML. An audit that has some already (a crawl continued
   * with `--resume`) starts again empty; the documents stay until
   * {@link prune}, so writing the same pages again adds nothing.
   *
   * @param series - What the per-site limit counts together
   * @returns The id its pages are written under
   */
  begin(auditId: string, series: string): number {
    const db = this.open(true)!;
    return db
      .transaction(() => {
        const old = db.prepare('SELECT started_at FROM crawls WHERE audit_id = ?').pluck().get(auditId) as string | undefined;
        if (old !== undefined) db.prepare('DELETE FROM crawls WHERE audit_id = ?').run(auditId);
        const { lastInsertRowid } = db
          .prepare('INSERT INTO crawls (audit_id, series, started_at) VALUES (?, ?, ?)')
          .run(auditId, series, old ?? new Date().toISOString());
        return Number(lastInsertRowid);
      })
      .immediate();
  }

  /**
   * Compress a document, unless one with the same text is stored already
   *
   * @param whole - Compress it all the same, for a page that is written later
   */
  prepare(html: string, whole = false): PreparedDocument {
    const encoding = LONE_SURROGATE.test(html) ? 'utf16le' : 'utf8';
    const raw = Buffer.from(html, encoding);
    const hash = createHash('sha256').update(raw).digest();
    const known = !whole && this.open(true)!.prepare('SELECT 1 FROM documents WHERE hash = ?').get(hash) !== undefined;
    return { hash, encoding, rawBytes: raw.length, bytes: known ? Buffer.alloc(0) : compress(raw) };
  }

  /**
   * Write one page. Writing it again replaces it.
   *
   * @returns False when a document taken for stored has been removed since:
   *          prepare the page again
   * @throws When the crawl's row is gone (another process took the audit over)
   */
  write(crawlId: number, url: string, source: PreparedDocument, rendered?: PreparedDocument): boolean {
    const db = this.open(true)!;
    const idOf = (document: PreparedDocument): number | undefined => {
      const id = db.prepare('SELECT id FROM documents WHERE hash = ?').pluck().get(document.hash) as number | undefined;
      if (id !== undefined || document.bytes.length === 0) return id;
      return Number(
        db
          .prepare("INSERT INTO documents (hash, raw_bytes, stored_bytes, encoding, codec, data) VALUES (?, ?, ?, ?, 'br', ?)")
          .run(document.hash, document.rawBytes, document.bytes.length, document.encoding, document.bytes).lastInsertRowid
      );
    };
    return db
      .transaction(() => {
        const ids = [idOf(source), rendered && idOf(rendered)];
        if (ids[0] === undefined || (rendered && ids[1] === undefined)) return false;
        db.prepare(
          `INSERT INTO pages (crawl_id, url, source_id, rendered_id) VALUES (?, ?, ?, ?)
           ON CONFLICT(crawl_id, url) DO UPDATE SET source_id = excluded.source_id, rendered_id = excluded.rendered_id`
        ).run(crawlId, url, ids[0], ids[1] ?? null);
        return true;
      })
      .immediate();
  }

  /** Bytes in use, leaving out space freed and not yet given back */
  usedBytes(): number {
    const db = this.open();
    if (!db) return 0;
    const read = (name: string) => db.pragma(name, { simple: true }) as number;
    return (read('page_count') - read('freelist_count')) * read('page_size');
  }

  /**
   * Remove the oldest crawls' HTML until `bytes` more fit under `maxBytes`.
   * A running audit's is never removed.
   *
   * @returns False when they do not fit whatever is removed
   */
  makeRoom(bytes: number, maxBytes: number, keep?: number): boolean {
    if (this.usedBytes() + bytes <= maxBytes) return true;
    for (const crawl of this.removable()) {
      if (crawl.id === keep) continue;
      this.remove(crawl.id, 'size-limit');
      if (this.usedBytes() + bytes <= maxBytes) return true;
    }
    return false;
  }

  /** Storing stopped before the crawl did: say that pages are missing */
  markIncomplete(crawlId: number): void {
    this.open()?.prepare('UPDATE crawls SET incomplete = 1 WHERE id = ?').run(crawlId);
  }

  /** The audit was stored under another id */
  rename(crawlId: number, auditId: string): void {
    this.open()?.prepare('UPDATE crawls SET audit_id = ? WHERE id = ?').run(auditId, crawlId);
  }

  /** Forget an audit's HTML altogether; for an audit that is deleted */
  delete(auditId: string): void {
    const db = this.open();
    const id = db?.prepare('SELECT id FROM crawls WHERE audit_id = ?').pluck().get(auditId) as number | undefined;
    if (!db || id === undefined) return;
    this.dropPages(id);
    db.prepare('DELETE FROM crawls WHERE id = ?').run(id);
    this.giveBack();
  }

  /**
   * Apply the limits: the last `crawlsPerSite` crawls of each site, then the
   * total size, oldest first. Interrupted crawls are held to the same number
   * among themselves, so they never push out a complete one. Also drops what
   * no audit refers to, and gives freed space back to the disk.
   *
   * @param keep - The crawl that just ended, which the size limit spares
   */
  prune(policy: Pick<HtmlPolicy, 'crawlsPerSite' | 'maxBytes'>, keep?: number): void {
    const db = this.open();
    if (!db) return;
    const crawls = this.crawls();
    // Read after the crawls: an audit always exists before its HTML does
    const statuses = this.auditStatuses();
    for (const crawl of crawls) {
      if (statuses.has(crawl.auditId)) continue;
      this.dropPages(crawl.id);
      db.prepare('DELETE FROM crawls WHERE id = ?').run(crawl.id);
    }
    const seen = new Map<string, number>();
    const sites = this.auditSites();
    for (const crawl of [...crawls].reverse()) {
      const status = statuses.get(crawl.auditId);
      if (status === undefined || status === 'running') continue;
      const group = `${status === 'completed'} ${crawl.series.startsWith('site ') ? `site ${sites.get(crawl.auditId)}` : crawl.series}`;
      const rank = (seen.get(group) ?? 0) + 1;
      seen.set(group, rank);
      if (rank > policy.crawlsPerSite) this.remove(crawl.id, 'newer-crawls');
    }
    this.makeRoom(0, policy.maxBytes, keep);
    // Left by a process stopped while it removed them
    const cut = db.prepare('SELECT id FROM crawls WHERE removed_at IS NOT NULL AND EXISTS (SELECT 1 FROM pages WHERE crawl_id = crawls.id)').pluck();
    for (const id of cut.all() as number[]) this.dropPages(id);
    db.prepare(
      `DELETE FROM documents WHERE NOT EXISTS (SELECT 1 FROM pages WHERE source_id = documents.id)
         AND NOT EXISTS (SELECT 1 FROM pages WHERE rendered_id = documents.id)`
    ).run();
    this.giveBack();
  }

  /** Crawls that still have HTML, oldest first */
  private crawls(): CrawlRow[] {
    return this.open()!
      .prepare('SELECT id, audit_id AS auditId, series FROM crawls WHERE removed_at IS NULL ORDER BY started_at, id')
      .all() as CrawlRow[];
  }

  private removable(): CrawlRow[] {
    const crawls = this.crawls();
    const statuses = this.auditStatuses();
    return crawls.filter((crawl) => statuses.get(crawl.auditId) !== 'running');
  }

  private auditStatuses(): Map<string, string> {
    const rows = this.audits.prepare('SELECT audit_id, status FROM audits').all() as Array<{ audit_id: string; status: string }>;
    return new Map(rows.map((row) => [row.audit_id, row.status]));
  }

  /** The site of each audit; a crawl stored before 9.0 names its host without the port */
  private auditSites(): Map<string, string> {
    const rows = this.audits.prepare('SELECT audit_id, domain FROM audits').all() as Array<{ audit_id: string; domain: string }>;
    return new Map(rows.map((row) => [row.audit_id, row.domain]));
  }

  private remove(crawlId: number, reason: HtmlRemovalReason): void {
    // Marked first: stopped half way, it reads as removed, and the rest goes at the next prune
    this.open()!
      .prepare("UPDATE crawls SET removed_at = datetime('now'), removed_reason = ? WHERE id = ?")
      .run(reason, crawlId);
    this.dropPages(crawlId);
  }

  /** Delete a crawl's pages and the documents nothing else refers to */
  private dropPages(crawlId: number): void {
    const db = this.open()!;
    const some = db.prepare('SELECT url, source_id, rendered_id FROM pages WHERE crawl_id = ? LIMIT ?');
    const drop = db.prepare('DELETE FROM pages WHERE crawl_id = ? AND url = ?');
    const free = db.prepare(
      `DELETE FROM documents WHERE id = ? AND NOT EXISTS (SELECT 1 FROM pages WHERE source_id = documents.id)
         AND NOT EXISTS (SELECT 1 FROM pages WHERE rendered_id = documents.id)`
    );
    const step = db.transaction(() => {
      const rows = some.all(crawlId, DELETE_STEP) as Array<{ url: string; source_id: number; rendered_id: number | null }>;
      for (const row of rows) drop.run(crawlId, row.url);
      for (const row of rows) {
        free.run(row.source_id);
        if (row.rendered_id !== null) free.run(row.rendered_id);
      }
      return rows.length;
    });
    while (step.immediate() === DELETE_STEP);
  }

  /** Shrink the file by the space that was freed */
  private giveBack(): void {
    const db = this.open()!;
    const free = () => db.pragma('freelist_count', { simple: true }) as number;
    for (let left = free(); left > 0; ) {
      db.pragma(`incremental_vacuum(${VACUUM_STEP})`);
      const now = free();
      if (now >= left) break;
      left = now;
    }
    // Moves what the log holds into the file, so its size is the real one
    db.pragma('wal_checkpoint(TRUNCATE)');
  }
}

/** Brotli 5: on real pages, a third smaller than gzip 6 in half its time (1 to 2 ms a page) */
function compress(raw: Buffer): Buffer {
  const { BROTLI_PARAM_QUALITY, BROTLI_PARAM_SIZE_HINT } = zlib.constants;
  return zlib.brotliCompressSync(raw, { params: { [BROTLI_PARAM_QUALITY]: 5, [BROTLI_PARAM_SIZE_HINT]: raw.length } });
}
