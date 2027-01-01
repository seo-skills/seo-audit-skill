/**
 * Where the points went: a bar per category, as long as the points it lost, the
 * costliest first. The dashboard draws the same from the same points
 * (`ui/components/PointsLost.tsx`).
 */
import type { CategoryResult } from '../../types.js';
import { getCategoryById } from '../../categories/index.js';
import { hasCategoryScore } from '../../scoring/category-score.js';
import { escapeHtml } from './format.js';

const FIRST = 6;

export interface CategoryLoss {
  categoryId: string;
  name: string;
  score: number;
  weight: number;
  /** Score points the category's findings cost */
  lost: number;
  tone: 'fail' | 'warn' | 'none';
  fails: number;
  warns: number;
}

const weightOf = (category: CategoryResult): number => getCategoryById(category.categoryId)?.weight ?? 0;

/** Each category that is in the score, the one that lost most first */
export function categoryLosses(categories: CategoryResult[], points: ReadonlyMap<string, number>): CategoryLoss[] {
  return categories
    .filter((category) => hasCategoryScore(category) && weightOf(category) > 0)
    .map((category): CategoryLoss => ({
      categoryId: category.categoryId,
      name: getCategoryById(category.categoryId)?.name ?? category.categoryId,
      score: category.score,
      weight: weightOf(category),
      lost: [...new Set(category.results.map((result) => result.ruleId))].reduce((sum, ruleId) => sum + (points.get(ruleId) ?? 0), 0),
      tone: category.failCount > 0 ? 'fail' : category.warnCount > 0 ? 'warn' : 'none',
      fails: category.failCount,
      warns: category.warnCount,
    }))
    .sort((a, b) => b.lost - a.lost || b.weight - a.weight);
}

export function renderPointsLost(categories: CategoryResult[], points: ReadonlyMap<string, number>): string {
  const losses = categoryLosses(categories, points);
  if (losses.length === 0) return '';
  const missing = losses.reduce((sum, { lost }) => sum + lost, 0);
  const costing = losses.filter(({ lost }) => lost > 0.0005);
  const most = losses[0]!.lost;
  const bars = costing
    .slice(0, FIRST)
    .map(
      ({ categoryId, name, lost, tone }) =>
        `<li><a class="points-row" href="#category-${categoryId}"><span class="points-name">${escapeHtml(name)}</span><span class="points-track" aria-hidden="true"><span class="points-bar ${tone}" style="width: ${((lost / most) * 100).toFixed(2)}%"></span></span><span class="points-lost">${lost >= 0.05 ? `−${lost.toFixed(1)}` : 'under 0.1'}</span></a></li>`
    )
    .join('');
  const rows = losses
    .map(
      ({ categoryId, name, weight, score, lost, fails, warns }) =>
        `<tr><td>${lost > 0.0005 ? `<a href="#category-${categoryId}">${escapeHtml(name)}</a>` : escapeHtml(name)}</td><td class="fb-num">${lost.toFixed(2)}</td><td class="fb-num">${weight}%</td><td class="fb-num">${score}</td><td class="fb-num">${fails}</td><td class="fb-num">${warns}</td></tr>`
    )
    .join('');
  const unscored = categories.filter((category) => !hasCategoryScore(category) && weightOf(category) > 0);
  const none = unscored
    .map((category) => `<tr><td>${escapeHtml(getCategoryById(category.categoryId)!.name)}</td><td>Not measured, so not in the score</td><td class="fb-num">${weightOf(category)}%</td><td colspan="3"></td></tr>`)
    .join('');
  const count = losses.length + unscored.length;
  return `
      <section class="block" id="points">
        <h2 class="block-title">Where the points went</h2>
        <p class="block-note">${costing.length > 0 ? `${missing.toFixed(1)} points lost` : 'No category lost a point.'}</p>
        ${costing.length > 0 ? `<ul class="points-list">${bars}</ul>` : ''}
        <details class="as-table">
          <summary>${count > Math.min(FIRST, costing.length) ? `Show all ${count} categories` : 'Show as a table'}</summary>
          <div class="scroll-box"><table class="issues-table"><thead><tr><th>Category</th><th class="fb-num">Points lost</th><th class="fb-num">Weight</th><th class="fb-num">Score</th><th class="fb-num">Failed</th><th class="fb-num">Warnings</th></tr></thead><tbody>${rows}${none}</tbody></table></div>
        </details>
      </section>`;
}
