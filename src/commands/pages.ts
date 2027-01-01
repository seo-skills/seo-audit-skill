import chalk from 'chalk';
import { CSV_DELIMITERS, type CsvDelimiterName } from '../shared/csv.js';
import { writeOutput } from '../shared/write-file.js';
import { csvHeading, getPagesOverview, linkedRedirectsText, listAuditPages, pagesCsv, type AuditPagesDto } from '../dashboard/pages.js';
import { getAuditsDatabase, closeAuditsDatabase } from '../storage/index.js';
import { readScope } from '../dashboard/read-scope.js';
import { findSite, openedInstead, otherPorts } from '../storage/site.js';
import {
  PAGE_FIELDS,
  PAGE_VIEWS,
  PageQueryError,
  ADVISORY_BESIDE,
  besideColumns,
  listColumns,
  operatorsOf,
  pageField,
  resolvePageQuery,
  type PageField,
  type PageQuery,
  type PageRow,
  type PageValue,
} from '../storage/audits-db/page-explorer-model.js';
import { emitCommandError } from './machine-error.js';
import { createTable } from './table.js';

export interface PagesOptions {
  /** Repeatable; a page has to match all of them */
  filter: string[];
  view?: string;
  search?: string;
  /** Field names, comma-separated */
  columns?: string;
  sort?: string;
  limit?: number;
  offset?: number;
  format: 'table' | 'json' | 'csv';
  delimiter: CsvDelimiterName;
  output?: string;
  /** Print the fields and views instead */
  listFields?: boolean;
}

/** What fits a terminal; `--columns` names others */
const TABLE_COLUMNS = ['url', 'status', 'indexability', 'title', 'word_count', 'scored_fails', 'scored_warnings', 'response_ms'];
const TABLE_ROWS = 50;

/**
 * The pages of a stored audit: an audit id, or a site's latest audit
 */
export async function runPages(target: string | undefined, options: PagesOptions): Promise<void> {
  if (options.listFields) {
    console.log(options.format === 'json' ? JSON.stringify({ fields: PAGE_FIELDS, views: PAGE_VIEWS }, null, 2) : listFields());
    return;
  }
  const json = options.format === 'json';
  const failed = (code: string, message: string, hint?: string) => emitCommandError({ json, code, message, ...(hint && { hint }), exitCode: 2 });
  if (!target) return failed('invalid-option', 'Name an audit or a site.', 'seomator pages example.com, or seomator pages <audit id>. seomator report --list shows what is stored.');

  try {
    const db = getAuditsDatabase();
    const site = findSite(db, target);
    const audit = db.getAudit(target) ?? db.getLatestAudit(site.domain);
    if (!audit) return failed('audit-not-found', `No stored audit or site "${target}".`, otherPorts(site) ?? 'List them: seomator report --list');
    const instead = openedInstead(site);
    if (instead && audit.domain === site.domain) console.error(chalk.dim(instead));

    const query: PageQuery = {
      filters: options.filter,
      ...(options.view && { view: options.view }),
      ...(options.search && { search: options.search }),
      ...(options.columns && { columns: options.columns.split(',').map((name) => name.trim()).filter(Boolean) }),
      ...(options.sort && { sort: options.sort }),
      offset: options.offset ?? 0,
      limit: options.limit ?? (options.format === 'table' ? TABLE_ROWS : -1),
    };
    /** Read to be written beside another count, in no column */
    let beside: string[] = [];
    if (options.format === 'table' && !options.columns) {
      const extra = listColumns(PAGE_VIEWS.find(({ id }) => id === options.view)).slice(listColumns(undefined).length);
      // A long URL is shown by its end, which does not say what host it is on
      const hosts = getPagesOverview(db, audit.auditId)!.hosts.length > 1 ? ['host'] : [];
      const shownColumns = [...new Set([...hosts, ...TABLE_COLUMNS, ...extra])];
      beside = besideColumns(shownColumns);
      query.columns = [...shownColumns, ...beside];
    }

    if (options.format === 'csv') {
      const { notice, stored, total, linkedRedirects } = listAuditPages(db, audit.auditId, { ...query, limit: 1 })!;
      if (!stored) return failed('no-page-data', notice!);
      if (notice) console.error(chalk.yellow(notice));
      if (total === 0) console.error(chalk.yellow(readScope(audit)));
      if (linkedRedirects) console.error(chalk.yellow(linkedRedirectsText(linkedRedirects)));
      const pieces = pagesCsv(db, audit, query, CSV_DELIMITERS[options.delimiter]);
      if (options.output) {
        writeOutput(options.output, pieces);
        console.error(`Wrote ${options.output}`);
      } else {
        for (const piece of pieces) process.stdout.write(piece);
      }
      return;
    }

    const answer = listAuditPages(db, audit.auditId, query)!;
    const scope = answer.total === 0 ? readScope(audit) : null;
    if (json) {
      const text = JSON.stringify(scope ? { ...answer, scope } : answer, null, 2);
      if (options.output) writeOutput(options.output, `${text}\n`);
      else console.log(text);
      return;
    }
    if (!answer.stored) return failed('no-page-data', answer.notice!);
    const text = [render(answer, query, `${audit.domain} · ${audit.auditId}`, beside), ...(scope ? [scope] : []), ...(answer.linkedRedirects ? [chalk.yellow(linkedRedirectsText(answer.linkedRedirects))] : [])].join('\n');
    if (options.output) writeOutput(options.output, `${text}\n`);
    else {
      console.log(text);
      if (options.filter.length === 0 && !options.view && !options.search) console.log(viewsLine(getPagesOverview(db, audit.auditId)!.views));
    }
  } catch (error) {
    if (error instanceof PageQueryError) return failed('invalid-option', error.message, error.hint);
    if ((error as NodeJS.ErrnoException).code && options.output) return failed('write-failed', `Could not write ${options.output}: ${(error as Error).message}`);
    throw error;
  } finally {
    closeAuditsDatabase();
  }
}

/** Page content is untrusted: a control character in it must not reach the terminal */
export const printable = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
const WIDEST = 60;

function shown(value: PageValue | undefined, field: PageField): string {
  if (value === null || value === undefined) return chalk.dim('–');
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') return field.name.endsWith('status') ? String(value) : value.toLocaleString('en-US', { maximumFractionDigits: 3 });
  const text = printable(field.choices?.find((choice) => choice.value === value)?.label ?? value);
  if (text.length <= WIDEST) return text;
  // The end of a URL tells pages apart, the start of a title does
  return field.name.endsWith('url') ? `…${text.slice(1 - WIDEST)}` : `${text.slice(0, WIDEST - 1)}…`;
}

function render(answer: AuditPagesDto, query: PageQuery, title: string, beside: readonly string[]): string {
  const columns = resolvePageQuery(query).columns.filter(({ name }) => !beside.includes(name));
  const advisory = (row: PageRow, name: string): string => {
    const unscored = ADVISORY_BESIDE[name];
    return unscored && beside.includes(unscored) && Number(row[unscored]) > 0 ? chalk.dim(` +${Number(row[unscored]).toLocaleString('en-US')} advisory`) : '';
  };
  const lines = [chalk.bold(title)];
  if (answer.notice) lines.push(chalk.yellow(answer.notice));
  if (answer.rows.length === 0) return [...lines, answer.total > 0 ? `There are ${answer.total} matching pages, none past ${query.offset}.` : 'No page matches.'].join('\n');
  const table = createTable({
    head: columns.map(csvHeading),
    colAligns: columns.map((field) => (field.type === 'number' ? 'right' : 'left')),
    style: { head: ['bold'], border: ['dim'], compact: true },
  });
  for (const row of answer.rows) table.push(columns.map((field) => shown(row[field.name], field) + advisory(row, field.name)));
  const from = (query.offset ?? 0) + 1;
  const to = from + answer.rows.length - 1;
  lines.push(table.toString());
  lines.push(
    answer.rows.length < answer.total
      ? chalk.dim(`${from}–${to} of ${answer.total.toLocaleString('en-US')}. --limit and --offset move through them; --format csv has them all.`)
      : chalk.dim(`${answer.total.toLocaleString('en-US')} ${answer.total === 1 ? 'page' : 'pages'}`)
  );
  return lines.join('\n');
}

const viewsLine = (views: Array<{ id: string; count: number }>): string =>
  chalk.dim(`Views (--view): ${views.filter(({ id, count }) => id !== 'all' && count > 0).map(({ id, count }) => `${id} ${count}`).join(', ')}`);

function listFields(): string {
  const width = Math.max(...PAGE_FIELDS.map(({ name }) => name.length)) + 2;
  const lines: string[] = [];
  let group = '';
  for (const field of PAGE_FIELDS) {
    if (field.group !== group) lines.push('', chalk.bold((group = field.group)));
    const about = field.choices ? `${field.label}: ${field.choices.map(({ value }) => value).join(', ')}` : csvHeading(field) + (field.hint ? `: ${field.hint}` : '');
    lines.push(`  ${field.name.padEnd(width)}${chalk.dim(about)}`);
  }
  lines.push('', chalk.bold('Filters'));
  lines.push(`  Text     ${operatorsOf(pageField('title')!).map((op) => `title${op}${op.startsWith(':') ? '' : 'x'}`).join('  ')}`);
  lines.push(`  Numbers  ${operatorsOf(pageField('word_count')!).map((op) => `word_count${op}${op.startsWith(':') ? '' : '300'}`).join('  ')}`);
  lines.push('  Lists    status=4xx,5xx  indexability!=indexable  in_sitemap=no');
  lines.push('  Checks   issue=<rule id>  fail=<rule id>  warn=<rule id>  not_measured=<rule id>');
  lines.push('', chalk.bold('Views'));
  for (const view of PAGE_VIEWS) lines.push(`  ${view.id.padEnd(width)}${chalk.dim(view.hint)}`);
  return lines.join('\n').trimStart();
}
