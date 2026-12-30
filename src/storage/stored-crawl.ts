/**
 * What a crawl is stored in while it runs: its audit's row and pages
 * (`audit-writer.ts`), and the journal another run can continue it from
 * (`run-journal.ts`). The CLI, the dashboard, the desktop app and MCP all
 * start a stored crawl here, so what one of them started any of them can
 * show, compare and resume.
 */
import type { RunSettings } from '../config/run-settings.js';
import type { AuditRunOptions } from '../types.js';
import { AuditWriter } from './audit-writer.js';
import { getAuditsDatabase } from './audits-db/index.js';
import { pruneJournals, RunJournal, type InterruptedCrawl } from './run-journal.js';
import type { SaveAuditOptions } from './save-audit.js';

export interface OpenCrawl {
  writer: AuditWriter;
  /** Null when its file could not be written: the crawl is stored, and cannot be resumed */
  journal: RunJournal | null;
  /** False when another process took the interrupted crawl first, and this is a new one */
  resumed: boolean;
}

/**
 * Create the audit's row, or take over the interrupted one.
 *
 * @param options - `run` is the whole profile (`runProfileOf`), so an audit
 *   cut short says how it was measured
 * @param settings - What the journal needs to start this crawl again
 * @throws When the database cannot be written
 */
export function storeCrawl(
  url: string,
  options: SaveAuditOptions & { run: AuditRunOptions },
  settings: RunSettings,
  interrupted?: InterruptedCrawl | null
): OpenCrawl {
  const db = options.db ?? getAuditsDatabase();
  const taken = interrupted ? AuditWriter.resume(interrupted, options) : null;
  if (interrupted && !taken) interrupted.journal.close();
  const writer = taken ?? AuditWriter.begin(url, options);
  try {
    pruneJournals(db);
  } catch {
    // Looked at again by the next crawl
  }
  const journal = taken ? interrupted!.journal : RunJournal.create(db, writer.auditId, settings);
  return { writer, journal, resumed: taken !== null };
}
