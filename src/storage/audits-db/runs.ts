/**
 * Audits that are being written, and those whose writer is gone.
 *
 * A crawl's row is created when it starts, with the process that writes it
 * and a heartbeat. A killed process cannot say it died, so whoever opens the
 * database next checks: a run whose process is gone, or that has not been
 * heard from, becomes `interrupted` and gets the counts and scores of the
 * pages it stored. Rows without a writer (from an older version, or another
 * tool) are never touched.
 */
import * as os from 'node:os';
import type Database from 'better-sqlite3';
import { categories as categoryDefinitions, getCategoryById } from '../../categories/index.js';
import { calculateOverallScore, categoryFromTallies } from '../../scoring/scoring.js';
import { clearFiles, setFilesState } from './file-store.js';
import { clearLinks, matchTargetsToPages, setLinksState } from './link-store.js';
import { readTallies } from './page-store.js';

/** How often a running audit says it is alive */
export const HEARTBEAT_MS = 30_000;
/** Silence after which a run is taken for dead when its process cannot be checked */
export const SILENT_AFTER_MINUTES = 10;

/** Name a row's writer: this process on this machine */
export function claimRun(db: Database.Database, auditId: number): void {
  db.prepare(
    "UPDATE audits SET status = 'running', completed_at = NULL, writer_pid = ?, writer_host = ?, heartbeat_at = datetime('now') WHERE id = ?"
  ).run(process.pid, os.hostname(), auditId);
}

/**
 * Say a run is alive. It takes the row back when another process, seeing no
 * sign of it for a while (a laptop asleep), marked it interrupted.
 *
 * @returns False when the row is another process's now: the run was taken for
 *          dead and continued with `--resume`, or its audit was deleted
 */
export function beat(db: Database.Database, auditId: number): boolean {
  return (
    db
      .prepare("UPDATE audits SET heartbeat_at = datetime('now'), status = 'running', completed_at = NULL WHERE id = ? AND writer_pid = ?")
      .run(auditId, process.pid).changes > 0
  );
}

/**
 * Take an interrupted run's row to continue it, and clear what the run
 * stored: the crawl is run again from its start, with the pages it had
 * answered from its journal (see `run-journal.ts`).
 *
 * @returns False when it is not interrupted any more; another process has it
 */
export function reclaimRun(db: Database.Database, auditId: number): boolean {
  return db
    .transaction(() => {
      const row = db.prepare('SELECT status FROM audits WHERE id = ?').get(auditId) as { status: string } | undefined;
      if (row?.status !== 'interrupted') return false;
      for (const table of ['audit_categories', 'audit_rules', 'audit_pages', 'audit_site']) {
        db.prepare(`DELETE FROM ${table} WHERE audit_id = ?`).run(auditId);
      }
      clearLinks(db, auditId);
      setLinksState(db, auditId, 'partial');
      clearFiles(db, auditId);
      setFilesState(db, auditId, 'partial');
      claimRun(db, auditId);
      return true;
    })
    .immediate();
}

function processGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    // EPERM: it exists and belongs to someone else
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/**
 * Close a run that will not finish: `interrupted`, with the scores and counts
 * of the pages it stored. The rules that need the whole site have no counts,
 * so the scores cover the others.
 *
 * Runs in the caller's transaction, or in one of its own.
 */
export function markInterrupted(db: Database.Database, auditId: number): void {
  db.transaction(() => {
    // It may have finished between the look and the lock
    const row = db.prepare('SELECT status FROM audits WHERE id = ?').get(auditId) as { status: string } | undefined;
    if (row?.status !== 'running') return;
    const categories = [...readTallies(db, auditId)].map(([categoryId, rules]) => categoryFromTallies(categoryId, rules));
    const sum = (read: (category: (typeof categories)[number]) => number) => categories.reduce((n, c) => n + read(c), 0);
    const { pages } = db
      .prepare("SELECT COUNT(*) AS pages FROM audit_pages WHERE audit_id = ? AND state NOT IN ('off-host', 'not-html')")
      .get(auditId) as { pages: number };
    matchTargetsToPages(db, auditId);
    db.prepare('DELETE FROM audit_categories WHERE audit_id = ?').run(auditId);
    const insert = db.prepare(`
      INSERT INTO audit_categories (audit_id, category_id, category_name, score, weight, pass_count, warn_count, fail_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const category of categories) {
      const definition = getCategoryById(category.categoryId);
      insert.run(
        auditId,
        category.categoryId,
        definition?.name ?? category.categoryId,
        category.score,
        definition?.weight ?? 0,
        category.passCount,
        category.warnCount,
        category.failCount
      );
    }
    db.prepare(`
      UPDATE audits
      SET status = 'interrupted', completed_at = COALESCE(heartbeat_at, datetime('now')),
          overall_score = ?, total_rules = ?, passed_count = ?, warning_count = ?, failed_count = ?, pages_audited = ?
      WHERE id = ?
    `).run(
      calculateOverallScore(categories, categoryDefinitions),
      sum((c) => c.rules.reduce((n, r) => n + r.passed + r.warned + r.failed + r.notMeasured, 0)),
      sum((c) => c.passCount),
      sum((c) => c.warnCount),
      sum((c) => c.failCount),
      pages,
      auditId
    );
  }).immediate();
}

/**
 * Mark the runs whose writer is gone as interrupted.
 *
 * A database another process holds the write lock on is left for the next
 * look: this never fails the caller's own work.
 *
 * @returns How many runs were marked
 */
export function sweepInterrupted(db: Database.Database): number {
  let marked = 0;
  try {
    const running = db
      .prepare(
        `SELECT id, writer_pid, writer_host,
           (heartbeat_at IS NULL OR heartbeat_at < datetime('now', '-${SILENT_AFTER_MINUTES} minutes')) AS silent
         FROM audits WHERE status = 'running' AND writer_host IS NOT NULL`
      )
      .all() as Array<{ id: number; writer_pid: number | null; writer_host: string; silent: number }>;
    for (const run of running) {
      const here = run.writer_host === os.hostname();
      if (here && run.writer_pid === process.pid) continue;
      if (run.silent === 1 || (here && run.writer_pid !== null && processGone(run.writer_pid))) {
        markInterrupted(db, run.id);
        marked++;
      }
    }
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code !== 'string' || !/^SQLITE_(BUSY|LOCKED|READONLY)/.test(code)) throw error;
  }
  return marked;
}
