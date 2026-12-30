/**
 * Said where two audits are set side by side and their scores come from
 * different scoring models: a new model moves scores and which checks pass by
 * itself, so the difference is not the site's alone.
 *
 * Drawn the way DESIGN.md draws a state: the warning shape beside its word,
 * the versions in the label style, then one plain sentence. No box.
 */

import type { StoredComparison } from '../../src/dashboard/contract.js';
import { describeScoringModelChange } from '../../src/storage/audits-db/scoring-model.js';
import { Status } from './Status.js';

type ScoringModelComparison = Pick<
  StoredComparison,
  'scoringVersions' | 'scoringModelChanged' | 'engineChanged' | 'previous' | 'current'
>;

/** Which model scored each audit, in a sentence. An unrecorded model is said to be unrecorded, never guessed. */
export function modelsSentence(previous: number | null, current: number | null): string {
  return previous === null
    ? `The earlier audit does not record which scoring model scored it; this one used model ${current}.`
    : current === null
      ? `The earlier audit used scoring model ${previous}; this one does not record which model scored it.`
      : `The earlier audit was scored by model ${previous}, this one by model ${current}.`;
}

/** The same, and why it matters where two audits are side by side */
export function scoringModelSentence(previous: number | null, current: number | null): string {
  return `${modelsSentence(previous, current)} The scoring model is how the checks add up to a score. A new one can change the score, and which checks pass, with nothing changed on the site, so not every difference below is the site's doing.`;
}

export function ScoringModelNote({ comparison }: { comparison: ScoringModelComparison }) {
  if (!comparison.scoringModelChanged) return null;
  const { previous, current } = comparison.scoringVersions;

  return (
    <div role="note" className="mt-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Status status="warn" word="Different scoring models" />
        <span className="label">
          Model {describeScoringModelChange({ previous, current })}
          {comparison.engineChanged &&
            ` · engine ${comparison.previous.engineVersion} → ${comparison.current.engineVersion}`}
        </span>
      </div>
      <p className="mt-1 text-[13px] text-[var(--color-text-secondary)] max-w-[70ch]">
        {scoringModelSentence(previous, current)}
      </p>
    </div>
  );
}
