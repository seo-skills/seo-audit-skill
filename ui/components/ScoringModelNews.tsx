/**
 * Said once on the audit page: this audit was scored by another model than the
 * one before it, so its score is not to be read against the old ones. The
 * compare page and the trend mark the change every time; a report that is read
 * by itself did not, and a score that fell overnight is where the question
 * comes up. Put away, it stays away until the next model.
 */

import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { StoredComparison } from '../../src/dashboard/contract.js';
import { modelsSentence } from './ScoringModelNote.js';

const SEEN = 'seomator-scoring-model-seen';

/** The latest model the reader was told of. Without storage, none: the note is then said on every visit. */
function lastSeen(): number {
  try {
    return Number(localStorage.getItem(SEEN)) || 0;
  } catch {
    return 0;
  }
}

/** The model to tell of, or null: only one newer than the audit before was scored by, and than the last one told of */
export function newScoringModel(
  comparison: Pick<StoredComparison, 'scoringModelChanged' | 'scoringVersions'> | null | undefined,
  seen: number
): number | null {
  if (!comparison?.scoringModelChanged) return null;
  const { previous, current } = comparison.scoringVersions;
  return current !== null && current > (previous ?? 0) && current > seen ? current : null;
}

export function ScoringModelNews({ comparison, auditId }: { comparison: StoredComparison | null | undefined; auditId: string }) {
  const [seen, setSeen] = useState(lastSeen);
  const model = newScoringModel(comparison, seen);
  if (model === null || !comparison) return null;
  const { previous, current } = comparison.scoringVersions;
  const dismiss = () => {
    setSeen(model);
    try {
      localStorage.setItem(SEEN, String(model));
    } catch {
      // Said again next time
    }
    // The button that had the focus is gone
    document.querySelector<HTMLElement>('#main h1')?.focus({ preventScroll: true });
  };
  return (
    <section aria-labelledby="new-scoring-model" className="py-5 border-b border-[var(--color-border)] flex flex-wrap items-start gap-x-8 gap-y-3">
      <div className="min-w-0 flex-1 basis-[320px] max-w-[72ch]">
        <h2 id="new-scoring-model" className="text-sm font-semibold">New scoring model</h2>
        <p className="mt-1 text-[13px] text-[var(--color-text-secondary)]">
          {modelsSentence(previous, current)} The model is how the checks add up to a score. A new one can move the score, and which
          checks pass, with nothing changed on the site. Read this score against the audits that follow, not the ones before.
        </p>
      </div>
      <div className="flex flex-wrap gap-2 sm:ml-auto">
        <Link to={`/compare/${auditId}`} className="btn">
          What changed since
        </Link>
        <button type="button" className="btn" onClick={dismiss}>
          Got it
        </button>
      </div>
    </section>
  );
}
