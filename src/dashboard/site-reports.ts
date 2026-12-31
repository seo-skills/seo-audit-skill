/**
 * A stored audit in numbers and distributions, for every surface: the
 * command, the dashboard's routes, the desktop app's IPC handlers and MCP call
 * these and nothing else, so they cannot answer differently.
 *
 * Reads only. The numbers are in `storage/audits-db/site-reports.ts`.
 */
import { CSV_BOM, csvRecord, type CsvDelimiter } from '../shared/csv.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { PageQueryError } from '../storage/audits-db/page-explorer-model.js';
import { REPORT_SECTIONS, type ReportBar, type ReportChart, type ReportSectionId, type ReportTarget, type SiteReportQuery, type SiteReports } from '../storage/audits-db/site-reports-model.js';
import { urlCounts, type UrlCounts } from '../storage/audits-db/page-explorer.js';
import { siteReports } from '../storage/audits-db/site-reports.js';
import { comparabilityOf, pairOf } from './comparison.js';
import { inlinksNotice } from './pages.js';
import { endedWithoutPages } from './queries.js';
import { sentences, unfinished } from './site-views.js';

/** `GET /api/audits/:id/reports`, the desktop app's `db:site-reports`, and `seomator reports --format json` */
export interface SiteReportsDto extends SiteReports {
  /** What to know before reading the numbers; null when there is nothing */
  notice: string | null;
  /** True when one of the two crawls read less than half as many pages as the other, so a change is also one of how much was read. Null without an audit to compare with. */
  coverageDiffers: boolean | null;
  /** The URLs of the audit, as pages and files: a number of `pages` in a chart of all of them counts both. Null without a list of pages. */
  urls: UrlCounts | null;
}

/** Section ids as a user names them. @throws {PageQueryError} */
export function reportSections(names: readonly string[]): ReportSectionId[] {
  const wrong = names.find((name) => !Object.hasOwn(REPORT_SECTIONS, name));
  if (wrong !== undefined) throw new PageQueryError(`"${wrong}" is not a section of the reports.`, `One or more of: ${Object.keys(REPORT_SECTIONS).join(', ')}`);
  return names as ReportSectionId[];
}

/**
 * The reports of an audit; null when there is no such audit
 *
 * @throws {PageQueryError} When it asks to compare with an audit that is not stored
 */
export function getSiteReports(db: AuditsDatabase, auditId: string, query: SiteReportQuery = {}): SiteReportsDto | null {
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const reports = { ...siteReports(db.getDb(), audit.id, query), urls: urlCounts(db.getDb(), audit.id) };
  const without = endedWithoutPages(audit);
  if (without) return { ...reports, notice: `${without}.`, coverageDiffers: null };
  const previous = reports.previous && db.getAudit(reports.previous.auditId);
  // The pair Compare takes when none is named, with the audits it passed over
  const pair = query.against === undefined ? pairOf(db, auditId) : null;
  const between = previous && comparabilityOf(db, audit, previous, pair?.previous.id === previous.id ? pair.passedOver : []);
  const apart = between?.runDifferences.filter(({ material }) => material) ?? [];
  const read = between?.notices.filter(({ code }) => code === 'passed-over' || code === 'different-coverage').map(({ message }) => message) ?? [];
  return {
    ...reports,
    notice: sentences(
      unfinished(audit, 'these are the numbers of the pages it stored, without what is worked out at the end of a crawl.'),
      inlinksNotice(db, audit),
      previous && previous.domain !== audit.domain ? `The audit compared with is of another site, ${previous.domain}: a difference is one between the two sites, not a change of ${audit.domain}.` : null,
      apart.length > 0 ? `The audit compared with ran with other options, so a difference need not be a change of the site: ${apart.map((one) => `${one.option} ${one.previous} then, ${one.current} now`).join('; ')}.` : null,
      ...read
    ),
    coverageDiffers: between ? between.notices.some(({ code }) => code === 'different-coverage') : null,
  };
}

/** The list a number opens, as its view reads it */
const written = (target: ReportTarget | null): string | null =>
  target && (target.view === 'pages' ? target.filters.join(' ') || 'all pages' : new URLSearchParams({ view: target.view, ...target.query }).toString());

/** One record per number: the figures of a section, then its charts bar by bar, and again for each row of a chart that has rows */
export function siteReportsCsv({ sections }: SiteReports, delimiter: CsvDelimiter = ','): string {
  const head = ['Section', 'Chart', 'Row', 'ID', 'Name', 'Unit', 'Value', 'Of', 'Previous', 'Difference', 'Tone', 'Filters'];
  const difference = (value: number | null, previous: number | null) => (value === null || previous === null ? null : value - previous);
  const bars = (section: string, chart: ReportChart, row: string | null, total: number, list: readonly ReportBar[]) =>
    list.map((bar) => csvRecord([section, chart.id, row, bar.id, bar.label, chart.unit, bar.value, bar.total ?? total, bar.previous, difference(bar.value, bar.previous), bar.tone, written(bar.target)], delimiter));
  return (
    CSV_BOM +
    csvRecord(head, delimiter) +
    sections
      .flatMap(({ id, figures, charts }) => [
        ...figures.map((one) => csvRecord([id, null, null, one.id, one.label, one.unit, one.value, null, one.previous, difference(one.value, one.previous), one.tone, written(one.target)], delimiter)),
        ...charts.flatMap((chart) => [...bars(id, chart, null, chart.total, chart.bars), ...(chart.rows ?? []).flatMap((row) => bars(id, chart, row.label, row.total, row.bars))]),
      ])
      .join('')
  );
}
