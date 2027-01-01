/** The categories whose own score moved: down to the left, up to the right, and the two scores one click away */

import { useEntryState } from '../../lib/useEntryState.js';
import type { StoredComparison } from '../../../electron/shared/ipc-types.js';
import { pairUnlikeWhy } from '../../lib/score-change.js';
import { ScoreMoved, Unknown } from '../AuditList.js';
import { TwoWay } from '../charts/index.js';
import { Section } from './words.js';

const POINTS = ['point', 'points'] as const;

/** Whether one of the two audits has no score for it: every check there took no reading, so it did not move */
const isUnmeasured = ({ measured }: StoredComparison['categoryDeltas'][number]): boolean => measured !== undefined && !(measured.previous && measured.current);

export function CategoryPoints({ comparison, muted }: { comparison: StoredComparison; muted: boolean }) {
  const [table, setTable] = useEntryState('categories-table', false);
  const moved = comparison.categoryDeltas.filter((row) => row.delta !== 0 || row.measured?.previous !== row.measured?.current);
  const known = moved.filter((row) => !isUnmeasured(row)).sort((a, b) => b.delta - a.delta);
  const other = moved.filter(isUnmeasured);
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
            {[...known, ...other].map(({ categoryId, categoryName, previousScore, currentScore, delta, measured }) => {
              const [before, after] = [measured?.previous === false, measured?.current === false];
              return (
                <tr key={categoryId}>
                  <td>{categoryName}</td>
                  <td className="num figure">{before ? <Unknown words="not measured" /> : previousScore}</td>
                  <td className="num figure">{after ? <Unknown words="not measured" /> : currentScore}</td>
                  <td className="num figure"><ScoreMoved change={before || after ? null : delta} unlike={pairUnlikeWhy(comparison) ?? (muted ? 'these two do not compare' : null)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Section>
  );
}
