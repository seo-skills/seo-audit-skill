import chalk from 'chalk';
import { diffStoredPages, listPageVersions, type DiffCell, type DiffRow, type DiffSpan, type PageDiff, type PageDocument, type StoredPageDiff } from '../diff/index.js';
import { notAPage } from '../diff/stored.js';
import { domainOf } from '../storage/domain.js';
import { getAuditsDatabase, closeAuditsDatabase } from '../storage/index.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { findSite, openedInstead } from '../storage/site.js';
import { nearUrls } from './links.js';
import { emitCommandError } from './machine-error.js';

export interface DiffOptions {
  /** Compare the HTML source instead of the visible text */
  html: boolean;
  /** Show what a build or a request changes too */
  raw: boolean;
  /** Mark headings, lists, links and images, and show changed link targets and heading levels. Default false. */
  rich?: boolean;
  /** Compare the browser-rendered DOM */
  rendered: boolean;
  json: boolean;
  context: number;
}

/**
 * What changed on one page between two stored audits.
 *
 * With no audit given, the last two that have the page; with one, that one
 * against the last.
 */
export async function runDiff(typed: string, before: string | undefined, after: string | undefined, options: DiffOptions): Promise<void> {
  const failed = (code: string, message: string, hint?: string, details?: Record<string, unknown>) =>
    emitCommandError({ json: options.json, code, message, ...(hint && { hint }), ...(details && { details }), exitCode: 2 });
  try {
    const db = getAuditsDatabase();
    for (const id of [before, after]) {
      if (id !== undefined && !db.getAudit(id)) {
        return failed('audit-not-found', `No stored audit ${id}.`, 'List them: seomator report --list');
      }
    }
    const document: PageDocument = options.rendered ? 'rendered' : 'source';
    const url = storedAddress(db, typed, document);
    let [older, newer] = [before, after];
    newer ??= listPageVersions(db, url, document).find((one) => one.status === 'completed' && one.auditId !== before)?.auditId;
    if (newer === undefined) {
      return failed(
        'no-html',
        `No ${before === undefined ? '' : 'other '}stored audit has the ${options.rendered ? 'rendered DOM' : 'HTML'} of ${url}.`,
        'Audits store it by default ([storage] save_html). An address must be written as it was crawled: seomator db html <audit> lists them.'
      );
    }
    // Given the last audit alone, there is nothing after it: show what it changed
    if (older !== undefined && after === undefined && db.getAudit(older)!.startedAt > db.getAudit(newer)!.startedAt) [older, newer] = [newer, older];
    const result = diffStoredPages(db, {
      url,
      auditId: newer,
      ...(older !== undefined && { against: older }),
      document,
      view: options.html ? 'html' : 'text',
      raw: options.raw,
      rich: options.rich === true,
      context: options.context,
      maxRows: 0,
    })!;
    // The site's last audit may have no HTML of a page that went away: said, or the two before it read as the last word
    const latest = after === undefined ? db.getLatestAudit(domainOf(url)) : null;
    const since = latest && latest.auditId !== result.after.auditId && latest.auditId !== result.before?.auditId ? notAPage(db, latest, url) : null;
    if (since && result.diff) result.diff.notice = [result.diff.notice, since].filter(Boolean).join(' ');
    if (!result.diff) return failed('no-html', result.unavailable!, undefined, { before: result.before, after: result.after });
    console.log(options.json ? JSON.stringify(result, null, 2) : render(result, result.diff));
  } finally {
    closeAuditsDatabase();
  }
}

/** The address as an audit has it, found as `seomator links` finds a page: with or without `www.`, under either scheme, on the site's port */
function storedAddress(db: AuditsDatabase, typed: string, document: PageDocument): string {
  const known = (url: string) => listPageVersions(db, url, document).length > 0;
  if (known(typed)) return typed;
  const site = findSite(db, typed);
  const audit = db.getLatestAudit(site.domain);
  const near = audit && nearUrls(typed, audit).find(known);
  if (!near) return typed;
  console.error(chalk.dim(openedInstead(site) ?? `No audit has the HTML of ${printable(typed)}. This is ${printable(near)}.`));
  return near;
}

/** Page content is untrusted: a control character in it must not reach the terminal */
const printable = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '\ufffd').replace(/\s*\n\s*/g, ' ');

function render(result: StoredPageDiff, diff: PageDiff): string {
  const { summary, noise } = diff;
  const when = (iso: string) => new Date(iso).toLocaleString();
  const lines = [
    chalk.bold(printable(result.url)),
    chalk.red(`--- ${result.before!.auditId}  ${when(result.before!.startedAt)}`),
    chalk.green(`+++ ${result.after.auditId}  ${when(result.after.startedAt)}`),
    '',
  ];
  let first = true;
  for (const hunk of diff.hunks) {
    if (hunk.skipped > 0 || !first) lines.push(chalk.dim(`@@ ${hunk.skipped} unchanged ${hunk.skipped === 1 ? 'line' : 'lines'}`));
    first = false;
    lines.push(...hunk.rows.flatMap(renderRow));
  }
  if (diff.hunks.length > 0) lines.push('');
  lines.push(
    diff.changed
      ? `${summary.changed} changed, ${summary.added} added, ${summary.removed} removed, ${summary.unchanged} unchanged ${diff.view === 'text' ? 'blocks of text' : 'lines of HTML'}`
      : diff.identical
        ? 'The page is the same, byte for byte.'
        : 'No change.'
  );
  if (noise.hidden > 0) {
    const unit = diff.view === 'text' ? 'block' : 'line';
    const kinds = Object.entries(noise.kinds).map(([kind, count]) => `${kind} ${count}`);
    lines.push(chalk.dim(`${noise.differences} ${noise.differences === 1 ? 'difference' : 'differences'} in ${noise.hidden} ${noise.hidden === 1 ? unit : `${unit}s`} ${noise.differences === 1 ? 'is' : 'are'} only what a build or a request changes (${kinds.join(', ')}); --raw shows ${noise.differences === 1 ? 'it' : 'them'}.`));
  }
  if (diff.notShown > 0) {
    lines.push(chalk.dim(`${diff.notShown} ${diff.notShown === 1 ? 'block has' : 'blocks have'} the same words but another link target or heading level; --rich shows ${diff.notShown === 1 ? 'it' : 'them'}.`));
  }
  if (diff.notice) lines.push(chalk.yellow(diff.notice));
  return lines.join('\n');
}

/** With `--rich`: the mark a block carries in Markdown, and its place in a list */
function blockMark({ tag, block }: DiffCell): string {
  if (!block) return tag ? `${tag}: ` : '';
  const { kind, level, list } = block;
  const indent = list ? '  '.repeat(list.depth - 1) + (list.first ? (list.number !== undefined ? `${list.number}. ` : '- ') : '  ') : '';
  const own = kind === 'heading' ? `${'#'.repeat(level!)} ` : kind === 'quote' ? '> ' : kind === 'image' ? '[image] ' : kind === 'table-cell' ? '| ' : '';
  return indent + own;
}

function renderRow(row: DiffRow): string[] {
  const line = (sign: string, cell: DiffCell, paint: (text: string) => string) => {
    const label = `${sign}${String(cell.line).padStart(5)}  ${blockMark(cell)}`;
    const runs: DiffSpan[] = cell.spans ?? cell.parts?.map(({ text, changed }) => ({ text, ...(changed && { changed }) })) ?? [{ text: cell.text }];
    const text = runs
      .map((run, i) => {
        const words = paint(run.changed ? chalk.underline(printable(run.text)) : printable(run.text));
        // Unchanged rows stay short: a target is named where something changed, once, at the link's end
        const next = runs[i + 1];
        if (row.type === 'same' || run.href === undefined || (next?.href === run.href && next.hrefChanged === run.hrefChanged)) return words;
        const target = printable(run.href);
        return words + paint(` <${run.hrefChanged ? chalk.underline(target) : target}>`);
      })
      .join('');
    return paint(label) + text;
  };
  if (row.type === 'same') return [line(' ', row.after!, chalk.dim)];
  return [...(row.before ? [line('-', row.before, chalk.red)] : []), ...(row.after ? [line('+', row.after, chalk.green)] : [])];
}
