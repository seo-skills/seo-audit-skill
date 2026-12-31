/** The categories whose own score moved: down to the left, up to the right, and the two scores one click away */

import { useAsync } from '../../lib/hooks.js';
import { getReads } from '../../lib/api-client.js';
import { useEntryState } from '../../lib/useEntryState.js';
import { hasCategoryScore } from '@core/scoring/category-score.js';
import type { StoredComparison } from '../../../electron/shared/ipc-types.js';
import { MODEL_CHANGED } from '../../lib/score-change.js';
import { ScoreMoved, Unknown } from '../AuditList.js';
import { TwoWay } from '../charts/index.js';
import { Section } from './words.js';

const POINTS = ['point', 'points'] as const;

/**
 * The categories nothing was measured in, per audit. The comparison writes
 * their score as 0, as it does for one where everything fails; the audits
 * themselves tell the two apart, and are read only when there is a 0.
 */
function useUnmeasured({ current, previous, categoryDeltas }: StoredComparison): { before: Set<string>; after: Set<string> } | null {
  const doubtful = categoryDeltas.some(({ previousScore, currentScore, delta }) => delta !== 0 && (previousScore === 0 || currentScore === 0));
  const read = useAsync(async () => {
    if (!doubtful) return { before: new Set<string>(), after: new Set<string>() };
    const [before, after] = await Promise.all(
      [previous, current].map(async ({ auditId }) => {
        const detail = await getReads().getAuditDetail(auditId);
        const scored = new Set(detail?.result.categoryResults.filter(hasCategoryScore).map(({ categoryId }) => categoryId));
        return new Set(categoryDeltas.map(({ categoryId }) => categoryId).filter((id) => !scored.has(id)));
      })
    );
    return { before: before!, after: after! };
  }, [previous.auditId, current.auditId, doubtful]);
  return read.data ?? (doubtful ? null : { before: new Set(), after: new Set() });
}

export function CategoryPoints({ comparison, muted }: { comparison: StoredComparison; muted: boolean }) {
  const [table, setTable] = useEntryState('categories-table', false);
  const unmeasured = useUnmeasured(comparison);
  const moved = comparison.categoryDeltas.filter(({ delta }) => delta !== 0);
  const known = moved
    .filter(({ categoryId }) => unmeasured && !unmeasured.before.has(categoryId) && !unmeasured.after.has(categoryId))
    .sort((a, b) => b.delta - a.delta);
  const other = unmeasured ? moved.filter((delta) => !known.includes(delta)) : [];
  if (moved.length === 0) return <Section plain title="Points by category"><p className="text-[13px] text-[var(--color-text-muted)]">No category's score moved.</p></Section>;
  return (
    <Section plain title="Points by category" aside="Of each category's own score">
      {known.length > 0 && (
        <TwoWay
          label="Points by category"
          unit={POINTS}
          names={['Down', 'Up']}
          better="right"
          muted={muted}
          rows={known.map(({ categoryId, categoryName, delta }) => ({ id: categoryId, label: categoryName, tone: 'neutral', left: Math.max(0, -delta), right: Math.max(0, delta), to: null }))}
        />
      )}
      {other.length > 0 && (
        <p className="mt-2 text-[13px] text-[var(--color-text-secondary)]">
          Not measured in one of the two, so without a change: {other.map(({ categoryName }) => categoryName).join(', ')}.
        </p>
      )}
      <button type="button" className="btn mt-3" aria-expanded={table} onClick={() => setTable(!table)}>
        {table ? 'Hide the scores' : 'Show the scores'}
      </button>
      {table && (
        <table className="tbl mt-3 text-[13px]" aria-label="Categories that moved">
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col" className="num">Before</th>
              <th scope="col" className="num">After</th>
              <th scope="col" className="num">Change</th>
            </tr>
          </thead>
          <tbody>
            {[...known, ...other].map(({ categoryId, categoryName, previousScore, currentScore, delta }) => {
              const [before, after] = [unmeasured?.before.has(categoryId), unmeasured?.after.has(categoryId)];
              return (
                <tr key={categoryId}>
                  <td>{categoryName}</td>
                  <td className="num figure">{before ? <Unknown words="not measured" /> : previousScore}</td>
                  <td className="num figure">{after ? <Unknown words="not measured" /> : currentScore}</td>
                  <td className="num figure"><ScoreMoved change={before || after ? null : delta} unlike={comparison.scoringModelChanged ? MODEL_CHANGED : muted ? 'these two do not compare' : null} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Section>
  );
}
