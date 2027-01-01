/** The categories whose own score moved: down to the left, up to the right, and the two scores one click away */

import { useEntryState } from '../../lib/useEntryState.js';
import type { StoredComparison } from '../../../electron/shared/ipc-types.js';
import { NOTHING_FIXED, pairUnlikeWhy } from '../../lib/score-change.js';
import { ScoreMoved } from '../AuditList.js';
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
          rows={known.map(({ categoryId, categoryName, delta, gainNotFixed }) => ({ id: categoryId, label: categoryName, tone: 'neutral', left: Math.max(0, -delta), right: Math.max(0, delta), to: null, ...(gainNotFixed && { muted: true }) }))}
        />
      )}
      {known.some(({ gainNotFixed }) => gainNotFixed) && (
        <p className="mt-2 text-[13px] text-[var(--color-text-secondary)]">
          No gain of {known.filter(({ gainNotFixed }) => gainNotFixed).map(({ categoryName }) => categoryName).join(', ')} is a fix: pages with the issues now answer with an error, redirect or show no page.
        </p>
      )}
      {other.length > 0 && (
        <p className="mt-2 text-[13px] text-[var(--color-text-secondary)]">
          Not measured in one of the two, so without a change: {other.map(({ categoryName }) => categoryName).join(', ')}.
        </p>
      )}
      <button type="button" className="btn mt-3" aria-expanded={table} onClick={() => setTable(!table)}>
        {table ? 'Hide the scores' : 'Show the scores'}
      </button>
      {table && <CategoryScores comparison={comparison} rows={[...known, ...other]} muted={muted} />}
    </Section>
  );
}

/** In words, since a dash alone can be a 0, no answer or a category that is new */
const NOT_MEASURED = <span className="text-[13px] text-[var(--color-text-muted)]">not measured</span>;

/** The two scores of each, and the change where both have one */
export function CategoryScores({ comparison, rows, muted }: { comparison: StoredComparison; rows: StoredComparison['categoryDeltas']; muted: boolean }) {
  return (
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
        {rows.map(({ categoryId, categoryName, previousScore, currentScore, delta, measured, gainNotFixed }) => {
          const [before, after] = [measured?.previous === false, measured?.current === false];
          return (
            <tr key={categoryId}>
              <td>{categoryName}</td>
              <td className="num figure">{before ? NOT_MEASURED : previousScore}</td>
              <td className="num figure">{after ? NOT_MEASURED : currentScore}</td>
              <td className="num figure"><ScoreMoved change={before || after ? null : delta} unlike={pairUnlikeWhy(comparison) ?? (muted ? 'these two do not compare' : gainNotFixed ? NOTHING_FIXED : null)} unknown={before && after ? 'not measured in either' : `not measured ${before ? 'before' : 'this time'}`} /></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
