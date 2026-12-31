/**
 * The shapes of an audit's reports: the crawl in numbers and distributions,
 * one section per subject (pages, indexability, links, redirects, ...).
 *
 * Pure, no database: imported by `ui/` as well as the CLI. The queries are in
 * `site-reports.ts`.
 *
 * Section, figure and chart ids are read by scripts. Add to them freely; never
 * rename one.
 */

export const REPORT_SECTIONS = {
  pages: 'Pages',
  indexability: 'Indexability',
  links: 'Links',
  redirects: 'Redirects',
  content: 'Content',
  duplicates: 'Duplicates',
  social: 'Social tags',
  languages: 'Languages',
  speed: 'Speed and size',
  files: 'Images, scripts and styles',
  ai: 'AI search',
} as const;
export type ReportSectionId = keyof typeof REPORT_SECTIONS;

/** What a number counts. `urls` is only a screen's word for `pages` where files are counted with them; no answer has it. */
export type ReportUnit = 'pages' | 'urls' | 'links' | 'files' | 'groups' | 'crawlers' | 'codes' | 'bytes';

/** How a value is meant: `fail` and `warn` only where a check of the audit says so, never for a guess */
export type ReportTone = 'neutral' | 'warn' | 'fail';

/** Where a number leads: the page list with these filters, or another view of the audit */
export type ReportTarget =
  | { view: 'pages'; filters: string[] }
  | { view: 'links'; query: Record<string, string> }
  | { view: 'duplicates'; query: Record<string, string> }
  | { view: 'files'; query: Record<string, string> };

export interface ReportFigure {
  id: string;
  label: string;
  unit: ReportUnit;
  /** Null when the audit does not hold it: not 0 */
  value: number | null;
  /** The same number in the audit compared with; null without one, or when that audit does not hold it */
  previous: number | null;
  tone: ReportTone;
  hint?: string;
  target: ReportTarget | null;
}

export interface ReportBar {
  id: string;
  label: string;
  value: number;
  previous: number | null;
  tone: ReportTone;
  target: ReportTarget | null;
  /** In a `coverage` chart: what the value is a share of, where that is not the chart's `total` */
  total?: number;
  /** The value is a minimum: what it measures was not read to its end */
  atLeast?: true;
}

export interface ReportChart {
  id: string;
  title: string;
  /** What is counted and what is left out, in a sentence */
  hint?: string;
  unit: ReportUnit;
  /**
   * `parts`: the bars are parts of one whole and add up to `total`.
   * `buckets`: ranges of a number, in order; they add up to `total`.
   * `ranking`: the largest first, cut at a number of rows; `more` counts the rest.
   * `coverage`: each bar is a share of its own `total`, and they do not add up.
   */
  kind: 'parts' | 'buckets' | 'ranking' | 'coverage';
  total: number;
  /** Rows a ranking leaves out */
  more?: number;
  bars: ReportBar[];
  /** The same parts for each value of a second subject, as status by depth. The bars of a row have the ids of `bars`. */
  rows?: Array<{ id: string; label: string; total: number; bars: ReportBar[] }>;
}

export interface ReportSection {
  id: ReportSectionId;
  title: string;
  figures: ReportFigure[];
  charts: ReportChart[];
  /** Why a part of the section is missing, in a sentence each: an older audit, a run without a browser */
  notes: string[];
}

export interface SiteReports {
  auditId: string;
  domain: string;
  startedAt: string;
  /** The completed crawl of the site before this one; null when there is none to compare with */
  previous: { auditId: string; /** Another site's when that was asked for */ domain: string; startedAt: string } | null;
  /** Why it is compared with none, in a sentence; null when there is one */
  notCompared: string | null;
  sections: ReportSection[];
}

export interface SiteReportQuery {
  /** Only these sections; all without it */
  sections?: readonly ReportSectionId[];
  /** Compare with this audit instead of the one before; null compares with none */
  against?: string | null;
  /** Rows of a ranking. Default 10. */
  top?: number;
}
