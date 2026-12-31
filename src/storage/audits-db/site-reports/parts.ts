/** Parts that several sections draw: status classes, clicks from the start page, and ranges cut at the limits the checks hold a page to */
import { PAGE_LIMITS, isPastLimit } from '../../../pages/page-limits.js';
import type { ReportTone } from '../site-reports-model.js';
import type { BarDraft, ChartDraft, ReportSource } from './draft.js';

type PageBar = Extract<BarDraft, { filters: readonly string[] }>;

/** Pages that answered with a page of their own: no redirect, no error, no file */
export const HTML_PAGES = ['state=audited', 'redirects=0', 'status=2xx'] as const;
/** What a search engine may show, so what its title and description are for */
export const INDEXABLE = ['indexability=indexable'] as const;

/** Why a number is missing that audits have only since a later version */
export const notStored = (what: string): string => `${what} is not stored for this audit. An audit made now stores it.`;

/** The bars, among these pages only */
export const within = (base: readonly string[], bars: readonly PageBar[]): PageBar[] => bars.map((bar) => ({ ...bar, filters: [...base, ...bar.filters] }));

/** The first answer of a URL (`status`) or the one after its redirects (`final_status`) */
export const statusClasses = (field: 'status' | 'final_status'): PageBar[] => [
  { id: '2xx', label: '2xx', filters: [`${field}=2xx`] },
  { id: '3xx', label: '3xx', filters: [`${field}=3xx`] },
  { id: '4xx', label: '4xx', tone: 'fail', filters: [`${field}=4xx`] },
  { id: '5xx', label: '5xx', tone: 'fail', filters: [`${field}=5xx`] },
  { id: 'none', label: 'No answer', filters: [`${field}:empty`] },
  { id: 'other', label: 'Other', rare: true, filters: [`${field}!=2xx,3xx,4xx,5xx`] },
];

const DEEPEST = 10;
/** A row for each number of clicks from the start page, and one for URLs no followed link leads to */
export const DEPTHS: PageBar[] = [
  ...Array.from({ length: DEEPEST + 1 }, (_, clicks) => ({ id: String(clicks), label: clicks === 0 ? 'Start page' : `${clicks} ${clicks === 1 ? 'click' : 'clicks'}`, filters: [`depth=${clicks}`] })),
  { id: `${DEEPEST + 1}+`, label: `More than ${DEEPEST} clicks`, filters: [`depth>${DEEPEST}`] },
  { id: 'unknown', label: 'No path of links from the start page', filters: ['depth:empty'] },
];

/** Parts of some pages, again for each depth */
export const byDepth = (base: readonly string[], bars: readonly PageBar[]): Pick<ChartDraft, 'of' | 'bars' | 'rows'> => ({
  of: base,
  bars: within(base, bars),
  rows: DEPTHS.map(({ id, label, filters }) => ({ id, label, of: [...base, ...filters], bars: within([...base, ...filters], bars) })),
});

/** How a number is written on a range */
type Scale = 'count' | 'ms' | 'bytes' | 'px' | 'score';

const trimmed = (value: number) => String(Math.round(value * 100) / 100);
function written(value: number, scale: Scale): string {
  if (scale === 'ms') return value < 1000 ? `${value} ms` : `${trimmed(value / 1000)} s`;
  if (scale === 'bytes') return value < 1024 * 1024 ? `${trimmed(value / 1024)} KB` : `${trimmed(value / 1024 / 1024)} MB`;
  return scale === 'px' ? `${value} px` : value.toLocaleString('en-US');
}

/** "200 to 400 px", with the unit once where both have the same */
function between(low: string, high: string): string {
  const [number, unit] = low.split(' ');
  return `${unit !== undefined && high.endsWith(` ${unit}`) ? number : low} to ${high}`;
}

interface Cut {
  at: number;
  /** The number itself belongs to the range below it */
  below: boolean;
}

/**
 * The limits of a field's check as cuts between ranges, with neutral ones
 * beside them. A check passes at its limit, or only under it.
 */
function cutsOf(field: string, more: readonly number[], scale: Scale): Cut[] {
  const limit = PAGE_LIMITS[field];
  const cuts = new Map<number, Cut>(more.map((at) => [at, { at, below: scale !== 'count' || limit?.min === undefined }]));
  if (limit?.max !== undefined) cuts.set(limit.max, { at: limit.max, below: !limit.under });
  if (limit?.min !== undefined) cuts.set(limit.min, { at: limit.min, below: false });
  if (limit?.fail !== undefined) cuts.set(limit.fail, { at: limit.fail, below: limit.min === undefined });
  return [...cuts.values()].sort((a, b) => a.at - b.at);
}

function toneOf(field: string, from: number, to: number): ReportTone {
  const limit = PAGE_LIMITS[field];
  const inside = (from + to) / 2;
  if (!limit || !isPastLimit(inside, limit)) return 'neutral';
  if (limit.fail === undefined) return 'warn';
  return (limit.min === undefined ? inside > limit.fail : inside < limit.fail) ? 'fail' : 'warn';
}

/**
 * Ranges of a number, cut where the check on it changes its mind
 *
 * @param cuts - Round numbers to cut at besides
 */
export function ranges(field: string, cuts: readonly number[], scale: Scale): PageBar[] {
  const all = cutsOf(field, cuts, scale);
  return Array.from({ length: all.length + 1 }, (_, index): PageBar => {
    const low = all[index - 1];
    const high = all[index];
    const filters = [...(low ? [`${field}${low.below ? '>' : '>='}${low.at}`] : []), ...(high ? [`${field}${high.below ? '<=' : '<'}${high.at}`] : [])];
    const tone = toneOf(field, low?.at ?? 0, high?.at ?? low!.at * 2 + 2);
    if (scale === 'count') {
      const first = low ? (low.below ? low.at + 1 : low.at) : 0;
      const last = high && (high.below ? high.at : high.at - 1);
      const id = last === undefined ? `${first}+` : first === last ? String(first) : `${first}-${last}`;
      return { id, label: last === undefined ? `${written(first, scale)} or more` : first === last ? written(first, scale) : `${written(first, scale)}–${written(last, scale)}`, tone, filters };
    }
    const id = high ? `${low?.at ?? 0}-${high.at}` : `${low!.at}+`;
    const label = !low ? `${high!.below ? 'Up to' : 'Under'} ${written(high!.at, scale)}` : !high ? `${low.below ? 'Over' : 'From'} ${written(low.at, scale)}` : between(written(low.at, scale), written(high.at, scale));
    return { id, label, tone, filters };
  });
}

/** A chart of the ranges of a number over some pages; null when the audit has the number for no page */
export function rangeChart(
  source: ReportSource,
  chart: Pick<ChartDraft, 'id' | 'title' | 'hint'> & { field: string; of: readonly string[]; cuts: readonly number[]; scale: Scale }
): ChartDraft | null {
  const { field, of, cuts, scale, ...words } = chart;
  if (!source.has(field)) return null;
  return { ...words, kind: 'buckets', of, bars: within(of, [...ranges(field, cuts, scale), { id: 'unknown', label: 'Not measured', rare: true, filters: [`${field}:empty`] }]) };
}

/** A bar for each value a text field has on these pages: `name` says what a value is called */
export function valueBars(field: string, base: readonly string[], values: ReadonlyArray<{ value: string | number; count: number }>, name: (value: string) => string = (value) => value): BarDraft[] {
  return values.map(({ value, count }): BarDraft => {
    const text = String(value);
    const bar = { id: text, label: name(text) };
    // A filter is read without the spaces around it, so it cannot name a value that has some
    return text === text.trim() ? { ...bar, filters: [...base, `${field}=${text}`] } : { ...bar, value: count };
  });
}
