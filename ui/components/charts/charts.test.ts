/**
 * Every chart part with what a crawl can hand it: nothing, one part, a part
 * too small to see, a number nobody has, and a name that is too long.
 */
import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import postcss, { type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';
import { Bars, ClosedRow, Columns, Distribution, Meter, NotMeasured, PAGES, Spark, StackedRows, TrendLine, TwoWay, partFills, shareText, type ChartPart } from './index.js';
import { linesOf, scaleOf } from './TrendLine.js';

const draw = (element: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, null, element));
/** What a screen reader has: without the drawing, and without what is hidden from it */
const said = (html: string) =>
  html
    .replace(/<(span|div|svg)[^>]*aria-hidden="true"[^>]*>(?:(?!<\1)[\s\S])*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&lt;', '<')
    .replace(/\s+/g, ' ')
    .trim();
const count = (html: string, mark: string) => html.split(mark).length - 1;

const LONG = 'Free delivery over 50 and free returns within 30 days of the day it arrives';
const part = (id: string, value: number | null, tone: ChartPart['tone'] = 'neutral', more: Partial<ChartPart> = {}): ChartPart => ({ id, label: id, value, tone, to: value ? `/list?of=${id}` : null, ...more });
const STATUS = [part('4xx', 23, 'fail', { change: { short: '▼9', words: '9 fewer than before', color: 'var(--color-pass)' } }), part('2xx', 1152), part('3xx', 71), part('5xx', 2, 'fail')];

const sheet = postcss.parse(readFileSync(new URL('./charts.css', import.meta.url), 'utf8'));
const styleOf = (selector: string) => {
  const style: Record<string, string> = {};
  sheet.walkRules((rule: Rule) => {
    if (rule.parent?.type === 'root' && rule.selectors.includes(selector)) rule.walkDecls(({ prop, value }) => void (style[prop] = value));
  });
  return style;
};

describe('columns', () => {
  it('keep the words for a screen reader inside their scroll box, or a phone scrolls sideways', () => {
    expect(styleOf('.chart-columns')).toMatchObject({ 'overflow-x': 'auto', position: 'relative' });
  });
});

describe('a distribution', () => {
  const drawn = (parts: ChartPart[], more = {}) => draw(createElement(Distribution, { label: 'Pages by status', unit: PAGES, parts, ...more }));

  it('has what is wrong at the right end, and every number in its key', () => {
    const html = drawn(STATUS);
    expect([...html.matchAll(/class="chart-part"[^>]*data-fill="([^"]+)"/g)].map(([, fill]) => fill)).toEqual(['neutral-0', 'neutral-1', 'fail-0', 'fail-1']);
    expect(said(html)).toContain('2xx 1,152 92% 3xx 71 6% Fails: 4xx 23 2% 9 fewer than before Fails: 5xx 2 <1%');
  });

  it('leads from every part to its list, once for the keyboard', () => {
    const html = drawn(STATUS);
    expect(count(html, 'href="/list?of=5xx"')).toBe(2);
    expect(count(html, 'tabindex="-1"')).toBe(4);
  });

  it('draws one part, says that none is none, and never writes 0 for a number nobody has', () => {
    expect(said(drawn([part('2xx', 7)]))).toBe('2xx 7 100%');
    expect(said(drawn([part('2xx', 0), part('4xx', 0, 'fail')]))).toBe('None in this audit.');
    expect(said(drawn([]))).toBe('None in this audit.');
    expect(said(drawn([part('2xx', null)]))).toBe('Not in this audit.');
    // Of a whole that is not known there are no shares
    expect(said(drawn([part('2xx', 5), part('4xx', null, 'fail')]))).toBe('2xx 5 Fails: 4xx not in this audit');
  });

  it('draws a part of 1 in 100,000 at 3px', () => {
    expect(drawn([part('2xx', 99_999), part('5xx', 1, 'fail')])).toContain('flex:1 1 0');
    expect(styleOf('.chart-part')['min-width']).toBe('3px');
  });

  it('without its key is one picture that says all of it', () => {
    const html = drawn(STATUS, { keyed: false });
    expect(html).toContain('role="img" aria-label="Pages by status: 2xx 1,152 pages, 3xx 71 pages, Fails: 4xx 23 pages, Fails: 5xx 2 pages"');
    expect(html).not.toContain('<a ');
  });
});

it('gives six parts six looks, by their place and not by their size', () => {
  const fills = partFills([part('a', 1), part('b', 900), part('c', 3), part('d', 4), part('e', 5, 'fail'), part('f', 6, 'warn')]);
  expect([...fills.values()]).toEqual(['neutral-0', 'neutral-1', 'neutral-2', 'neutral-3', 'fail-0', 'warn-0']);
  for (const fill of ['neutral-0', 'neutral-1', 'neutral-2', 'neutral-3']) expect(styleOf(`[data-fill='${fill}']`).background, fill).toBeTruthy();
});

it('says almost none and almost all', () => {
  expect([shareText(1, 1000), shareText(999, 1000), shareText(0, 10), shareText(10, 10), shareText(0, 0)]).toEqual(['<1%', '>99%', '0%', '100%', '0%']);
});

describe('bars', () => {
  const drawn = (parts: ChartPart[], kind: 'ranges' | 'ranking' | 'coverage', more = {}) => draw(createElement(Bars, { label: 'Words', kind, unit: PAGES, parts, ...more }));
  const widths = (html: string) => [...html.matchAll(/width:([\d.]+)%/g)].map(([, width]) => Number(width));

  it('of ranges and a ranking are as long as their share of the longest', () => {
    const parts = [part('Under 100', 50, 'warn'), part('More', 200)];
    expect(widths(drawn(parts, 'ranges'))).toEqual([25, 100]);
    expect(said(drawn(parts, 'ranges'))).toBe('Warning: Under 100 50 pages 20% More 200 pages 80%');
    expect(said(drawn(parts, 'ranking'))).toBe('Warning: Under 100 50 pages More 200 pages');
  });

  it('of a coverage are a share of their own whole, hatched where it is wrong to be without', () => {
    const html = drawn([part('og:title', 100), part('og:image', 73, 'warn'), part('all', 100, 'warn'), part('of 10', 5, 'neutral', { total: 10 })], 'coverage', { total: 100 });
    expect(widths(html)).toEqual([100, 73, 100, 50]);
    expect(count(html, 'data-fill="warn-1"')).toBe(1);
    // What all pages have is not marked as wrong
    expect(said(html)).toBe('og:title 100 pages 100% Warning: og:image 73 pages 73% all 100 pages 100% of 10 5 pages 50%');
  });

  it('writes a 0 as a 0 and a number nobody has as a dash', () => {
    const html = drawn([part('twitter:card', 0), part('Alt text', null)], 'coverage', { total: 1148 });
    expect(said(html)).toBe('twitter:card 0 pages 0% Alt text Not in this audit');
    expect(html).toContain('chart-track chart-unknown');
    expect(widths(html)).toEqual([]);
    expect(said(drawn([part('a', 0)], 'ranges'))).toBe('None in this audit.');
  });

  it('cuts a long name and has it whole in its tip, and does not link what has no list', () => {
    const html = drawn([part(LONG, 3), part('none', 0)], 'ranking', { nameWidth: 180 });
    expect(html).toContain(`data-tip="${LONG}\n3 pages"`);
    expect(styleOf('.chart-cut')).toMatchObject({ 'text-overflow': 'ellipsis', 'white-space': 'nowrap' });
    expect(count(html, '<a ')).toBe(1);
  });
});

describe('stacked rows', () => {
  const parts = [part('4xx', 3, 'fail'), part('2xx', 61)];
  const drawn = (rows: Parameters<typeof StackedRows>[0]['rows']) => draw(createElement(StackedRows, { label: 'Status by depth', unit: PAGES, parts, rows }));
  const row = (id: string, ok: number | null, bad: number | null) => ({ id, label: `Depth ${id}`, parts: [{ id: '4xx', value: bad, to: bad ? `/bad/${id}` : null }, { id: '2xx', value: ok, to: ok ? `/ok/${id}` : null }] });

  it('are on one scale, one Tab stop, and leave out what is 0', () => {
    const html = drawn([row('0', 1, 0), row('1', 60, 3)]);
    expect([...html.matchAll(/width:([\d.]+)%/g)].map(([, width]) => Math.round(Number(width)))).toEqual([2, 100]);
    expect([...html.matchAll(/aria-label="(Depth[^"]+)"/g)].map(([, label]) => label)).toEqual(['Depth 0, 2xx: 1 page', 'Depth 1, 2xx: 60 pages', 'Depth 1, Fails: 4xx: 3 pages']);
    expect([count(html, 'tabindex="0"'), count(html, 'tabindex="-1"')]).toEqual([1, 2]);
    expect(said(html)).toContain('2xx 61 Fails: 4xx 3');
  });

  it('say when a row or all of them have nothing, and give no total with a part missing', () => {
    expect(said(drawn([row('0', 0, 0)]))).toBe('None in this audit.');
    const html = drawn([row('0', 5, null)]);
    expect(html).toContain('chart-track chart-unknown');
    expect(said(html)).toContain('Depth 0 not known');
  });
});

describe('the line of the score', () => {
  const point = (id: string, value: number | null, apart?: string) => ({ id, label: id, value, to: `/audits/${id}`, ...(apart && { apart }) });
  const drawn = (points: ReturnType<typeof point>[]) => draw(createElement(TrendLine, { label: 'Score', points }));

  it('is left out with fewer than two scores', () => {
    for (const points of [[], [point('a', 80)], [point('a', 80), point('b', null)]]) expect(drawn(points)).toBe('');
  });

  it('breaks at a gap and at a new scoring model, and is one Tab stop', () => {
    const points = [point('a', 74), point('b', 76), point('c', null), point('d', 75), point('e', 82, 'scoring model 4 → 5'), point('f', 83)];
    expect(linesOf(points)).toEqual([[0, 1], [3], [4, 5]]);
    const html = drawn(points);
    expect([count(html, 'data-line'), count(html, 'data-apart')]).toEqual([3, 1]);
    expect(html).toContain('aria-label="e: 82 · scoring model 4 → 5"');
    expect([count(html, 'tabindex="0"'), count(html, 'tabindex="-1"')]).toEqual([1, 4]);
  });

  it('has a scale of tens that holds every score there can be', () => {
    expect(scaleOf([74, 82], 100)).toEqual({ low: 70, high: 90 });
    expect(scaleOf([100, 100], 100)).toEqual({ low: 90, high: 100 });
    expect(scaleOf([0, 0], 100)).toEqual({ low: 0, high: 10 });
  });
});

describe('columns', () => {
  const drawn = (values: Array<number | null>) => draw(createElement(Columns, { label: 'Pages with it', unit: PAGES, tone: 'fail', columns: values.map((value, i) => ({ id: `${i}`, label: `Dec ${i}`, value, to: `/audits/${i}` })) }));

  it('write every number; a crawl without one has a dashed box', () => {
    const html = drawn([301, null, 0, 214]);
    expect([...html.matchAll(/aria-label="(Dec[^"]+)"/g)].map(([, label]) => label)).toEqual(['Dec 0: 301 pages', 'Dec 1: not measured', 'Dec 2: 0 pages', 'Dec 3: 214 pages']);
    expect([count(html, 'chart-unknown'), count(html, 'chart-column-bar'), count(html, 'class="is-last"')]).toEqual([1, 2, 1]);
    expect(count(html, 'tabindex="0"')).toBe(1);
    expect(styleOf('.chart-column-bar')['min-height']).toBe('3px');
  });

  it('of nothing say so', () => expect(said(drawn([]))).toBe('None in this audit.'));
});

describe('two directions', () => {
  const drawn = (rows: Array<[string, number | null, number | null]>, more = {}) => draw(createElement(TwoWay, { label: 'Issues that moved', unit: PAGES, rows: rows.map(([label, left, right]) => ({ id: label, label, tone: 'fail' as const, left, right, to: `/issues/${left}` })), ...more }));
  const ways = (html: string) => [...html.matchAll(/data-way="(\w+)" style="--part:([\d.]+)"/g)].map(([, way, length]) => [way, Number(length)]);

  it('share one scale: resolved in green, new in red', () => {
    const html = drawn([['Broken links', 50, 25], [LONG, 0, 100]]);
    expect(ways(html)).toEqual([['better', 0.5], ['worse', 0.25], ['worse', 1]]);
    expect(said(html)).toContain('Fails: Broken links Resolved: 50 New: 25');
    expect(html).toContain(`data-tip="${LONG}`);
  });

  it('turn around for points, and have no verdict between audits that do not compare', () => {
    expect(ways(drawn([['Speed', 1, 2]], { better: 'right' }))).toEqual([['worse', 0.5], ['better', 1]]);
    expect(ways(drawn([['Speed', 1, 2]], { muted: true })).map(([way]) => way)).toEqual(['muted', 'muted']);
  });

  it('keep what is not known apart from 0', () => {
    const html = drawn([['Titles', null, 0]]);
    expect(ways(html)).toEqual([]);
    expect(said(html)).toContain('Resolved: not known New: 0');
    expect(said(drawn([]))).toBe('None in this audit.');
  });
});

it('a meter is a share of its whole, and dashed without a number', () => {
  const drawn = (value: number | null, total = 1148) => draw(createElement(Meter, { value, total, tone: 'warn' }));
  expect(drawn(574)).toContain('width:50%');
  expect(drawn(0)).not.toContain('chart-part');
  expect(drawn(5, 0)).not.toContain('chart-part');
  expect(drawn(null)).toContain('chart-unknown');
});

it('a small trend has a gap where there is no number, and a line over one value is its dot', () => {
  const drawn = (values: Array<number | null>, low = 0) => draw(createElement(Spark, { label: 'Score', values, low }));
  expect([count(drawn([22, 20, null, 20, 28]), '<polyline'), count(drawn([5]), '<polyline'), count(drawn([5]), '<circle')]).toEqual([2, 0, 1]);
  expect(drawn([null, null])).not.toMatch(/NaN|polyline|circle/);
});

it('a closed row has its answer, and its content only when it is opened', () => {
  const html = draw(createElement(ClosedRow, { id: 'gaps', title: 'Not measured', answer: '22 checks', small: STATUS, unit: PAGES, children: 'All of them' }));
  expect(html).toContain('<h3');
  expect(said(html)).toBe('Not measured 22 checks');
  expect(html).not.toContain('All of them');
});

it('what was not measured says what would measure it', () => {
  expect(said(draw(createElement(NotMeasured, null, 'Speed was not measured.')))).toBe('Speed was not measured.');
});
