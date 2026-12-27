/**
 * Which scoring model scored a stored audit, and where a history of audits
 * moves from one model to the next.
 *
 * A new model (`SCORING_VERSION` in `src/scoring/scoring.ts`) moves scores and
 * verdicts without the site changing. `compare` already refuses to call such a
 * pair a regression (`run-profile.ts`), but a score history drawn as one line
 * reads every jump as the site's doing. These helpers let the CLI trend, the
 * dashboard chart and the compare page mark the change instead.
 *
 * An audit that does not record its model (stored before 7.0.0, before 5.0.0
 * for `analyze`, or before the run options were kept at all) reads as `null`
 * and is shown as "not recorded". It is never assigned a number. Next to an
 * audit that does record one it counts as a change; two unrecorded neighbours
 * cannot be told apart and do not.
 *
 * `compareRunProfiles()`, behind `seomator compare`, agrees only when both
 * audits kept their run options. When either kept none (stored before 3.4.0)
 * it calls the pair comparable, since an unknown profile is not a known
 * difference, while `compare --trend` and the dashboard's trend chart and
 * compare page mark a model change.
 *
 * Pure: imported by `ui/` as well as the CLI.
 */

import type { AuditRunOptions } from '../../types.js';

/** The scoring model a stored run recorded, or null when it recorded none */
export function scoringVersionOf(run: Pick<AuditRunOptions, 'scoringVersion'> | null | undefined): number | null {
  const version = run?.scoringVersion;
  return typeof version === 'number' && Number.isFinite(version) ? version : null;
}

/**
 * The scoring model inside a stored `run_json` column, or null when the row
 * has none or it does not parse: an unreadable run record says nothing about
 * the model.
 */
export function scoringVersionOfStoredRun(runJson: string | null): number | null {
  if (!runJson) return null;
  try {
    return scoringVersionOf(JSON.parse(runJson) as Pick<AuditRunOptions, 'scoringVersion'> | null);
  } catch {
    return null;
  }
}

/** A scoring version for display: the number, or "not recorded" */
export function scoringModelLabel(version: number | null): string {
  return version === null ? 'not recorded' : String(version);
}

/** Whether two audits were scored by different models, as far as their rows say */
export function scoringModelDiffers(previous: number | null, current: number | null): boolean {
  return previous !== current;
}

/** A point in a score history where the scoring model changes */
export interface ScoringModelChange {
  /** Index of the first point scored by the new model */
  index: number;
  previous: number | null;
  current: number | null;
}

/**
 * Every place along a history, oldest first, where a point was scored by a
 * different model than the point before it.
 */
export function scoringModelChanges(points: ReadonlyArray<{ scoringVersion: number | null }>): ScoringModelChange[] {
  const changes: ScoringModelChange[] = [];
  for (let index = 1; index < points.length; index++) {
    const previous = points[index - 1]!.scoringVersion;
    const current = points[index]!.scoringVersion;
    if (scoringModelDiffers(previous, current)) changes.push({ index, previous, current });
  }
  return changes;
}

/** "4 → 5", or "not recorded → 5" */
export function describeScoringModelChange(change: Pick<ScoringModelChange, 'previous' | 'current'>): string {
  return `${scoringModelLabel(change.previous)} → ${scoringModelLabel(change.current)}`;
}
