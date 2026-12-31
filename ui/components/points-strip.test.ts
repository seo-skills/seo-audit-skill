/**
 * The strip of the points: a column's empty area is what its category lost,
 * what is cut from it is said, and every category can be picked from a target
 * of 24px (WCAG 2.5.8), however narrow its column.
 */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { PointsStrip, cutOf } from './PointsStrip.js';
import type { Fix } from '../lib/fixes.js';
import type { CategoryResult } from '../../src/types.js';

const weights: Record<string, number> = { core: 60, perf: 38.5, geo: 1.5 };
const categories = Object.keys(weights).map((categoryId) => ({ categoryId, score: 80, passCount: 8, warnCount: 0, failCount: 2 }) as CategoryResult);
const fix = (categoryId: string, points: number, status: 'fail' | 'warn' = 'fail') => ({ ruleId: `${categoryId}-${points}`, categoryId, points, status }) as Fix;
const draw = (active: string | null = null, shown = categories, fixes: Fix[] = []) =>
  renderToStaticMarkup(createElement(PointsStrip, { categories: shown, weights, fixes, active, onPick: () => {} }));

/** Width and height of the empty part of each column, in percent */
const holes = (html: string) => {
  const widths = [...html.matchAll(/strip-col"[^>]*flex-basis:([\d.]+)%/g)].map((m) => Number(m[1]));
  const heights = [...html.matchAll(/strip-hole[^>]*height:([\d.e-]+)%/g)].map((m) => Number(m[1]));
  return widths.map((width, i) => ({ width, height: heights[i]! }));
};

describe('the points strip', () => {
  it('is one button per category, a named one where the column is too narrow, and one Tab stop in all', () => {
    // 1152px across until it is measured: 1.5% is 17px
    const html = draw('geo');
    const buttons = html.match(/<button[^>]*data-rove[^>]*>/g)!;
    expect(buttons).toHaveLength(3);
    expect(buttons.filter((b) => b.includes('strip-col'))).toHaveLength(2);
    expect(buttons.filter((b) => b.includes('tabindex="0"'))).toHaveLength(1);
    const geo = buttons.find((b) => b.includes('strip-pick'))!;
    expect(geo).toContain('aria-pressed="true"');
    expect(geo).toMatch(/aria-label="[^"]*score 80, weight 1.5%, 0.00 points missing"/);
  });

  it('keeps every column, as wide as its weight', () => {
    expect(holes(draw()).map(({ width }) => width)).toEqual([60, 38.5, 1.5]);
  });

  it('has empty areas in the ratio of the points lost, with and without a cut', () => {
    for (const [core, perf, geo] of [[12, 3.85, 0.3], [1, 0.5, 1.5]] as const) {
      const [a, b, c] = holes(draw(null, categories, [fix('core', core / 2), fix('core', core / 2, 'warn'), fix('perf', perf), fix('geo', geo)])).map(({ width, height }) => width * height);
      expect(a! / b!).toBeCloseTo(core / perf, 5);
      expect(a! / c!).toBeCloseTo(core / geo, 5);
    }
  });

  it('leaves out what every category kept, and says how much', () => {
    // Core lost a fifth, the largest share: 80% was kept by all
    const html = draw(null, categories, [fix('core', 12), fix('perf', 3.85)]);
    expect(html).toContain('The lower 80%, which every category kept, is not drawn.');
    expect(holes(html)[0]!.height).toBeCloseTo(100, 5);
    expect(html).toContain('15.8</span> points lost');
  });

  it('cuts nothing when a category kept nothing, or when none lost a point', () => {
    const html = draw(null, categories, [fix('geo', 1.5), fix('core', 6)]);
    expect(html).not.toContain('is not drawn');
    expect(holes(html).map(({ height }) => height)).toEqual([10, 0, 100]);
    expect(draw()).not.toContain('is not drawn');
    expect([cutOf([]), cutOf([0, 0]), cutOf([97]), cutOf([34.9]), cutOf([35.1]), cutOf([100, 1])]).toEqual([0, 0, 0, 65, 60, 0]);
  });

  it('has no column for a category in which nothing could be measured', () => {
    const html = draw(null, categories.map((c) => (c.categoryId === 'perf' ? { ...c, score: 0, passCount: 0, failCount: 0, notMeasuredCount: 9 } : c)));
    expect(holes(html).map(({ width }) => Math.round(width))).toEqual([98, 2]);
  });

  it('is one column for an audit of one category', () => {
    expect(holes(draw(null, categories.slice(0, 1), [fix('core', 25)]))).toEqual([{ width: 100, height: 100 }]);
  });

  it('gives the names under the strip 24px', () => {
    const css = readFileSync(new URL('./report.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.strip-pick \{[^}]*min-width: 24px; min-height: 24px/);
  });
});
