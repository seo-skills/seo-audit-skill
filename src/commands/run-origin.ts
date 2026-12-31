import { storedFacts } from '../dashboard/origin.js';
import { getAuditsDatabase, type SavedAudit } from '../storage/index.js';
import type { AuditOrigin, AuditResult } from '../types.js';
import { getVersion } from '../version.js';

/** What the report of the run that just ended says of where it comes from; without `saved`, it is not stored and there is nothing to run */
export function factsOfRun(saved?: SavedAudit): Pick<AuditResult, 'brokenInternalLinks'> & { origin: AuditOrigin } {
  const unstored = { engineVersion: getVersion() };
  if (!saved) return { origin: unstored };
  try {
    const db = getAuditsDatabase();
    const { origin = unstored, ...facts } = storedFacts(db, db.getAudit(saved.auditId)!);
    return { origin, ...facts };
  } catch {
    // Stored, and not readable now: the id still finds it
    return { origin: { ...unstored, auditId: saved.auditId } };
  }
}
