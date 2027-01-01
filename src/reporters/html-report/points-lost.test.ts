/** The points list of the HTML report: bars in the ratio of the points lost, and every number in its table */
import { describe, expect, it } from 'vitest';
import '../../rules/loader.js';
import { getCategoryById } from '../../categories/index.js';
import { buildCategoryResult } from '../../scoring/scoring.js';
import type { CategoryResult, RuleResult } from '../../types.js';
import { categoryLosses, renderPointsLost } from './points-lost.js';

const rule = (ruleId: string, status: RuleResult['status'], weight = 1): RuleResult => ({ ruleId, status, score: { pass: 100, warn: 50, fail: 0, 'not-measured': 0 }[status], weight, message: ruleId });
/** A category of ten checks, some of which failed */
const category = (id: string, failed: number): CategoryResult => buildCategoryResult(id, Array.from({ length: 10 }, (_, i) => rule(`${id}-${i}`, i < failed ? 'fail' : 'pass')));
const unmeasured = () => buildCategoryResult('mobile', [rule('mobile-one', 'not-measured', 0)]);
/** Each failed check costs one point */
const list = (...categories: CategoryResult[]) => {
  const points = new Map(categories.flatMap(({ results }) => results.filter((one) => one.status === 'fail').map((one) => [one.ruleId, 1] as const)));
  return { losses: categoryLosses(categories, points), html: renderPointsLost(categories, points) };
};
const bars = (html: string) => [...html.matchAll(/points-bar \w+" style="width: ([\d.]+)%/g)].map((match) => Number(match[1]));

describe('the points list of the HTML report', () => {
  it('has the costliest category first, with bars in the ratio of the points', () => {
    const { losses, html } = list(category('core', 1), category('perf', 4), category('links', 0));
    expect(losses.map(({ categoryId, lost }) => [categoryId, lost])).toEqual([['perf', 4], ['core', 1], ['links', 0]]);
    expect(bars(html)).toEqual([100, 25]);
    expect(html).toContain('5.0 points lost');
    expect(html).toContain('<a class="points-row" href="#category-perf">');
  });

  it('draws six, and has every number in its table', () => {
    const { losses, html } = list(...['core', 'perf', 'links', 'images', 'security', 'a11y', 'schema'].map((id, i) => category(id, i + 1)), unmeasured());
    expect(bars(html)).toHaveLength(6);
    expect(html).toContain('Show all 8 categories');
    for (const { categoryId, lost } of losses) {
      expect(html).toContain(`<td><a href="#category-${categoryId}">${getCategoryById(categoryId)!.name.replace('&', '&amp;')}</a></td><td class="fb-num">${lost.toFixed(2)}</td>`);
    }
    expect(html).toContain('Not measured, so not in the score');
  });

  it('says when nothing was lost, and is left out when nothing was scored', () => {
    expect(list(category('core', 0)).html).toContain('No category lost a point.');
    expect(list(unmeasured()).html).toBe('');
  });
});
