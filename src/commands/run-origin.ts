import { originOf } from '../dashboard/origin.js';
import { getAuditsDatabase, type SavedAudit } from '../storage/index.js';
import type { AuditOrigin } from '../types.js';
import { getVersion } from '../version.js';

/** Where the report of the run that just ended comes from; without `saved`, it is not stored and there is nothing to run */
export function originOfRun(saved?: SavedAudit): AuditOrigin {
  const unstored = { engineVersion: getVersion() };
  if (!saved) return unstored;
  try {
    const db = getAuditsDatabase();
    const audit = db.getAudit(saved.auditId);
    return audit ? originOf(db, audit) : unstored;
  } catch {
    // Stored, and not readable now: the id still finds it
    return { ...unstored, auditId: saved.auditId };
  }
}
