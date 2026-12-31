/** The strip's empty areas are the lost points, whatever is cut off below them */
import { describe, expect, it } from 'vitest';
import '../../rules/loader.js';
import { getCategoryById } from '../../categories/index.js';
import { hasCategoryScore } from '../../scoring/category-score.js';
import { buildCategoryResult } from '../../scoring/scoring.js';
import type { CategoryResult, RuleResult } from '../../types.js';
import { cutOf, renderPointsStrip, stripColumns } from './points-strip.js';

const rule = (ruleId: string, status: RuleResult['status'], weight = 1): RuleResult => ({ ruleId, status, score: { pass: 100, warn: 50, fail: 0, 'not-measured': 0 }[status], weight, message: ruleId });
/** A category of ten checks, some of which failed */
const category = (id: string, failed: number): CategoryResult => buildCategoryResult(id, Array.from({ length: 10 }, (_, i) => rule(`${id}-${i}`, i < failed ? 'fail' : 'pass')));
const strip = (...categories: CategoryResult[]) => {
  // Ten checks of one weight: each that fails costs a tenth of the category
  const weight = (id: string) => getCategoryById(id)!.weight;
  const total = categories.filter(hasCategoryScore).reduce((sum, { categoryId }) => sum + weight(categoryId), 0);
  const points = new Map(categories.flatMap(({ categoryId, results }) => results.filter((one) => one.status === 'fail').map((one) => [one.ruleId, (weight(categoryId) / total) * 10] as const)));
  return { columns: stripColumns(categories, points), html: renderPointsStrip(categories, points) };
};
const heights = (html: string) => [...html.matchAll(/strip-hole \w+" style="height: ([\d.]+)%/g)].map((match) => Number(match[1]));
const widths = (html: string) => [...html.matchAll(/flex-grow: (\d+)/g)].map((match) => Number(match[1]));

describe('the points strip of the HTML report', () => {
  it('draws areas in the ratio of the points lost, above what every category kept', () => {
    const { columns, html } = strip(category('core', 1), category('perf', 3), category('links', 0));
    expect(cutOf(columns)).toBe(70);
    expect(html).toContain('The lower 70%, which every category kept, is not drawn.');
    const [core, perf, links] = heights(html).map((height, i) => height * widths(html)[i]!) as [number, number, number];
    expect(perf / core).toBeCloseTo(columns[1]!.lost / columns[0]!.lost, 2);
    expect(links).toBe(0);
    expect(Math.max(...heights(html))).toBeLessThanOrEqual(100);
  });

  it('cuts nothing when a category kept nothing', () => {
    const { columns, html } = strip(category('core', 10), category('perf', 1));
    expect(cutOf(columns)).toBe(0);
    expect(html).not.toContain('is not drawn');
    expect(heights(html)[0]).toBe(100);
  });

  it('has every number in its table, and says which category is not in the score', () => {
    const unmeasured = buildCategoryResult('mobile', [rule('mobile-one', 'not-measured', 0)]);
    const { columns, html } = strip(category('core', 1), category('perf', 3), unmeasured);
    expect(columns.map(({ categoryId }) => categoryId)).toEqual(['core', 'perf']);
    for (const { name } of columns) expect(html).toContain(`<tr><td>${name}</td>`);
    for (const { lost } of columns) expect(html).toContain(`>${lost.toFixed(2)}</td>`);
    expect(html).toContain('Not measured, so not in the score');
  });

  it('is left out when nothing was scored', () => {
    expect(strip(buildCategoryResult('mobile', [rule('mobile-one', 'not-measured', 0)])).html).toBe('');
  });
});
