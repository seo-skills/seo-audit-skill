import chalk from 'chalk';
import { getPageSchema, pageSchemaCsv, type PageSchemaDto } from '../dashboard/page-schema.js';
import { CSV_DELIMITERS, type CsvDelimiterName } from '../shared/csv.js';
import { writeOutput } from '../shared/write-file.js';
import { getAuditsDatabase, closeAuditsDatabase } from '../storage/index.js';
import { findSite, openedInstead, otherPorts } from '../storage/site.js';
import { issueRows, typeName, type IssueCounts, type IssueLevel, type IssueSource, type SchemaEntry, type SchemaIssue, type SchemaItem, type SchemaValue } from '../structured-data/model.js';
import { nearUrls } from './links.js';
import { emitCommandError } from './machine-error.js';
import { printable } from './pages.js';

export interface SchemaOptions {
  /** Audit id, or a site for its latest audit; otherwise the latest audit of the URL's site */
  audit?: string;
  rendered?: boolean;
  /** The issues without the tree */
  issues?: boolean;
  /** Only the issues of one of the two */
  source?: IssueSource;
  format: 'table' | 'json' | 'csv';
  delimiter: CsvDelimiterName;
  output?: string;
}

/** One page's structured data and what is wrong in it, from the HTML a stored audit kept */
export async function runSchema(target: string, options: SchemaOptions): Promise<void> {
  const json = options.format === 'json';
  const failed = (code: string, message: string, hint?: string) => emitCommandError({ json, code, message, ...(hint && { hint }), exitCode: 2 });
  try {
    const db = getAuditsDatabase();
    const site = findSite(db, options.audit ?? target);
    const audit = (options.audit ? db.getAudit(options.audit) : null) ?? db.getLatestAudit(site.domain);
    if (!audit) {
      return failed('audit-not-found', `No stored audit ${options.audit ? `"${options.audit}"` : `of "${target}"`}.`, otherPorts(site) ?? `Audit the page first: seomator audit ${target}`);
    }

    const instead = openedInstead(site);
    if (instead && audit.domain === site.domain) console.error(chalk.dim(instead));

    let answer: PageSchemaDto | null = null;
    for (const url of nearUrls(target, audit)) {
      const read = (await getPageSchema(db, audit.auditId, url, options.rendered ? 'rendered' : 'source'))!;
      if (!answer || read.stored) answer = read;
      if (read.stored) break;
    }
    const page = only(answer!, options.source);
    if (!page.stored && !json) return failed('no-page-html', page.message ?? 'The HTML of this page is not stored.');

    const pieces = json ? [`${JSON.stringify(page, null, 2)}\n`] : options.format === 'csv' ? pageSchemaCsv(page, CSV_DELIMITERS[options.delimiter]) : [`${render(page, `${audit.domain} · ${audit.auditId}`, options.issues === true)}\n`];
    if (options.output) {
      writeOutput(options.output, pieces);
      console.error(`Wrote ${options.output}`);
    } else for (const piece of pieces) process.stdout.write(piece);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code && options.output) return failed('write-failed', `Could not write ${options.output}: ${(error as Error).message}`);
    throw error;
  } finally {
    closeAuditsDatabase();
  }
}

/** The page with the issues of one source: the tree stays whole, and the counts are of what is left */
function only(page: PageSchemaDto, source: IssueSource | undefined): PageSchemaDto {
  if (!source) return page;
  const of = (issues: SchemaIssue[]): SchemaIssue[] => issues.filter((issue) => issue.source === source);
  const visit = (item: SchemaItem): SchemaItem => ({
    ...item,
    issues: of(item.issues),
    missing: item.missing.filter(({ issue }) => issue.source === source),
    recommended: source === 'google' ? item.recommended : [],
    fields: item.fields.map((field) => ({ ...field, issues: of(field.issues), values: field.values.map((value): SchemaValue => (value.kind === 'item' ? { kind: 'item', item: visit(value.item) } : value)) })),
  });
  const counts: IssueCounts = { 'schema.org': 0, google: 0, unread: page.counts.unread, [source]: page.counts[source] };
  return { ...page, counts, entries: page.entries.map((entry): SchemaEntry => (entry.kind === 'item' ? { ...entry, item: visit(entry.item) } : entry)) };
}

const FORMATS = { 'json-ld': 'JSON-LD', microdata: 'Microdata', rdfa: 'RDFa' } as const;
const MARKS: Record<IssueLevel, (text: string) => string> = { error: chalk.red, warning: chalk.yellow, note: chalk.dim };
const NAMES: Record<IssueSource, string> = { 'schema.org': 'Schema.org', google: 'Google' };
const WIDEST = 100;
const short = (text: string): string => (text.length <= WIDEST ? printable(text) : `${printable(text.slice(0, WIDEST - 1))}…`);
const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

const issueText = (issue: SchemaIssue): string => {
  const times = issue.times && issue.times > 1 ? ` (${issue.times} values)` : '';
  return MARKS[issue.level](`${issue.level}: ${printable(issue.message)}${times}`) + chalk.dim(` · ${NAMES[issue.source]} ${issue.url}`);
};

function render(page: PageSchemaDto, title: string, issuesOnly: boolean): string {
  const { counts, checkedAgainst } = page;
  const lines = [chalk.bold(title), printable(page.url)];
  if (page.total === 0) return [...lines, 'The page has no structured data.'].join('\n');
  const parts = [`Schema.org ${counts['schema.org']}`, `Google ${counts.google}`, ...(counts.unread > 0 ? [`not valid JSON ${counts.unread}`] : [])];
  lines.push(`${counted(page.total, 'item')} · ${counted(counts['schema.org'] + counts.google + counts.unread, 'issue')} (${parts.join(', ')})`);
  if (page.cutAt) lines.push(chalk.yellow(`Only the first ${page.cutAt} items were read.`));
  if (issuesOnly) {
    const rows = issueRows(page.entries).filter(({ level }) => level !== 'note');
    for (const row of rows) {
      lines.push('', `${chalk.bold(printable(row.place))}${row.field ? ` · ${printable(row.field)}` : ''}`);
      lines.push(`  ${MARKS[row.level](`${row.level}: ${printable(row.message)}`)}${row.source ? chalk.dim(` · ${NAMES[row.source]} ${row.documentation}`) : ''}`);
    }
  } else {
    for (const entry of page.entries) {
      lines.push('');
      if (entry.kind === 'unread') lines.push(`${chalk.bold('A script that is not valid JSON')}  ${chalk.dim('JSON-LD')}`, `  ${chalk.red(`error: ${printable(entry.error)}`)}`);
      else lines.push(`${chalk.bold(printable(typeName(entry.item)) || 'No type')}  ${chalk.dim(FORMATS[entry.item.format])}`, ...itemLines(entry.item, '  '));
    }
  }
  lines.push('', chalk.dim(`Checked against ${checkedAgainst.vocabulary} (${checkedAgainst.license}) and Google Search Central as of ${checkedAgainst.googleReadOn}.`));
  return lines.join('\n');
}

function itemLines(item: SchemaItem, indent: string): string[] {
  const lines = item.issues.map((issue) => indent + issueText(issue));
  if (item.id) lines.push(`${indent}@id: ${short(item.id)}`);
  if (!item.checked) lines.push(indent + chalk.dim('Not a schema.org vocabulary, so it is not checked'));
  for (const { names, issue } of item.missing) lines.push(`${indent}${names.join(' or ')}: ${chalk.dim('missing')}`, `${indent}  ${issueText(issue)}`);
  for (const field of item.fields) {
    const name = printable(field.written);
    for (const value of field.values) {
      if (value.kind === 'item') lines.push(`${indent}${name}: ${printable(typeName(value.item)) || chalk.dim('no type')}`, ...itemLines(value.item, `${indent}  `));
      else lines.push(`${indent}${name}: ${value.kind === 'text' ? short(String(value.text)) : `→ ${short(value.id)}`}`);
    }
    for (const issue of field.issues) lines.push(`${indent}  ${issueText(issue)}`);
  }
  for (const { feature, fields } of item.recommended) lines.push(indent + chalk.dim(`Google also recommends for "${feature}": ${fields.join(', ')}`));
  return lines;
}
