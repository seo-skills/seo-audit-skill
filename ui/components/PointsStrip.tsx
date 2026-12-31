/**
 * Where the points went (DESIGN.md, R4).
 *
 * One column per category, as wide as its weight. The empty top is what that
 * category costs the score, so a column's empty area is its lost points and
 * the biggest hole is the biggest cost: hatched red where the category has
 * failures, amber where it only warns. The part that every category kept is
 * not drawn, and the sentence beside the heading says so; without it, a good
 * site's losses are a few pixels.
 *
 * The hole comes from the same `points` the fix queue ranks by, so the strip
 * and the queue can never disagree: a category's lost points are its fixes'
 * points added up. The strip is one Tab stop, and the arrow keys go through
 * its categories: a column, or, where it is too narrow to name or to hit, the
 * name under the strip (such a column still takes a click). The same numbers,
 * and every category to pick, are one click away as a table.
 */

import { useEffect, useRef, useState } from 'react';
import type { CategoryResult } from '../../src/types.js';
import { CATEGORY_NAMES, type Fix } from '../lib/fixes.js';
import { hasCategoryScore } from '@core/scoring/category-score.js';
import { tip, useRove } from './charts/index.js';
import './report.css';

const SHORT: Record<string, string> = {
  core: 'Core', perf: 'Speed', links: 'Links', images: 'Images', security: 'Security', a11y: 'Access.',
  technical: 'Technical', crawl: 'Crawl', schema: 'Schema', content: 'Content', js: 'JS', social: 'Social',
  eeat: 'E-E-A-T', url: 'URL', redirect: 'Redirect', mobile: 'Mobile', i18n: 'Languages', htmlval: 'HTML',
  geo: 'AI', legal: 'Legal',
};

/** Approximate width of one 11px mono character, for "does the label fit" */
const CHAR = 6.7;
/** Gap between columns, and the least a target may be across (WCAG 2.5.8), in px */
const GAP = 2;
const TARGET = 24;
/** Narrower than this the columns have no names, and the categories that lost most are named under them */
const NARROW = 608;
const NAMED = 8;
/** Points worth writing over a column */
const WRITTEN = 0.3;

/**
 * The share of a column's height that is not drawn, in percent: what every
 * category kept, rounded down to 5. Nothing is cut when one kept nothing, or
 * when none lost anything.
 */
export function cutOf(holes: readonly number[]): number {
  const largest = Math.max(0, ...holes);
  return largest === 0 ? 0 : Math.floor(Math.max(0, 100 - largest) / 5) * 5;
}

interface PointsStripProps {
  categories: CategoryResult[];
  weights: Record<string, number>;
  fixes: Fix[];
  active: string | null;
  onPick: (categoryId: string | null) => void;
}

export function PointsStrip({ categories, weights, fixes, active, onPick }: PointsStripProps) {
  const strip = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1152);
  const [table, setTable] = useState(false);
  const rove = useRove();

  useEffect(() => {
    const element = strip.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // A category nothing was measured in is not in the score: no column, a line in the table
  const scored = categories.filter(hasCategoryScore);
  const unscored = categories.filter((c) => !hasCategoryScore(c) && (weights[c.categoryId] ?? 0) > 0);
  const totalWeight = scored.reduce((sum, c) => sum + (weights[c.categoryId] ?? 0), 0);
  const weighed = scored.filter((c) => (weights[c.categoryId] ?? 0) > 0);
  const columns = width - (weighed.length - 1) * GAP;
  const small = width < NARROW;
  const rows = weighed.map((c) => {
    const own = fixes.filter((f) => f.categoryId === c.categoryId);
    const lost = own.reduce((sum, f) => sum + f.points, 0);
    const weight = weights[c.categoryId]!;
    const across = (weight / totalWeight) * columns;
    // lost = (100 − exact category score) × weight ÷ total weight
    const hole = Math.min(100, (lost * totalWeight) / weight);
    const fails = own.filter((f) => f.status === 'fail').length;
    const warns = own.length - fails;
    const name = CATEGORY_NAMES[c.categoryId] ?? c.categoryId;
    const short = SHORT[c.categoryId] ?? c.categoryId;
    return {
      id: c.categoryId, score: c.score, lost, weight, hole, fails, warns, name, short,
      across,
      tone: fails > 0 ? 'is-fail' : warns > 0 ? 'is-warn' : '',
      // The column is the control only when it can be read and hit
      wide: !small && short.length * CHAR + 4 <= across && across >= TARGET,
      // It begins with the words on it, in their order, so that it can be called by them
      said: `${short} −${lost.toFixed(1)}, ${name}: score ${c.score}, weight ${weight}%, ${lost.toFixed(2)} points missing`,
      tip: tip(name, [`score ${c.score} · weight ${weight}% · −${lost.toFixed(2)} points`, fails > 0 && `${fails} ${fails === 1 ? 'fails' : 'fail'}`, warns > 0 && `${warns} ${warns === 1 ? 'warns' : 'warn'}`].filter(Boolean).join('\n')),
    };
  });

  if (totalWeight === 0) return null;
  const missing = rows.reduce((sum, r) => sum + r.lost, 0);
  const cut = cutOf(rows.map((r) => r.hole));
  const byLost = [...rows].sort((a, b) => b.lost - a.lost || b.weight - a.weight);
  const wide = rows.filter((r) => r.wide);
  const named = small ? byLost.slice(0, NAMED) : rows.filter((r) => !r.wide);
  const pick = (id: string) => onPick(active === id ? null : id);

  return (
    <section aria-labelledby="points-went" className="pt-7">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3">
        <h2 id="points-went" className="text-xl leading-7 font-semibold tracking-[-0.01em]">Where the points went</h2>
        <p className="min-w-0 flex-[1_1_300px] text-sm text-[var(--color-text-secondary)]">
          <span className="figure">{missing.toFixed(1)}</span> points lost. A wide column weighs more.
          {cut > 0 && ` The lower ${cut}%, which every category kept, is not drawn.`}
        </p>
        <button type="button" className="ml-auto min-h-6 text-sm report-link" aria-expanded={table} onClick={() => setTable(!table)}>
          {table ? 'Hide the table' : 'Show as a table'}
        </button>
      </div>

      <div {...rove.group}>
        <div ref={strip} className="strip" role="group" aria-label="Score by category; width is the category's weight">
          {rows.map((r) => {
            const column = { className: 'strip-col', style: { flexBasis: `${(r.weight / totalWeight) * 100}%` }, onClick: () => pick(r.id), ...r.tip };
            const body = (
              <>
                {/* Drawn under the column, and read before its number */}
                {!small && <span className="strip-name">{r.wide && r.short}</span>}{' '}
                {!small && <span className="strip-lost">{r.lost >= WRITTEN && r.across >= 34 && `−${r.lost.toFixed(1)}`}</span>}
                <span className="strip-bar">
                  <span className={`strip-hole ${r.tone}`} style={{ height: `${(r.hole / (100 - cut)) * 100}%` }} />
                </span>
              </>
            );
            return r.wide ? (
              <button key={r.id} type="button" {...column} {...rove.item(wide.indexOf(r))} aria-pressed={active === r.id} aria-label={r.said}>
                {body}
              </button>
            ) : (
              // Its name below is the control; a click here is a shortcut to it
              <span key={r.id} {...column} data-active={active === r.id} aria-hidden="true">
                {body}
              </span>
            );
          })}
        </div>
        {named.length > 0 && (
          <div role="group" aria-label={small ? 'Categories that lost most' : 'Categories with a narrow column'} className="strip-names">
            <span className="text-[var(--color-text-muted)]">{small ? 'Most lost:' : 'Narrow columns:'}</span>
            {named.map((r, i) => (
              <button key={r.id} type="button" className="strip-pick" {...rove.item(wide.length + i)} aria-pressed={active === r.id} aria-label={r.said} onClick={() => pick(r.id)} {...r.tip}>
                {r.short}{' '}
                {r.lost >= 0.05 && <span className="figure text-xs">−{r.lost.toFixed(1)}</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      {table && (
        <div className="mt-3">
          <p className="mb-2 text-[13px] text-[var(--color-text-secondary)]">
            The empty top of a column is what that category costs the score: hatched red where it has failures, amber where it only
            warns. Pick a category to filter the fix queue.
          </p>
          <div className="relative overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="num">Weight</th>
                  <th className="num">Score</th>
                  <th className="num">Points missing</th>
                  <th className="num">Fails</th>
                  <th className="num">Warnings</th>
                </tr>
              </thead>
              <tbody>
                {byLost.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <button type="button" className="strip-pick text-left" aria-pressed={active === r.id} onClick={() => pick(r.id)}>
                        {r.name}
                      </button>
                    </td>
                    <td className="num figure">{r.weight}%</td>
                    <td className="num figure" style={{ color: r.score < 70 ? 'var(--color-fail)' : r.score < 80 ? 'var(--color-warn)' : undefined }}>
                      {r.score}
                    </td>
                    <td className="num figure">{r.lost.toFixed(2)}</td>
                    <td className="num figure">{r.fails || '–'}</td>
                    <td className="num figure">{r.warns || '–'}</td>
                  </tr>
                ))}
                {unscored.map((c) => (
                  <tr key={c.categoryId}>
                    <td>{CATEGORY_NAMES[c.categoryId] ?? c.categoryId}</td>
                    <td className="num figure">{weights[c.categoryId]}%</td>
                    <td colSpan={4} className="text-[var(--color-text-muted)]">Not measured, so not in the score</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
