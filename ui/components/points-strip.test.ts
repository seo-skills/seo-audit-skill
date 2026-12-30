/** Every category can be picked from a target of 24px (WCAG 2.5.8), however narrow its column. */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { PointsStrip } from './PointsStrip.js';
import type { CategoryResult } from '../../src/types.js';

const weights: Record<string, number> = { core: 60, perf: 38.5, geo: 1.5 };
const categories = Object.keys(weights).map((categoryId) => ({ categoryId, score: 80, passCount: 8, warnCount: 0, failCount: 2 }) as CategoryResult);
const draw = (active: string | null = null, shown = categories) =>
  renderToStaticMarkup(createElement(PointsStrip, { categories: shown, weights, fixes: [], active, onPick: () => {} }));

describe('the points strip', () => {
  it('is one button per category, a named one where the column is too narrow', () => {
    // 1152px across until it is measured: 1.5% is 17px
    const html = draw('geo');
    const buttons = html.match(/<button[^>]*>/g)!;
    expect(buttons).toHaveLength(3);
    expect(buttons.filter((b) => b.includes('points-col'))).toHaveLength(2);
    const geo = buttons.find((b) => b.includes('points-pick'))!;
    expect(geo).toContain('aria-pressed="true"');
    expect(geo).toMatch(/aria-label="[^"]*score 80, weight 1.5%, 0.00 points missing"/);
  });

  it('keeps every column, as wide as its weight', () => {
    const widths = [...draw().matchAll(/points-col"[^>]*flex-basis:([\d.]+)%/g)].map((m) => Number(m[1]));
    expect(widths).toEqual([60, 38.5, 1.5]);
  });

  it('has no column for a category in which nothing could be measured, and says so in the table', () => {
    const html = draw(null, categories.map((c) => (c.categoryId === 'perf' ? { ...c, score: 0, passCount: 0, failCount: 0, notMeasuredCount: 9 } : c)));
    const widths = [...html.matchAll(/points-col"[^>]*flex-basis:([\d.]+)%/g)].map((m) => Math.round(Number(m[1])));
    expect(widths).toEqual([98, 2]);
    expect(html).toContain('38.5%</td><td colSpan="4"');
    expect(html).toContain('Not measured, so not in the score');
  });

  it('gives the names under the strip 24px', () => {
    const css = readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.points-pick \{[^}]*min-width: 24px; min-height: 24px/);
  });
});
