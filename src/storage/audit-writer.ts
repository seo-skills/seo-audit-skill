/**
 * Stores a crawl while it runs.
 *
 * The audit's row is created when the crawl starts, in state `running`; each
 * page follows with its findings as it is scored, in small transactions. When
 * the crawl ends the row is completed. When it does not end, everything up to
 * the last write is a readable audit marked `interrupted`: by the run itself
 * when it is cancelled or fails, by the next process that opens the database
 * when it was killed (see `audits-db/runs.ts`).
 *
 * Pages wait at most a second, or until ten have gathered. Another process
 * holding the write lock makes them wait longer: they stay queued and go with
 * the next write, so a second audit writing at the same time costs neither
 * run anything.
 */
import type { AuditRecorder, PageCategory, PageHtml } from '../audit/audit-recorder.js';
import type { PageRecord } from '../site/page-record.js';
import type { StoredFile, UsedFile } from '../site/file-records.js';
import type { LinkTarget, PageLink } from '../site/page-links.js';
import type { AuditResult } from '../types.js';
import { askedRules } from '../audit/rule-selection.js';
import { getAuditsDatabase, type AuditsDatabase } from './audits-db/index.js';
import { HtmlRecorder } from './html-recorder.js';
import { PageStore, type PageBatchEntry } from './audits-db/page-store.js';
import { setFilesState } from './audits-db/file-store.js';
import { setLinksState } from './audits-db/link-store.js';
import { beat, claimRun, HEARTBEAT_MS, markInterrupted, reclaimRun } from './audits-db/runs.js';
import {
  createAuditRow,
  finishAudit,
  isBusy,
  saveAuditToDatabase,
  withBusyRetry,
  type SaveAuditOptions,
  type SavedAudit,
} from './save-audit.js';

/** Pages gathered before a write that does not wait for the timer */
const PAGES_PER_WRITE = 10;
/** The longest a scored page stays in memory only */
const WRITE_AFTER_MS = 1000;

/** The run's row belongs to another process, which continues it */
class RowTakenError extends Error {}

export class AuditWriter implements AuditRecorder {
  /** The stored audit's id, e.g. 2026-08-31-a1b2c3 */
  readonly auditId: string;
  private readonly id: number;
  private readonly store: PageStore;
  private queue: PageBatchEntry[] = [];
  private pages = 0;
  /** The row names the rules the run asks */
  private rulesRecorded = false;
  /** What came of every linked URL; written with the end of the run */
  private targets: LinkTarget[] | undefined;
  /** What came of every file; written with it */
  private settledFiles: { files: StoredFile[]; leftOut: number; uncounted: number } | undefined;
  private timer: NodeJS.Timeout | undefined;
  private readonly heartbeat: NodeJS.Timeout;
  private closed = false;
  /** Why pages stopped being written; `complete` then stores the result whole */
  private failure: unknown;
  /** Stores the pages' HTML; undefined when the run keeps none */
  private readonly htmlRecorder: HtmlRecorder | undefined;

  private constructor(
    private readonly db: AuditsDatabase,
    row: { id: number; auditId: string },
    startUrl: string,
    private readonly options: SaveAuditOptions,
    /** The row held an interrupted audit before, so it is never removed */
    private readonly resumed = false
  ) {
    this.id = row.id;
    this.auditId = row.auditId;
    this.store = new PageStore(db.getDb(), row.id);
    if (options.html) {
      this.htmlRecorder = HtmlRecorder.begin(db.html, options.html, { auditId: row.auditId, url: startUrl, crawl: true }, options.retry);
    }
    this.heartbeat = setInterval(() => this.flush(), HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  /**
   * Create the audit's row and start taking its pages.
   *
   * @throws When the database cannot be written; the caller decides whether
   *         the run goes on without storing
   */
  static begin(startUrl: string, options: SaveAuditOptions = {}): AuditWriter {
    const db = options.db ?? getAuditsDatabase();
    const create = db.getDb().transaction(() => {
      const created = createAuditRow(db, startUrl, options);
      claimRun(db.getDb(), created.id);
      setLinksState(db.getDb(), created.id, 'partial');
      setFilesState(db.getDb(), created.id, 'partial');
      return created;
    });
    return new AuditWriter(db, withBusyRetry(() => create.immediate(), options.retry), startUrl, options);
  }

  /**
   * Take over an interrupted audit's row to run its crawl again. What the
   * row held is cleared; it fills again as the pages are scored.
   *
   * @returns null when another process took it first
   */
  static resume(row: { id: number; auditId: string }, options: SaveAuditOptions = {}): AuditWriter | null {
    const db = options.db ?? getAuditsDatabase();
    if (!withBusyRetry(() => reclaimRun(db.getDb(), row.id), options.retry)) return null;
    // A crawl an older version began may have part of its profile, or none
    if (options.run) {
      const run = JSON.stringify(options.run);
      withBusyRetry(() => db.getDb().prepare('UPDATE audits SET run_json = ? WHERE id = ?').run(run, row.id), options.retry);
    }
    return new AuditWriter(db, row, db.getAuditById(row.id)?.startUrl ?? '', options, true);
  }

  page(page: PageRecord, categories: PageCategory[], links?: PageLink[], files?: UsedFile[]): void {
    if (this.closed || this.failure !== undefined) return;
    this.queue.push({ page, categories, links, files });
    this.pages++;
    if (this.queue.length >= PAGES_PER_WRITE) this.flush();
    else if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), WRITE_AFTER_MS);
      this.timer.unref();
    }
  }

  linkTargets(targets: LinkTarget[]): void {
    this.targets = targets;
  }

  files(files: StoredFile[], leftOut: number, uncounted = 0): void {
    this.settledFiles = { files, leftOut, uncounted };
  }

  html(url: string, read: () => PageHtml): void {
    if (!this.closed) this.htmlRecorder?.add(url, read);
  }

  /** Why the HTML of the last pages was not stored; undefined when it was, or was not asked for */
  get htmlProblem(): string | undefined {
    return this.htmlRecorder?.problem;
  }

  /** Write what waits. A locked database keeps it queued for the next write. */
  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.closed || this.failure !== undefined) return;
    try {
      this.writeQueue();
    } catch (error) {
      if (!isBusy(error)) {
        this.failure = error;
        this.queue = [];
      } else if (this.queue.length > 0) {
        this.timer = setTimeout(() => this.flush(), WRITE_AFTER_MS);
        this.timer.unref();
      }
    }
  }

  private writeQueue(): void {
    const raw = this.db.getDb();
    let recorded = false;
    try {
      raw
        .transaction(() => {
          if (!beat(raw, this.id)) throw new RowTakenError();
          this.store.write(this.queue);
          recorded = this.recordRules();
        })
        .immediate();
      this.queue = [];
      this.rulesRecorded ||= recorded;
    } catch (error) {
      this.store.forget();
      throw error;
    }
  }

  /**
   * Which rules the run asks, beside its settings: an interrupted crawl is read
   * by later versions, which have other rules. With the first pages, since the
   * rules are loaded by then. A complete audit has a row for each, and
   * `finishAudit` writes its settings without them.
   */
  private recordRules(): boolean {
    if (this.rulesRecorded || !this.options.run || this.pages === 0) return false;
    const ids = askedRules(this.options.run);
    if (ids.length === 0) return false;
    this.db.getDb().prepare("UPDATE audits SET run_json = json_set(run_json, '$.ruleIds', json(?)) WHERE id = ? AND run_json IS NOT NULL").run(JSON.stringify(ids), this.id);
    return true;
  }

  /**
   * Store the end of the run: the last pages, the scores and the comparison
   * with the audit before it, in one transaction.
   *
   * @param options - Added to what `begin` was given
   */
  complete(result: AuditResult, options: SaveAuditOptions = {}): SavedAudit {
    const all = { ...this.options, ...options, db: this.db };
    if (this.failure !== undefined) {
      // The pages did not go in one by one; the finished result may
      const saved = saveAuditToDatabase(result, all);
      this.htmlRecorder?.finish(saved.auditId);
      if (this.failure instanceof RowTakenError) this.close();
      else this.remove();
      return saved;
    }
    const finish = (): SavedAudit => {
      try {
        return this.db
          .getDb()
          .transaction(() => {
            if (!beat(this.db.getDb(), this.id)) throw new RowTakenError();
            this.store.write(this.queue);
            if (this.targets) {
              this.store.links.settle(this.targets);
              setLinksState(this.db.getDb(), this.id, 'complete');
            }
            if (this.settledFiles) {
              this.store.files.settle(this.settledFiles.files);
              setFilesState(this.db.getDb(), this.id, 'complete', this.settledFiles.leftOut, this.settledFiles.uncounted);
            }
            return finishAudit(this.db, this.id, this.auditId, result, all);
          })
          .immediate();
      } catch (error) {
        this.store.forget();
        throw error;
      }
    };
    let saved: SavedAudit;
    try {
      saved = withBusyRetry(finish, all.retry);
    } catch (error) {
      if (!(error instanceof RowTakenError)) throw error;
      this.close();
      return saveAuditToDatabase(result, all);
    }
    this.close();
    this.htmlRecorder?.finish();
    return saved;
  }

  /**
   * End a run that did not finish. The pages it stored stay, as an
   * interrupted audit; a run that scored none leaves no trace, unless it was
   * continuing an earlier one.
   *
   * @param keepEmpty - Keep the row even without a scored page: the run
   *   fetched some, and `--resume` can go on from them
   * @returns The stored audit's id, or null when nothing was kept
   */
  interrupt(keepEmpty = false): string | null {
    if (this.closed) return null;
    if (this.pages === 0 && !this.resumed && !keepEmpty) {
      this.remove();
      return null;
    }
    if (this.failure instanceof RowTakenError) {
      this.close();
      return null;
    }
    try {
      withBusyRetry(() => {
        if (this.failure === undefined) this.writeQueue();
        markInterrupted(this.db.getDb(), this.id);
      }, this.options.retry);
    } catch {
      // Still marked `running`: the next process to open the database closes it
    }
    this.close();
    this.htmlRecorder?.finish();
    return this.auditId;
  }

  /** Remove the row this run created, and everything under it */
  private remove(): void {
    this.close();
    try {
      withBusyRetry(() => this.db.deleteAudit(this.auditId), this.options.retry);
    } catch {
      // Left as `running`; it is marked interrupted at the next open
    }
  }

  private close(): void {
    this.closed = true;
    this.queue = [];
    this.targets = undefined;
    this.settledFiles = undefined;
    clearTimeout(this.timer);
    clearInterval(this.heartbeat);
  }
}
