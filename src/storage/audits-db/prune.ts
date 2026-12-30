/**
 * Which stored audits `seomator db prune` removes, and their removal.
 *
 * Nothing calls this on its own: a user's history goes only when they say so.
 * An audit that is being written, or an interrupted crawl `--resume` can go
 * on from, is never selected, however old it is.
 */
import type { AuditsDatabase } from './index.js';
import { resumablePages } from '../run-journal.js';

/** At least one of the two; with both, an audit must be old and past the number kept */
export interface PruneCriteria {
  /** Only audits that ended longer ago than this */
  olderThanMs?: number;
  /** Per domain, never the newest this many completed audits. Interrupted ones are counted apart, so they push out no complete one */
  keepLatest?: number;
}

export interface PrunableAudit {
  auditId: string;
  domain: string;
  startUrl: string;
  status: string;
  /** When it ended, or its last sign of life; UTC, `YYYY-MM-DD HH:MM:SS` */
  endedAt: string;
  score: number;
  pages: number;
}

export interface PruneSelection {
  remove: PrunableAudit[];
  /** Audits the criteria match that are being written or can be resumed */
  inUse: PrunableAudit[];
}

/** Read what a prune would remove, oldest first in each domain */
export function selectPrunable(db: AuditsDatabase, criteria: PruneCriteria, now = Date.now()): PruneSelection {
  const { olderThanMs, keepLatest } = criteria;
  if (olderThanMs === undefined && keepLatest === undefined) throw new Error('Pruning needs an age or a number to keep.');
  const rows = db
    .getDb()
    .prepare(
      `SELECT audit_id AS auditId, domain, start_url AS startUrl, status, overall_score AS score, pages_audited AS pages,
         datetime(COALESCE(completed_at, started_at)) AS endedAt
       FROM audits ORDER BY domain, julianday(started_at) DESC, id DESC`
    )
    .all() as Array<PrunableAudit & { endedAt: string | null }>;
  const kept = new Map<string, number>();
  const selection: PruneSelection = { remove: [], inUse: [] };
  for (const row of rows) {
    const series = `${row.domain}\0${row.status === 'completed'}`;
    const rank = kept.get(series) ?? 0;
    kept.set(series, rank + 1);
    if (keepLatest !== undefined && rank < keepLatest) continue;
    // A row with no readable date has no age, so an age never selects it
    if (olderThanMs !== undefined && !(now - Date.parse(`${row.endedAt?.replace(' ', 'T')}Z`) > olderThanMs)) continue;
    const audit = { ...row, endedAt: row.endedAt ?? 'unknown' };
    (inUse(db, audit) ? selection.inUse : selection.remove).push(audit);
  }
  selection.remove.reverse();
  selection.remove.sort((a, b) => a.domain.localeCompare(b.domain));
  return selection;
}

function inUse(db: AuditsDatabase, { auditId, status }: Pick<PrunableAudit, 'auditId' | 'status'>): boolean {
  return status === 'running' || (status === 'interrupted' && resumablePages(db, auditId) !== null);
}

/**
 * Remove the selected audits, with their pages' HTML.
 *
 * Asked again for each: a question on a terminal can stand for hours, and one
 * of them may have been resumed since.
 *
 * @returns The audits removed
 */
export function pruneAudits(db: AuditsDatabase, selected: PrunableAudit[]): PrunableAudit[] {
  return selected.filter(({ auditId }) => {
    const status = db.getAudit(auditId)?.status;
    return status !== undefined && !inUse(db, { auditId, status }) && db.deleteAudit(auditId);
  });
}

/**
 * Give the space of removed audits back to the disk. SQLite copies the whole
 * file for it and lets nobody write meanwhile, so it is left out while an audit
 * runs, and only an explicit prune does it.
 *
 * @returns Bytes freed, or null when it could not be done now; the space is then used by the next audits
 */
export function compactAudits(db: AuditsDatabase): number | null {
  const raw = db.getDb();
  const size = (): number => (raw.pragma('page_count', { simple: true }) as number) * (raw.pragma('page_size', { simple: true }) as number);
  try {
    if (raw.prepare("SELECT 1 FROM audits WHERE status = 'running' LIMIT 1").get()) return null;
    const before = size();
    raw.exec('VACUUM');
    raw.pragma('wal_checkpoint(TRUNCATE)');
    return before - size();
  } catch {
    // Open in another process, or no room on the disk for the copy
    return null;
  }
}
