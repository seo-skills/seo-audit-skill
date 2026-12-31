/** The bar over the page list: every page of the audit by what it answered, by whether a search can show it, and by its depth */

import type { ReportBar, ReportChart, SiteReports } from '../../src/storage/audits-db/site-reports-model.js';
import type { ChartPart, ChartTone } from '../components/charts/index.js';
import { withoutPanel } from './panel-address.js';
import { changeOf, comparedOf, type Compared } from './site-reports.js';

export const PAGE_BARS = { status: 'Status', search: 'Search results', depth: 'Depth' } as const;
export type PageBar = keyof typeof PAGE_BARS;

export const pageBarOf = (params: URLSearchParams): PageBar => {
  const asked = params.get('bar');
  return asked === 'search' || asked === 'depth' ? asked : 'status';
};

/** The list with these filters alone: a view or a search kept beside them would make it shorter than the number pressed. How the list is drawn stays. */
export function filteredBy(params: URLSearchParams, filters: readonly string[]): string {
  const next = withoutPanel(params);
  for (const key of ['view', 'q', 'f', 'from']) next.delete(key);
  for (const filter of filters) next.append('f', filter);
  return `?${next}`;
}

type Href = (filters: readonly string[]) => string;

const partOf = ({ id, label, value, previous, tone, target }: ReportBar, compared: Compared, href: Href): ChartPart => ({
  id,
  label,
  value,
  tone,
  to: value > 0 && target?.view === 'pages' ? href(target.filters) : null,
  ...(compared && { change: changeOf(value, previous, tone, 'pages', compared) }),
});

/** What is empty now and was before says nothing: a bar of what there is */
const there = ({ value, previous }: ReportBar): boolean => value > 0 || (previous ?? 0) > 0;

/** Depths in as many parts as can be told apart */
const DEPTHS: ReadonlyArray<{ id: string; label: string; filters: string[]; has: (row: string) => boolean }> = [
  { id: '0-1', label: 'Up to 1 click', filters: ['depth<=1'], has: (row) => row === '0' || row === '1' },
  { id: '2', label: '2 clicks', filters: ['depth=2'], has: (row) => row === '2' },
  { id: '3', label: '3 clicks', filters: ['depth=3'], has: (row) => row === '3' },
  { id: '4+', label: '4 clicks or more', filters: ['depth>=4'], has: (row) => /^\d+\+?$/.test(row) && Number.parseInt(row, 10) >= 4 },
  { id: 'unknown', label: 'No path from the start page', filters: ['depth:empty'], has: (row) => row === 'unknown' },
];

/** Undefined when the audit does not hold it */
export function pageBarParts(reports: Pick<SiteReports, 'sections' | 'previous'> & { coverageDiffers?: boolean | null }, bar: PageBar, href: Href): ChartPart[] | undefined {
  const charts = new Map<string, ReportChart>(reports.sections.flatMap(({ charts: all }) => all.map((chart) => [chart.id, chart])));
  const compared = comparedOf(reports);
  if (bar === 'status') return charts.get('status-by-depth')?.bars.filter(there).map((one) => partOf(one, compared, href));
  if (bar === 'depth') {
    const rows = charts.get('status-by-depth')?.rows;
    return (
      rows &&
      DEPTHS.map(({ id, label, filters, has }) => {
        const value = rows.reduce((sum, row) => sum + (has(row.id) ? row.total : 0), 0);
        return { id, label, value, tone: 'neutral' as ChartTone, to: value > 0 ? href(filters) : null };
      }).filter(({ value }) => value > 0)
    );
  }
  const indexable = reports.sections.flatMap(({ figures }) => figures).find(({ id }) => id === 'indexable');
  if (!indexable || indexable.value === null) return undefined;
  const unknown = charts.get('by-depth')?.bars.filter(({ id }) => id === 'unknown') ?? [];
  return [{ ...indexable, value: indexable.value }, ...(charts.get('reasons')?.bars ?? []), ...unknown]
    .filter(there)
    // "Not a page: a file, a redirect loop or another site" is too long for a key
    .map((one) => partOf({ ...one, label: one.label.split(': ')[0]! }, compared, href));
}
