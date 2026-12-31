/** `seomator reports`: a stored audit in numbers and distributions */
import chalk from 'chalk';
import { bytesText } from '../shared/bytes.js';
import { getSiteReports, reportSections, siteReportsCsv, type SiteReportsDto } from '../dashboard/site-reports.js';
import type { ReportChart, ReportTone, ReportUnit } from '../storage/audits-db/site-reports-model.js';
import { count, cut, list, percent, printable, show, type ViewOptions } from './site-views.js';

export interface ReportsOptions extends Omit<ViewOptions, 'limit' | 'offset'> {
  /** Section ids, comma-separated */
  section?: string;
  /** An audit id, or `none` */
  against?: string;
  top?: number;
}

export async function runReports(target: string | undefined, options: ReportsOptions): Promise<void> {
  show<SiteReportsDto>(target, options, 'reports', {
    read: (db, audit) =>
      getSiteReports(db, audit.auditId, {
        sections: reportSections(list(options.section)),
        ...(options.against && { against: options.against === 'none' ? null : options.against }),
        ...(options.top !== undefined && { top: options.top }),
      })!,
    csv: siteReportsCsv,
    table: reportsTable,
  });
}

const LABEL = 48;
/** A name of ours is written whole; one a site chose can be of any length */
const LONGEST = 72;
const widthOf = (labels: readonly string[], least: number) => Math.min(LONGEST, Math.max(least, ...labels.map((label) => printable(label).length)));
const BAR = 20;
const colored = (tone: ReportTone, value: number, text: string) => (value === 0 || tone === 'neutral' ? text : tone === 'fail' ? chalk.red(text) : chalk.yellow(text));

const amount = (value: number, unit: ReportUnit): string => (unit === 'bytes' ? bytesText(value) : count(value));

function change(value: number | null, previous: number | null, unit: ReportUnit = 'pages'): string {
  if (value === null || previous === null || value === previous) return '';
  return chalk.dim(` ${value > previous ? '+' : '-'}${amount(Math.abs(value - previous), unit)}`);
}

function reportsTable({ domain, sections, previous, notCompared }: SiteReportsDto): string {
  const since = previous && (previous.domain === domain ? `Changes are since ${previous.auditId}.` : `Changes are the difference from ${previous.auditId} of ${previous.domain}.`);
  const lines = [chalk.dim(since ?? notCompared ?? '')];
  for (const { title, figures, charts, notes } of sections) {
    lines.push('', chalk.bold.underline(title));
    for (const note of notes) lines.push(chalk.dim(`  ${printable(note)}`));
    for (const { label, value, previous: before, tone } of figures) {
      lines.push(`  ${label.padEnd(LABEL)}${value === null ? chalk.dim('not known'.padStart(10)) : colored(tone, value, count(value).padStart(10))}${change(value, before)}`);
    }
    for (const chart of charts) lines.push('', ...chartLines(chart));
  }
  return lines.join('\n');
}

function chartLines(chart: ReportChart): string[] {
  const shares = chart.kind !== 'ranking';
  const width = shares ? widthOf(chart.bars.map(({ label }) => label), LABEL - 3) : LABEL - 3;
  const longest = Math.max(0, ...chart.bars.map(({ value }) => value));
  const lines = [`  ${chalk.bold(chart.title)}${shares ? chalk.dim(`  ${count(chart.total)} ${chart.unit}`) : ''}`];
  for (const { label, value, previous, tone, total, atLeast } of chart.bars) {
    const whole = shares ? (total ?? chart.total) : longest;
    const share = whole > 0 ? value / whole : 0;
    const bar = '█'.repeat(value === 0 ? 0 : Math.max(1, Math.round(share * BAR)));
    lines.push(`    ${cut(printable(label), width).padEnd(width + 1)}${colored(tone, value, `${atLeast ? '≥ ' : ''}${amount(value, chart.unit)}`.padStart(10))}${shares ? chalk.dim(percent(whole > 0 ? share : null).padStart(6)) : ''}  ${colored(tone, value, bar)}${change(value, previous, chart.unit)}`);
  }
  if (chart.more) lines.push(chalk.dim(`    …and ${count(chart.more)} more: --top shows more rows, --format csv takes it too.`));
  if (chart.rows?.length) {
    const names = widthOf(chart.rows.map(({ label }) => label), LABEL - 24);
    lines.push(chalk.dim(`    ${'by'.padEnd(names + 2)}${['All', ...chart.bars.map(({ label }) => cut(label, 14))].map((head) => head.padStart(16)).join('')}`));
    for (const row of chart.rows) lines.push(`    ${cut(printable(row.label), names).padEnd(names + 2)}${[row.total, ...row.bars.map(({ value }) => value)].map((value) => count(value).padStart(16)).join('')}`);
  }
  return lines;
}
