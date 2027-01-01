/**
 * What every chart is drawn from. The charts know nothing of the reports: a
 * screen turns its numbers into parts, and one part is the same thing in a bar,
 * a row and a key.
 *
 *   const parts: ChartPart[] = [
 *     { id: '2xx', label: '2xx', value: 1152, tone: 'neutral', to: pagesHref(id, 'status=2xx'), change: changeOf(1152, 1121, 'neutral') },
 *     { id: '4xx', label: '4xx', value: 23, tone: 'fail', to: pagesHref(id, 'status=4xx'), change: null },
 *   ];
 *   <Distribution label="Pages by status" unit={PAGES} parts={parts} />
 *   <Bars label="Words" kind="ranges" unit={PAGES} parts={parts} />
 */

import type { StatusKind } from '../Status.js';

/** `neutral` is a count; `warn` and `fail` are what a check calls wrong */
export type ChartTone = 'neutral' | 'warn' | 'fail';

/** How a number moved. `changeOf` in `ui/lib/site-reports.ts` makes one; the colour is its to choose. */
export interface ChartChange {
  /** "▲12" */
  short: string;
  /** "12 more than before" */
  words: string;
  color: string;
}

export interface ChartPart {
  id: string;
  label: string;
  /** Null is not known, which is never drawn as 0 */
  value: number | null;
  tone: ChartTone;
  /** The list the number was counted from; null when there is none */
  to: string | null;
  /** Null: not known before, a dash. Left out: this chart has no changes. */
  change?: ChartChange | null;
  /** What this part is a share of, where it is not the whole of the chart */
  total?: number;
}

/** One and many: `['page', 'pages']` */
export type ChartUnit = readonly [one: string, many: string];
export const PAGES: ChartUnit = ['page', 'pages'];

export const number = (value: number): string => value.toLocaleString('en-US');
export const amount = (value: number, unit: ChartUnit): string => `${number(value)} ${unit[value === 1 ? 0 : 1]}`;

/** "<1%" and ">99%" for what rounding would call nothing or everything */
export function shareText(value: number, whole: number): string {
  if (whole <= 0) return '0%';
  const share = (value / whole) * 100;
  return share > 0 && share < 1 ? '<1%' : share > 99 && share < 100 ? '>99%' : `${Math.round(share)}%`;
}

export const isWrong = (tone: ChartTone): tone is 'warn' | 'fail' => tone !== 'neutral';
export const statusOf = (tone: 'warn' | 'fail'): StatusKind => tone;
export const toneWord = (tone: ChartTone): string => (tone === 'fail' ? 'Fails: ' : tone === 'warn' ? 'Warning: ' : '');

const FILLS: Record<ChartTone, number> = { neutral: 5, warn: 3, fail: 3 };

/**
 * How each part of a whole is filled, by its place among those of its tone:
 * three greys, then patterns. It does not follow the size, so a part keeps its
 * look from audit to audit. The names are in charts.css.
 */
export function partFills(parts: ReadonlyArray<Pick<ChartPart, 'id' | 'tone'>>): Map<string, string> {
  const used: Record<ChartTone, number> = { neutral: 0, warn: 0, fail: 0 };
  return new Map(parts.map(({ id, tone }) => [id, `${tone}-${used[tone]++ % FILLS[tone]}`]));
}

/** What is wrong stands at the right end; within each half the order given stays */
export const wrongLast = <T extends Pick<ChartPart, 'tone'>>(parts: readonly T[]): T[] => [...parts.filter(({ tone }) => !isWrong(tone)), ...parts.filter(({ tone }) => isWrong(tone))];

/** The text of a mark's tip: its name, and what it says on a second line */
export const tip = (name: string, says: string): { 'data-tip': string } => ({ 'data-tip': `${name}\n${says}` });
