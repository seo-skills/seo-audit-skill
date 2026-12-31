/** `seomator folders`, `seomator duplicates` and `seomator files`, and the history `compare --trend` prints for a check */
import chalk from 'chalk';
import { CSV_DELIMITERS, type CsvDelimiterName } from '../shared/csv.js';
import { writeOutput } from '../shared/write-file.js';
import {
  duplicatesCsv,
  flatFolders,
  foldersCsv,
  listAuditFolders,
  listDuplicateGroups,
  type AuditDuplicatesDto,
  type AuditFoldersDto,
  type HistoryAudit,
  type RuleHistoryDto,
} from '../dashboard/site-views.js';
import { notAskedNotes, uncountedNote } from '../site/file-words.js';
import { readScope } from '../dashboard/read-scope.js';
import { filesCsv, listAuditFiles, type AuditFilesDto } from '../dashboard/files.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { findSite, openedInstead, otherPorts } from '../storage/site.js';
import type { HydratedAudit } from '../storage/types.js';
import { PageQueryError } from '../storage/audits-db/page-explorer-model.js';
import { countFiles, FILE_KINDS, FILE_SOURCES, type FileQuery, type FileRow } from '../storage/audits-db/files-model.js';
import { bytesText } from '../shared/bytes.js';
import { DUPLICATE_KINDS, DUPLICATE_STATES, type DuplicateKind, type DuplicateState, type RuleHistoryRow } from '../storage/audits-db/site-views-model.js';
import { emitCommandError } from './machine-error.js';
import { createTable } from './table.js';

export interface ViewOptions {
  limit?: number;
  offset?: number;
  format: 'table' | 'json' | 'csv';
  delimiter: CsvDelimiterName;
  output?: string;
}

export interface FoldersOptions extends ViewOptions {
  folder?: string;
  depth?: number;
  /** Check ids, comma-separated */
  rule?: string;
  category?: string;
  affected?: boolean;
  sort?: string;
}

export interface DuplicatesOptions extends ViewOptions {
  kind?: string;
  state?: string;
  group?: string;
  page?: string;
  search?: string;
  members?: number;
}

export interface FilesOptions extends ViewOptions, Pick<FileQuery, 'search' | 'file' | 'status' | 'host' | 'bytes' | 'pages' | 'uses'> {
  /** Checked where the query is run, as the other filters are */
  kind?: string;
  check?: string;
  scope?: string;
  sort?: string;
  /** `format` is the output's */
  fileFormat?: string;
}

export const list = (text: string | undefined): string[] => (text ?? '').split(',').map((one) => one.trim()).filter(Boolean);
export const count = (value: number) => value.toLocaleString('en-US');
const counted = (value: number, one: string) => `${count(value)} ${one}${value === 1 ? '' : 's'}`;
/** A share of pages; one page of many is not 0%, and all but one is not 100% */
export function percent(share: number | null): string {
  if (share === null) return '–';
  if (share > 0 && share < 0.01) return '<1%';
  return `${share < 1 ? Math.min(99, Math.round(share * 100)) : 100}%`;
}
/** Page content is untrusted: a control character in it must not reach the terminal */
export const printable = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
export const cut = (text: string, width: number) => (text.length <= width ? text : `${text.slice(0, width - 1)}…`);
/** The end of a URL tells pages apart */
const cutUrl = (url: string, width: number) => (url.length <= width ? url : `…${url.slice(1 - width)}`);

/** Read one stored audit, an id or a site's latest, and print it in the asked format */
export function show<T>(
  target: string | undefined,
  options: ViewOptions,
  command: string,
  view: {
    read(db: AuditsDatabase, audit: HydratedAudit): T & { notice: string | null; total?: number };
    csv(answer: T, delimiter: ',' | ';' | '\t'): string;
    table(answer: T): string;
    /** Why there is nothing to show at all */
    missing?(answer: T): string | null;
  }
): void {
  const json = options.format === 'json';
  const failed = (code: string, message: string, hint?: string) => emitCommandError({ json, code, message, ...(hint && { hint }), exitCode: 2 });
  if (!target) return failed('invalid-option', 'Name an audit or a site.', `seomator ${command} example.com, or seomator ${command} <audit id>. seomator report --list shows what is stored.`);
  try {
    const db = getAuditsDatabase();
    const site = findSite(db, target);
    const audit = db.getAudit(target) ?? db.getLatestAudit(site.domain);
    if (!audit) return failed('audit-not-found', `No stored audit or site "${target}".`, otherPorts(site) ?? 'List them: seomator report --list');
    const instead = openedInstead(site);
    if (instead && audit.domain === site.domain) console.error(chalk.dim(instead));
    const answer = view.read(db, audit);
    const missing = json ? null : (view.missing?.(answer) ?? null);
    if (missing) return failed('no-page-data', missing);
    // An empty answer says what it is empty of: one page, half a crawl or the site
    const scope = answer.total === 0 ? readScope(audit) : null;
    if (options.format === 'csv') for (const line of [answer.notice, scope]) if (line) console.error(chalk.yellow(line));
    const text = json
      ? `${JSON.stringify(scope ? { ...answer, scope } : answer, null, 2)}\n`
      : options.format === 'csv'
        ? view.csv(answer, CSV_DELIMITERS[options.delimiter])
        : `${[chalk.bold(`${audit.domain} · ${audit.auditId}`), ...(answer.notice ? [chalk.yellow(answer.notice)] : []), view.table(answer), ...(scope ? [scope] : [])].join('\n')}\n`;
    if (options.output) {
      writeOutput(options.output, text);
      console.error(`Wrote ${options.output}`);
    } else process.stdout.write(text);
  } catch (error) {
    if (error instanceof PageQueryError) return failed('invalid-option', error.message, error.hint);
    if ((error as NodeJS.ErrnoException).code && options.output) return failed('write-failed', `Could not write ${options.output}: ${(error as Error).message}`);
    throw error;
  } finally {
    closeAuditsDatabase();
  }
}

const TABLE_FOLDERS = 20;
const TABLE_GROUPS = 20;
const TABLE_MEMBERS = 5;

export async function runFolders(target: string | undefined, options: FoldersOptions): Promise<void> {
  show<AuditFoldersDto>(target, options, 'folders', {
    read: (db, audit) =>
      listAuditFolders(db, audit.auditId, {
        ...(options.folder && { folder: options.folder }),
        ...(options.depth !== undefined && { depth: options.depth }),
        ruleIds: list(options.rule),
        categories: list(options.category),
        affected: options.affected ?? false,
        ...(options.sort && { sort: options.sort }),
        limit: options.limit ?? (options.format === 'table' ? TABLE_FOLDERS : -1),
        offset: options.offset ?? 0,
      })!,
    csv: foldersCsv,
    table: (answer) => foldersTable(answer, options.offset ?? 0),
  });
}

/** `12 +4 advisory`: what counts for the score, then what does not */
const counts = (scored: number, advisory: number, colour: (text: string) => string): string =>
  `${scored > 0 ? colour(count(scored)) : '0'}${advisory > 0 ? chalk.dim(` +${count(advisory)} advisory`) : ''}`;

function foldersTable(answer: AuditFoldersDto, offset: number): string {
  const rows = flatFolders([...(answer.parent ? [answer.parent] : []), ...answer.folders]);
  if (rows.length === 0) return 'No folder matches.';
  const table = createTable({
    head: ['Folder', 'Pages', 'With an issue', 'Fails', 'Warnings', 'Checks on the most pages'],
    colAligns: ['left', 'right', 'right', 'right', 'right', 'left'],
    style: { head: ['bold'], border: ['dim'], compact: true },
  });
  const top = Math.min(...rows.map((row) => row.level));
  for (const row of rows) {
    const share = row.checkedPages > 0 ? ` ${percent(row.affectedPages / row.checkedPages)}` : '';
    table.push([
      `${'  '.repeat(row.level - top)}${cut(printable(row.level === 0 ? row.host : `/${row.name}`), 44)}`,
      count(row.pages),
      `${count(row.affectedPages)}${chalk.dim(share.padStart(5))}`,
      counts(row.scoredFails, row.advisoryFails, chalk.red),
      counts(row.scoredWarnings, row.advisoryWarnings, chalk.yellow),
      row.topRules.slice(0, 2).map((rule) => `${rule.ruleId} ${count(rule.failPages + rule.warnPages)}`).join('\n') || chalk.dim('–'),
    ]);
  }
  const last = offset + answer.folders.length;
  const what = answer.parent ? 'folders in it' : 'hosts';
  const hint =
    answer.total > answer.folders.length
      ? `${count(offset + 1)}–${count(last)} of ${count(answer.total)} ${what}. --limit and --offset move through them; --format csv has them all.`
      : `--folder <host/path> opens a folder; seomator pages <target> --filter "folder=<host/path>" lists its pages.`;
  return `${table.toString()}\n${chalk.dim(hint)}`;
}

export async function runDuplicates(target: string | undefined, options: DuplicatesOptions): Promise<void> {
  const kinds = list(options.kind);
  const known = DUPLICATE_KINDS.map(({ kind }) => kind as string);
  const wrong = kinds.find((kind) => !known.includes(kind));
  const refuse = (message: string, hint: string) => emitCommandError({ json: options.format === 'json', code: 'invalid-option', message, hint, exitCode: 2 });
  if (wrong !== undefined) return refuse(`"${wrong}" is not a kind of duplicate.`, `One or more of: ${known.join(', ')}`);
  if (options.state !== undefined && !Object.hasOwn(DUPLICATE_STATES, options.state)) {
    return refuse(`"${options.state}" is not a state of a group.`, `One of: ${Object.keys(DUPLICATE_STATES).join(', ')}`);
  }
  const table = options.format === 'table';
  show<AuditDuplicatesDto>(target, options, 'duplicates', {
    read: (db, audit) =>
      listDuplicateGroups(db, audit.auditId, {
        kinds: kinds as DuplicateKind[],
        ...(options.state && { state: options.state as DuplicateState }),
        ...(options.group && { group: options.group }),
        ...(options.page && { url: options.page }),
        ...(options.search && { search: options.search }),
        limit: options.limit ?? (table ? TABLE_GROUPS : -1),
        offset: options.offset ?? 0,
        members: options.members ?? (table && !options.group ? TABLE_MEMBERS : -1),
      })!,
    csv: duplicatesCsv,
    table: (answer) => groupsTable(answer, options.offset ?? 0),
    missing: (answer) => (answer.stored ? null : `No duplicate groups can be told for this audit. ${answer.kinds[0]!.unavailable}`),
  });
}

function groupsTable(answer: AuditDuplicatesDto, offset: number): string {
  const lines: string[] = [];
  for (const kind of answer.kinds) {
    const label = kind.label.padEnd(24);
    if (kind.unavailable) {
      lines.push(`  ${label}${chalk.dim(kind.unavailable)}`);
      continue;
    }
    const aside = kind.reportedRedirects > 0 ? chalk.dim(`  (${kind.ruleId} also counts ${count(kind.reportedRedirects)} URLs that only redirect)`) : '';
    lines.push(`  ${label}${count(kind.groups)} groups, ${count(kind.pages)} pages; ${count(kind.openGroups)} open${aside}`);
  }
  lines.push('');
  const labels = new Map(answer.kinds.map(({ kind, label }) => [kind, label]));
  for (const group of answer.groups) {
    const state = group.state === 'open' ? chalk.yellow('open') : chalk.dim(group.state);
    const note = group.canonicalTarget && group.state === 'canonicalised' ? chalk.dim(` → ${printable(group.canonicalTarget)}`) : '';
    lines.push(`${chalk.bold(labels.get(group.kind)!)}${group.value ? ` “${cut(printable(group.value), 70)}”` : ''} · ${count(group.size)} pages · ${state}${note}  ${chalk.dim(group.id)}`);
    for (const page of group.members) {
      const facts = [page.outside, page.similarity !== null && `${Math.round(page.similarity * 100)}% similar`, page.inlinks !== null && `linked from ${counted(page.inlinks, 'page')}`].filter(Boolean).join(', ');
      lines.push(`  ${cutUrl(printable(page.url), 90)}${facts ? `  ${chalk.dim(facts)}` : ''}`);
    }
    if (group.members.length < group.size) lines.push(chalk.dim(`  …and ${count(group.size - group.members.length)} more: --group ${group.id}`));
  }
  if (answer.total === 0) lines.push('No group matches.');
  else if (answer.groups.length < answer.total) {
    lines.push('', chalk.dim(`${count(offset + 1)}–${count(offset + answer.groups.length)} of ${count(answer.total)} groups. --limit and --offset move through them; --format csv has them all.`));
  }
  return lines.join('\n');
}

const TABLE_FILES = 50;
const KIND_WORDS = { image: ['image', 'images'], script: ['script', 'scripts'], style: ['stylesheet', 'stylesheets'] } as const;

export async function runFiles(target: string | undefined, options: FilesOptions): Promise<void> {
  const { fileFormat, format, limit, offset, uses, delimiter: _, output: __, ...filters } = options;
  const table = format === 'table';
  show<AuditFilesDto>(target, options, 'files', {
    read: (db, audit) =>
      listAuditFiles(db, audit.auditId, {
        ...(filters as FileQuery),
        ...(fileFormat && { format: fileFormat }),
        limit: limit ?? (table ? TABLE_FILES : -1),
        offset: offset ?? 0,
        uses: uses ?? (options.file ? -1 : table ? 0 : format === 'csv' ? 1 : 10),
      })!,
    csv: filesCsv,
    table: (answer) => filesTable(answer, offset ?? 0),
    missing: (answer) => (answer.stored ? null : answer.notice),
  });
}

/** A file's size, else what the server sends of it, else that it is not known */
function sizeText({ bytes, bytesAtLeast, transferBytes }: FileRow): string {
  if (bytes !== null) return `${bytesAtLeast ? 'at least ' : ''}${bytesText(bytes)}`;
  return transferBytes === null ? chalk.dim('–') : `${bytesText(transferBytes)} ${chalk.dim('sent')}`;
}

function filesTable({ cells, rows, total, rendered, leftOut, uncounted, ...notAsked }: AuditFilesDto, offset: number): string {
  const all = countFiles(cells, {});
  const facts = [
    ...FILE_KINDS.map((kind) => {
      const files = countFiles(cells, { kind });
      return `${count(files)} ${KIND_WORDS[kind][files === 1 ? 0 : 1]}`;
    }),
    `${count(countFiles(cells, { check: 'broken' }))} broken`,
    `${count(countFiles(cells, { check: 'redirect' }))} redirected`,
    `${count(countFiles(cells, { check: 'unverified' }))} asked without an answer`,
    `${count(countFiles(cells, { check: 'not-checked' }))} not asked`,
  ];
  const lines = [`${counted(all, 'file')}: ${facts.join(', ')}`];
  if (!rendered) lines.push(chalk.dim('No browser loaded the pages, so files only a script or a stylesheet asks for are not listed.'));
  for (const note of notAskedNotes(notAsked)) lines.push(chalk.yellow(note));
  const incomplete = uncountedNote(uncounted);
  if (incomplete) lines.push(chalk.yellow(incomplete));
  if (leftOut > 0) lines.push(chalk.dim(`${count(leftOut)} more files of other sites were too many to list.`));
  if (rows.length === 0) return [...lines, total > 0 ? 'The list ends before this place.' : 'No file matches.'].join('\n');
  const table = createTable({
    head: ['File', 'Kind', 'Status', 'Size', 'Pages'],
    colAligns: ['left', 'left', 'left', 'right', 'right'],
    style: { head: ['bold'], border: ['dim'], compact: true },
  });
  for (const row of rows) {
    const status = `${row.status ?? '–'} ${row.check}`;
    const used = row.usedOn.map(({ url }) => `\n${chalk.dim(`  on ${cutUrl(printable(url), 72)}`)}`).join('');
    const why = row.reason && row.check !== 'not-checked' && row.reason !== `HTTP ${row.status}` ? `\n${chalk.dim(cut(printable(row.reason), 40))}` : '';
    table.push([
      `${cutUrl(printable(row.url), 76)}${row.redirectsTo ? `\n${chalk.dim(`  → ${cutUrl(printable(row.redirectsTo), 72)}`)}` : ''}${used}`,
      `${row.kind}${row.source && !['img', 'script', 'link'].includes(row.source) ? `\n${chalk.dim(FILE_SOURCES[row.source])}` : ''}`,
      `${row.check === 'broken' ? chalk.red(status) : row.check === 'unverified' ? chalk.yellow(status) : status}${why}`,
      sizeText(row),
      count(row.pages),
    ]);
  }
  lines.push(table.toString());
  lines.push(
    chalk.dim(
      rows.length < total
        ? `${count(offset + 1)}–${count(offset + rows.length)} of ${count(total)} files. --limit and --offset move through them; --format csv has them all.`
        : '--file <url> lists the pages that use a file.'
    )
  );
  return lines.join('\n');
}

// ─── History ────────────────────────────────────────────────────────────────

const BARS = '▁▂▃▄▅▆▇█';
/** One bar per audit, by share of the pages checked; a gap where there is no reading, `·` where nothing was found */
export function sparkline(share: ReadonlyArray<number | null>): string {
  const most = Math.max(...share.map((value) => value ?? 0));
  return share.map((value) => (value === null ? ' ' : value === 0 ? '·' : BARS[Math.max(0, Math.ceil((value / most) * BARS.length) - 1)]!)).join('');
}

/** Why an audit's counts cannot be held against the ones before it */
function whyApart(audit: HistoryAudit): string[] {
  const { since } = audit;
  if (!since) return [];
  return [
    ...since.runDifferences.filter((difference) => difference.material).map((difference) => `${difference.option}: ${difference.previous} → ${difference.current}`),
    ...(since.missingPages + since.newPages > 0 ? [`${counted(since.missingPages, 'page')} of the audit before not checked, ${counted(since.newPages, 'other')} checked`] : []),
  ];
}

const LEFT_OUT = 'Fewer pages with an issue is not the same as fixed: seomator compare tells the two apart, page by page.';

/** One check over a site's audits, a line per audit */
function printRule(history: RuleHistoryDto, rule: RuleHistoryRow, formatDate: (date: Date, shown: readonly Date[]) => string): void {
  console.log(chalk.bold(`${rule.ruleName} — ${history.domain}`), chalk.dim(rule.ruleId));
  console.log();
  const dates = history.audits.map((audit) => new Date(audit.startedAt));
  const width = Math.max(...rule.checked.map((value) => count(value ?? 0).length));
  history.audits.forEach((audit, index) => {
    const checked = rule.checked[index]!;
    const share = rule.share[index]!;
    for (const why of whyApart(audit)) console.log(chalk.yellow(`  ── ${why}`));
    const reading =
      checked === null
        ? chalk.dim('did not run in this audit')
        : checked === 0
          ? chalk.dim('ran, and could measure no page')
          : `${chalk.red(count(rule.fail[index]!).padStart(width))} fail  ${chalk.yellow(count(rule.warn[index]!).padStart(width))} warn  of ${count(checked).padStart(width)}  ${percent(share).padStart(4)}  ${'█'.repeat(Math.ceil(share! * 25))}`;
    console.log(`  ${chalk.dim(formatDate(dates[index]!, dates))}  ${reading}${audit.partial ? chalk.yellow(`  interrupted after ${counted(audit.pages, 'page')}`) : ''}`);
  });
}

/** Every check with an issue, a line each */
function printRules(history: RuleHistoryDto): void {
  console.log(chalk.bold(`Issue history — ${history.domain}`), chalk.dim(history.audits.length > 1 ? `${history.audits.length} audits, oldest first` : 'one audit'));
  console.log();
  const last = history.audits.length - 1;
  const rows = [...history.rules].sort((a, b) => (b.share[last] ?? -1) - (a.share[last] ?? -1));
  const width = Math.max(0, ...rows.map((rule) => rule.ruleId.length));
  for (const rule of rows) {
    const checked = rule.checked[last];
    const now = checked ? `${count(rule.fail[last]! + rule.warn[last]!)} of ${count(checked)} pages` : 'not measured';
    console.log(`  ${rule.ruleId.padEnd(width)}  ${sparkline(rule.share)}  ${percent(rule.share[last]!).padStart(4)}  ${chalk.dim(now)}`);
  }
  if (rows.length === 0) console.log(chalk.dim('  No check had an issue in these audits.'));
  const notes = history.audits.flatMap((audit) => [
    ...(audit.partial ? [`${audit.auditId} was interrupted after ${counted(audit.pages, 'page')}`] : []),
    ...whyApart(audit).map((why) => `${audit.auditId}: ${why}`),
  ]);
  if (notes.length > 0) console.log(`\n${chalk.yellow(notes.map((note) => `  ${note}`).join('\n'))}`);
}

export function printHistory(history: RuleHistoryDto, options: { one: boolean }, formatDate: (date: Date, shown: readonly Date[]) => string): void {
  console.log();
  if (options.one) {
    history.rules.forEach((rule, index) => {
      if (index > 0) console.log();
      printRule(history, rule, formatDate);
    });
  } else printRules(history);
  console.log();
  const { partial, otherKind } = history.leftOut;
  if (partial + otherKind > 0) console.log(chalk.dim(`  Left out: ${[otherKind > 0 && `${otherKind} ${history.audits.at(-1)!.crawl ? 'single-page audits' : 'crawls'}`, partial > 0 && `${partial} interrupted`].filter(Boolean).join(', ')}`));
  console.log(chalk.dim(`  ${LEFT_OUT}`));
}
