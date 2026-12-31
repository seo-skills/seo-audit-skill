/**
 * Where the points went: a column per category, as wide as its weight, whose
 * empty top is what the category costs the score. The dashboard draws the same
 * from the same points (`ui/components/PointsStrip.tsx`).
 */
import type { CategoryResult } from '../../types.js';
import { getCategoryById } from '../../categories/index.js';
import { hasCategoryScore } from '../../scoring/category-score.js';
import { escapeHtml } from './format.js';

const SHORT: Record<string, string> = {
  security: 'Security', technical: 'Technical', perf: 'Perf', a11y: 'A11y', crawl: 'Crawl', schema: 'Schema', content: 'Content', js: 'JS', eeat: 'E-E-A-T', i18n: 'i18n', htmlval: 'HTML', geo: 'GEO',
};

export interface StripColumn {
  categoryId: string;
  name: string;
  score: number;
  weight: number;
  /** Score points the category's findings cost */
  lost: number;
  /** The same as a share of the column, 0 to 100 */
  hole: number;
  tone: 'fail' | 'warn' | 'none';
  fails: number;
  warns: number;
}

/** A column for each category that is in the score */
export function stripColumns(categories: CategoryResult[], points: ReadonlyMap<string, number>): StripColumn[] {
  const weightOf = (category: CategoryResult) => getCategoryById(category.categoryId)?.weight ?? 0;
  const scored = categories.filter((category) => hasCategoryScore(category) && weightOf(category) > 0);
  const total = scored.reduce((sum, category) => sum + weightOf(category), 0);
  return scored.map((category): StripColumn => {
    const weight = weightOf(category);
    const lost = [...new Set(category.results.map((result) => result.ruleId))].reduce((sum, ruleId) => sum + (points.get(ruleId) ?? 0), 0);
    return {
      categoryId: category.categoryId,
      name: getCategoryById(category.categoryId)?.name ?? category.categoryId,
      score: category.score,
      weight,
      lost,
      // lost = (100 - exact category score) x weight / total weight
      hole: Math.min(100, (lost * total) / weight),
      tone: category.failCount > 0 ? 'fail' : category.warnCount > 0 ? 'warn' : 'none',
      fails: category.failCount,
      warns: category.warnCount,
    };
  });
}

/** The share every category kept, down to a step of 5: it is not drawn. 0 when one of them kept nothing */
export function cutOf(columns: readonly StripColumn[]): number {
  const kept = Math.min(...columns.map(({ hole }) => 100 - hole));
  // A column that lost nothing still has to be seen
  return Math.min(95, Math.floor(kept / 5) * 5);
}

export function renderPointsStrip(categories: CategoryResult[], points: ReadonlyMap<string, number>): string {
  const columns = stripColumns(categories, points);
  if (columns.length === 0) return '';
  const cut = cutOf(columns);
  const missing = columns.reduce((sum, { lost }) => sum + lost, 0);
  const costing = columns.filter(({ lost }) => lost > 0.0005).sort((a, b) => b.lost - a.lost);
  const drawn = columns
    .map(({ categoryId, name, weight, lost, hole, tone }) => {
      const short = SHORT[categoryId] ?? name;
      const label = lost >= 0.3 ? `−${lost.toFixed(1)}` : '';
      return `<div class="strip-col" style="flex-grow: ${weight}"><span class="strip-lost">${label}</span><span class="strip-bar"><span class="strip-hole ${tone}" style="height: ${((hole / (100 - cut)) * 100).toFixed(2)}%"></span></span><span class="strip-name${short.length > 5 ? ' long' : ''}">${escapeHtml(short)}</span></div>`;
    })
    .join('');
  const unscored = categories.filter((category) => !hasCategoryScore(category) && (getCategoryById(category.categoryId)?.weight ?? 0) > 0);
  const rows = [...columns]
    .sort((a, b) => b.lost - a.lost || b.weight - a.weight)
    .map(
      ({ name, weight, score, lost, fails, warns }) =>
        `<tr><td>${escapeHtml(name)}</td><td class="fb-num">${weight}%</td><td class="fb-num">${score}</td><td class="fb-num">${lost.toFixed(2)}</td><td class="fb-num">${fails}</td><td class="fb-num">${warns}</td></tr>`
    )
    .join('');
  const none = unscored
    .map((category) => {
      const definition = getCategoryById(category.categoryId)!;
      return `<tr><td>${escapeHtml(definition.name)}</td><td class="fb-num">${definition.weight}%</td><td colspan="4">Not measured, so not in the score</td></tr>`;
    })
    .join('');
  return `
      <section class="block" id="points">
        <h2 class="block-title">Where the points went</h2>
        <p class="block-note">${missing.toFixed(1)} points missing across ${costing.length} ${costing.length === 1 ? 'category' : 'categories'}. Each column is as wide as its category's weight, and its empty top is what the category costs: red where it has failures, amber where it only warns.${cut > 0 ? ` The lower ${cut}%, which every category kept, is not drawn.` : ''}</p>
        <div class="strip" role="img" aria-label="Points missing by category; the same numbers are in the table below">${drawn}</div>
        ${costing.length > 0 ? `<ul class="link-row">${costing.map(({ categoryId, name, lost }) => `<li><a href="#category-${categoryId}">${escapeHtml(name)} <span class="link-row-count">${lost >= 0.05 ? `−${lost.toFixed(1)}` : 'under 0.1'}</span></a></li>`).join('')}</ul>` : ''}
        <details class="as-table">
          <summary>Show as a table</summary>
          <div class="scroll-box"><table class="issues-table"><thead><tr><th>Category</th><th class="fb-num">Weight</th><th class="fb-num">Score</th><th class="fb-num">Points missing</th><th class="fb-num">Failed</th><th class="fb-num">Warnings</th></tr></thead><tbody>${rows}${none}</tbody></table></div>
        </details>
      </section>`;
}
