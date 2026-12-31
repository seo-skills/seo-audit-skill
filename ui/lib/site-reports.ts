/**
 * An audit's reports as the Overview screen draws them: what the address asks
 * for, where a number leads, how a change is said, and how charts share a row.
 */

import { bytesText } from '../../src/shared/bytes.js';
import type { SiteReportsDto } from '../../electron/shared/ipc-types.js';
import { REPORT_SECTIONS, type ReportBar, type ReportChart, type ReportSectionId, type ReportTarget, type ReportTone, type ReportUnit, type SiteReportQuery } from '../../src/storage/audits-db/site-reports-model.js';
import { count } from '../components/compare/words.js';
import { pagesHref } from './page-links.js';
import { COVERAGE_DIFFERS } from './score-change.js';

export const SECTION_IDS = Object.keys(REPORT_SECTIONS) as ReportSectionId[];

/** What the Overview opens on: a row for every section */
export const GLANCE = 'glance';
export type OverviewPart = ReportSectionId | typeof GLANCE;

/** The parts of the Overview in the order of the audit's menu, which draws them under it; `id` is what the address calls `section` */
export const OVERVIEW_PARTS: ReadonlyArray<{ id: OverviewPart; label: string }> = [{ id: GLANCE, label: 'At a glance' }, ...SECTION_IDS.map((id) => ({ id, label: REPORT_SECTIONS[id] }))];

/** The sections about every URL the crawl asked for, files among them */
const OF_URLS: ReadonlySet<ReportSectionId> = new Set(['pages', 'indexability']);

/**
 * The answer with its charts counted in what they count. The engine calls all
 * of it `pages`; in an audit with files a chart of 169 beside a heading of 76
 * pages is one of URLs.
 */
export function countedInUrls<T extends Pick<SiteReportsDto, 'sections'> & Partial<Pick<SiteReportsDto, 'urls'>>>(reports: T): T {
  const { urls } = reports;
  if (!urls || urls.files === 0) return reports;
  const sections = reports.sections.map((section) => ({
    ...section,
    charts: section.charts.map((chart) => (chart.unit === 'pages' && (OF_URLS.has(section.id) || chart.total > urls.total - urls.files) ? { ...chart, unit: 'urls' as const } : chart)),
  }));
  return { ...reports, sections };
}

/** Rows of a ranking after "Show more"; the first answer has the engine's default */
export const LONG_RANKING = 50;

const isSection = (text: string | null): text is ReportSectionId => text !== null && Object.hasOwn(REPORT_SECTIONS, text);

/** What the address asks for: `section` (without one, all at a glance), `against` (an audit, or `none`) and `top`, the rows of a ranking */
export function overviewAddress(params: URLSearchParams): { section: OverviewPart; against: string | null; long: boolean; query: SiteReportQuery } {
  const asked = params.get('section');
  const section = isSection(asked) ? asked : GLANCE;
  const against = params.get('against');
  const top = Number.parseInt(params.get('top') ?? '', 10);
  const rows = top > 0 ? Math.min(top, LONG_RANKING) : null;
  return {
    section,
    against,
    long: rows === LONG_RANKING,
    query: { ...(section !== GLANCE && { sections: [section] }), ...(against && { against: against === 'none' ? null : against }), ...(rows && { top: rows }) },
  };
}

/** The list a number was counted from */
export function targetHref(auditId: string, target: ReportTarget): string {
  if (target.view === 'pages') return pagesHref(auditId, ...target.filters);
  const query = new URLSearchParams(target.query).toString();
  return `/audits/${auditId}/${target.view}${query ? `?${query}` : ''}`;
}

/** Null for a number that opens nothing: it has no list, or the list would be empty */
export const linkOf = (auditId: string, { value, target }: { value: number | null; target: ReportTarget | null }): string | null => (value && target ? targetHref(auditId, target) : null);

export const UNITS: Record<ReportUnit, [one: string, many: string]> = {
  pages: ['page', 'pages'],
  urls: ['URL', 'URLs'],
  links: ['link', 'links'],
  files: ['file', 'files'],
  groups: ['group', 'groups'],
  crawlers: ['crawler', 'crawlers'],
  codes: ['code', 'codes'],
  bytes: ['byte', 'bytes'],
};

/** A number as it is written in a cell: "1,204", and a size as "2.4 MB" */
export const amount = (value: number, unit: ReportUnit): string => (unit === 'bytes' ? bytesText(value) : count(value));

/** "1,204 pages" */
export const counted = (value: number, unit: ReportUnit): string => `${count(value)} ${UNITS[unit][value === 1 ? 0 : 1]}`;

/** Whether there is an audit before to differ from; `unlike` when one of the two read far less, so no change is better or worse */
export type Compared = boolean | 'unlike';

export const comparedOf = ({ previous, coverageDiffers }: Pick<SiteReportsDto, 'previous'> & Partial<Pick<SiteReportsDto, 'coverageDiffers'>>): Compared => previous !== null && (coverageDiffers ? 'unlike' : true);

/** Why a change has no colour, as a hint */
export const unlikeHint = (compared: Compared): string | undefined => (compared === 'unlike' ? `No change is green or red: ${COVERAGE_DIFFERS}` : undefined);

export interface Change {
  /** "▲12", "▼3", and nothing for no change: a 0 after a number and its share reads as a third number */
  short: string;
  /** For a screen reader */
  words: string;
  color: string;
  /** Why it has no colour, when it would have had one */
  why?: string;
}

/** A change from the audit before; null when either number is not known. Only what a check calls wrong can get better or worse. */
export function changeOf(value: number | null, previous: number | null, tone: ReportTone, unit: ReportUnit = 'pages', compared: Compared = true): Change | null {
  if (value === null || previous === null) return null;
  const by = value - previous;
  if (by === 0) return { short: '', words: 'no change', color: 'var(--color-text-muted)' };
  const [short, words] = [`${by > 0 ? '▲' : '▼'}${amount(Math.abs(by), unit)}`, `${amount(Math.abs(by), unit)} ${by > 0 ? 'more' : 'fewer'} than before`];
  if (compared === 'unlike' && tone !== 'neutral') return { short, words: `${words}, but ${COVERAGE_DIFFERS}`, color: 'var(--color-text-muted)', why: unlikeHint(compared) };
  return {
    short,
    words,
    color: tone === 'neutral' ? 'var(--color-text-secondary)' : by > 0 ? 'var(--color-fail)' : 'var(--color-pass)',
  };
}

/** How long a bar is, 0 to 1: its share of the whole, or of the longest where the bars are no parts of one */
export function lengthOf(chart: Pick<ReportChart, 'kind' | 'total' | 'bars'>, bar: ReportBar): number {
  const whole = isShare(chart) ? wholeOf(chart, bar) : Math.max(...chart.bars.map(({ value }) => value));
  return whole > 0 ? Math.min(1, bar.value / whole) : 0;
}

/** What a bar is a share of: a coverage bar may count its own pages */
const wholeOf = (chart: Pick<ReportChart, 'total'>, bar: ReportBar): number => bar.total ?? chart.total;

export const shareOf = (chart: Pick<ReportChart, 'total'>, bar: ReportBar): number => {
  const whole = wholeOf(chart, bar);
  return whole > 0 ? bar.value / whole : 0;
};

/** Whether the length of a bar is its share, so the empty rest of its track means something */
export const isShare = ({ kind }: Pick<ReportChart, 'kind'>): boolean => kind === 'parts' || kind === 'coverage';

/**
 * How each part of a stack is filled, by its place: parts of one tone share a
 * colour, so the second, third and fourth of them get a pattern.
 */
export function fillsOf(bars: readonly ReportBar[]): Map<string, { tone: ReportTone; pattern: number }> {
  const used: Record<ReportTone, number> = { neutral: 0, warn: 0, fail: 0 };
  return new Map(bars.map(({ id, tone }) => [id, { tone, pattern: used[tone]++ % 4 }]));
}

export const isAddress = (label: string): boolean => /^https?:\/\//i.test(label) && URL.canParse(label);

/** Letters a name can have before its chart needs the whole width */
const LONG_NAME = 26;

/** Which charts take the whole width: one with rows, one with long names, one that `asked` for it, and one that would stand alone in its row */
export function wideCharts(charts: readonly ReportChart[], asked: (index: number) => boolean = () => false): boolean[] {
  const needs = charts.map((chart, i) => asked(i) || (chart.rows?.length ?? 0) > 0 || chart.bars.some(({ label, value }) => value > 0 && !isAddress(label) && label.length > LONG_NAME));
  const wide = [...needs];
  for (let i = 0; i < charts.length; i++) {
    if (needs[i]) continue;
    if (i + 1 < charts.length && !needs[i + 1]) i++;
    else wide[i] = true;
  }
  return wide;
}
