/**
 * Where the points went (DESIGN.md, "The points list").
 *
 * A row per category, the one that cost the score most first: its name, a bar
 * as long as the points it lost, and the points. Red where the category has
 * failures, amber where it only warns. Six rows; every category, with its
 * weight, score and counts, is one click away in a table.
 *
 * The points are the same the fix queue ranks by, so the two can never
 * disagree: a category's lost points are its fixes' points added up. A row
 * keeps only its category's fixes in the queue. The rows are one Tab stop, and
 * the arrow keys go through them.
 */

import { useState, type CSSProperties } from 'react';
import type { CategoryResult } from '../../src/types.js';
import { CATEGORY_NAMES, type Fix } from '../lib/fixes.js';
import { hasCategoryScore } from '@core/scoring/category-score.js';
import { Tone, tip, useRove, type ChartTone } from './charts/index.js';
import './report.css';

const FIRST = 6;

/** Points as they are written: what is less than a tenth is not said to be none */
const points = (lost: number): string => (lost === 0 ? '0' : lost < 0.05 ? 'under 0.1' : `−${lost.toFixed(1)}`);

const counted = (n: number, one: string, many: string): string | false => n > 0 && `${n} ${n === 1 ? one : many}`;

interface PointsLostProps {
  categories: CategoryResult[];
  weights: Record<string, number>;
  fixes: Fix[];
  active: string | null;
  onPick: (categoryId: string | null) => void;
}

export function PointsLost({ categories, weights, fixes, active, onPick }: PointsLostProps) {
  const [all, setAll] = useState(false);
  const rove = useRove();

  const weighed = categories.filter((c) => (weights[c.categoryId] ?? 0) > 0);
  const rows = weighed
    .filter(hasCategoryScore)
    .map((c) => {
      const own = fixes.filter((f) => f.categoryId === c.categoryId);
      const lost = own.reduce((sum, f) => sum + f.points, 0);
      const fails = own.filter((f) => f.status === 'fail').length;
      const warns = own.length - fails;
      const tone: ChartTone = fails > 0 ? 'fail' : warns > 0 ? 'warn' : 'neutral';
      return { id: c.categoryId, name: CATEGORY_NAMES[c.categoryId] ?? c.categoryId, score: c.score, weight: weights[c.categoryId]!, lost, fails, warns, tone };
    })
    .sort((a, b) => b.lost - a.lost || b.weight - a.weight);
  // A category nothing was measured in is not in the score: a line in the table
  const unscored = weighed.filter((c) => !hasCategoryScore(c));

  if (rows.length === 0) return null;
  const missing = rows.reduce((sum, r) => sum + r.lost, 0);
  const most = rows[0]!.lost;
  const costing = rows.filter((r) => r.lost > 0);
  const pick = (id: string) => onPick(active === id ? null : id);
  const bar = (r: (typeof rows)[number]) => r.lost > 0 && <span className="chart-part" data-fill={`${r.tone}-0`} style={{ width: `${(r.lost / most) * 100}%` }} />;

  return (
    <section aria-labelledby="points-went" className="pt-7">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3">
        <h2 id="points-went" className="text-xl leading-7 font-semibold tracking-[-0.01em]">Where the points went</h2>
        <p className="text-sm text-[var(--color-text-secondary)]">
          <span className="figure">{missing.toFixed(1)}</span> points lost
        </p>
      </div>

      {all ? (
        <div className="relative overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Category</th>
                <th className="num">Points lost</th>
                <th aria-hidden="true" className="w-1/4" />
                <th className="num">Weight</th>
                <th className="num">Score</th>
                <th className="num">Fails</th>
                <th className="num">Warnings</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <button type="button" className="points-pick text-left" aria-pressed={active === r.id} onClick={() => pick(r.id)}>
                      {r.name}
                    </button>
                  </td>
                  <td className="num figure">{r.lost.toFixed(2)}</td>
                  <td aria-hidden="true" className="align-middle!"><span className="chart-track min-w-[80px]">{bar(r)}</span></td>
                  <td className="num figure">{r.weight}%</td>
                  <td className="num figure" style={{ color: r.score < 70 ? 'var(--color-fail)' : r.score < 80 ? 'var(--color-warn)' : undefined }}>
                    {r.score}
                  </td>
                  <td className="num figure">{r.fails || '–'}</td>
                  <td className="num figure">{r.warns || '–'}</td>
                </tr>
              ))}
              {unscored.map((c) => (
                <tr key={c.categoryId}>
                  <td>{CATEGORY_NAMES[c.categoryId] ?? c.categoryId}</td>
                  <td colSpan={2} className="text-[var(--color-text-muted)]">Not measured, so not in the score</td>
                  <td className="num figure">{weights[c.categoryId]}%</td>
                  <td colSpan={3} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : costing.length === 0 ? (
        <p className="text-[13px] text-[var(--color-text-secondary)]">No category lost a point.</p>
      ) : (
        <ul className="chart-rows points-rows" aria-label="Points lost by category" style={{ '--name': '220px', '--digits': '9ch' } as CSSProperties} {...rove.group}>
          {costing.slice(0, FIRST).map((r, i) => (
            <li key={r.id}>
              <button
                type="button"
                className="chart-row points-row"
                {...rove.item(i)}
                aria-pressed={active === r.id}
                onClick={() => pick(r.id)}
                {...tip(r.name, [`score ${r.score} · weight ${r.weight}%`, counted(r.fails, 'check fails', 'checks fail'), counted(r.warns, 'check warns', 'checks warn')].filter(Boolean).join(' · '))}
              >
                <span className="chart-name">
                  <Tone tone={r.tone} />
                  <span className="chart-cut">{r.name}</span>
                </span>{' '}
                <span aria-hidden="true" className="chart-track">{bar(r)}</span>
                <span className="chart-number figure">
                  {points(r.lost)}
                  <span className="sr-only"> points</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn mt-3" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? 'Show as bars' : weighed.length > Math.min(FIRST, costing.length) ? `Show all ${weighed.length} categories` : 'Show as a table'}
      </button>
    </section>
  );
}
