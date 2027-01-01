/** The points list: the costliest category first, bars in the ratio of the points, and every number one click away */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { PointsLost } from './PointsLost.js';
import type { Fix } from '../lib/fixes.js';
import type { CategoryResult } from '../../src/types.js';

const weights: Record<string, number> = { core: 20, perf: 20, links: 15, images: 15, security: 10, a11y: 10, schema: 5, geo: 5 };
const categories = Object.keys(weights).map((categoryId) => ({ categoryId, score: 80, passCount: 8, warnCount: 0, failCount: 2 }) as CategoryResult);
const fix = (categoryId: string, points: number, status: 'fail' | 'warn' = 'fail') => ({ ruleId: `${categoryId}-${points}`, categoryId, points, status }) as Fix;
const draw = (fixes: Fix[] = [], active: string | null = null, shown = categories) => renderToStaticMarkup(createElement(PointsLost, { categories: shown, weights, fixes, active, onPick: () => {} }));

const names = (html: string) => [...html.matchAll(/chart-cut">([^<]+)</g)].map((m) => m[1]);
const widths = (html: string) => [...html.matchAll(/data-fill="(\w+)-0" style="width:([\d.]+)%/g)].map((m) => [m[1], Math.round(Number(m[2]))]);

describe('the points list', () => {
  it('has the category that lost most first, with bars in the ratio of the points', () => {
    const html = draw([fix('geo', 0.6), fix('perf', 1), fix('perf', 0.5, 'warn'), fix('core', 3), fix('links', 0.75, 'warn')]);
    expect(names(html)).toEqual(['Core', 'Performance', 'Links', 'AI/GEO Readiness']);
    expect(widths(html)).toEqual([['fail', 100], ['fail', 50], ['warn', 25], ['fail', 20]]);
    expect(html).toMatch(/5\.[89]<\/span> points lost/);
    expect(html).toContain('−1.5');
  });

  it('names six, leaves out what lost nothing, and leads to every category', () => {
    const html = draw(Object.keys(weights).map((id, i) => fix(id, 8 - i)));
    expect(names(html)).toHaveLength(6);
    expect(html).toContain('Show all 8 categories');
    expect(names(draw([fix('core', 1)]))).toHaveLength(1);
  });

  it('is one Tab stop, and says which category is picked', () => {
    const buttons = draw([fix('core', 2), fix('geo', 1)], 'geo').match(/<button[^>]*data-rove[^>]*>/g)!;
    expect(buttons.map((b) => [b.includes('tabindex="0"'), b.includes('aria-pressed="true"')])).toEqual([[true, false], [false, true]]);
  });

  it('does not write a small loss as none, and says when nothing was lost', () => {
    expect(draw([fix('core', 0.02)])).toContain('under 0.1');
    expect(draw()).toContain('No category lost a point.');
  });

  it('is left out when nothing was scored', () => {
    expect(draw([], null, categories.map((c) => ({ ...c, score: 0, passCount: 0, failCount: 0, notMeasuredCount: 9 })))).toBe('');
  });

  it('gives a name in its table 24px', () => {
    const css = readFileSync(new URL('./report.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.points-pick \{[^}]*min-width: 24px; min-height: 24px/);
  });
});
