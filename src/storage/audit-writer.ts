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
import type { AuditRecorder, PageCategory } from '../audit-recorder.js';
import type { PageRecord } from '../site/page-record.js';
import type { AuditResult } from '../types.js';
import { getAuditsDatabase, type AuditsDatabase } from './audits-db/index.js';
import { PageStore, type PageBatchEntry } from './audits-db/page-store.js';
import { beat, claimRun, HEARTBEAT_MS, markInterrupted } from './audits-db/runs.js';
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

export class AuditWriter implements AuditRecorder {
  /** The stored audit's id, e.g. 2026-08-31-a1b2c3 */
  readonly auditId: string;
  private readonly id: number;
  private readonly store: PageStore;
  private queue: PageBatchEntry[] = [];
  private pages = 0;
  private timer: NodeJS.Timeout | undefined;
  private readonly heartbeat: NodeJS.Timeout;
  private closed = false;
  /** Why pages stopped being written; `complete` then stores the result whole */
  private failure: unknown;

  private constructor(
    private readonly db: AuditsDatabase,
    startUrl: string,
    private readonly options: SaveAuditOptions
  ) {
    const row = withBusyRetry(
      () =>
        db
          .getDb()
          .transaction(() => {
            const created = createAuditRow(db, startUrl, options);
            claimRun(db.getDb(), created.id);
            return created;
          })
          .immediate(),
      options.retry
    );
    this.id = row.id;
    this.auditId = row.auditId;
    this.store = new PageStore(db.getDb(), row.id);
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
    return new AuditWriter(options.db ?? getAuditsDatabase(), startUrl, options);
  }

  page(page: PageRecord, categories: PageCategory[]): void {
    if (this.closed || this.failure !== undefined) return;
    this.queue.push({ page, categories });
    this.pages++;
    if (this.queue.length >= PAGES_PER_WRITE) this.flush();
    else if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), WRITE_AFTER_MS);
      this.timer.unref();
    }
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
    try {
      raw
        .transaction(() => {
          this.store.write(this.queue);
          beat(raw, this.id);
        })
        .immediate();
      this.queue = [];
    } catch (error) {
      this.store.forget();
      throw error;
    }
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
      this.remove();
      return saveAuditToDatabase(result, all);
    }
    const saved = withBusyRetry(() => {
      try {
        return this.db
          .getDb()
          .transaction(() => {
            this.store.write(this.queue);
            return finishAudit(this.db, this.id, this.auditId, result, all);
          })
          .immediate();
      } catch (error) {
        this.store.forget();
        throw error;
      }
    }, all.retry);
    this.close();
    return saved;
  }

  /**
   * End a run that did not finish. The pages it stored stay, as an
   * interrupted audit; a run that scored none leaves no trace.
   *
   * @returns The stored audit's id, or null when nothing was kept
   */
  interrupt(): string | null {
    if (this.closed) return null;
    if (this.pages === 0) {
      this.remove();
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
    clearTimeout(this.timer);
    clearInterval(this.heartbeat);
  }
}
