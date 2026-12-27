import * as fs from 'node:fs';
import chalk from 'chalk';
import Table from 'cli-table3';
import { CSV_DELIMITERS, type CsvDelimiterName } from '../shared/csv.js';
import { auditsLinkingTo, linksCsv, linksToTargets, listAuditLinks, listBrokenLinks, type AuditLinksDto, type BrokenLinksDto } from '../dashboard/links.js';
import { getAuditsDatabase, closeAuditsDatabase } from '../storage/index.js';
import { findSite, otherPorts } from '../storage/site.js';
import type { HydratedAudit } from '../storage/types.js';
import type { LinkQuery, LinkRow, LinkTargetQuery } from '../storage/audits-db/links-model.js';
import { PageQueryError } from '../storage/audits-db/page-explorer-model.js';
import { emitCommandError } from './machine-error.js';
import { printable } from './pages.js';

export interface LinksOptions {
  /** Audit id, or a site for its latest audit; otherwise the latest audit of the URL's site, else the latest that links to it */
  audit?: string;
  in?: boolean;
  out?: boolean;
  /** With `in` or `out` a filter; alone, the broken links of the whole site */
  broken?: boolean;
  type?: LinkQuery['type'];
  rel?: LinkQuery['rel'];
  scope?: LinkQuery['scope'];
  check?: LinkQuery['check'];
  placement?: LinkQuery['placement'];
  status?: string;
  search?: string;
  self?: boolean;
  viaRedirects?: boolean;
  repeated?: boolean;
  sort?: string;
  limit?: number;
  offset?: number;
  format: 'table' | 'json' | 'csv' | 'tsv';
  delimiter?: CsvDelimiterName;
  output?: string;
}

const TABLE_ROWS = 50;
const TABLE_SOURCES = 3;

/** The same address with a part replaced; as it was when it is not a URL */
function withPart(url: string, part: 'protocol' | 'host', value: string): string {
  if (!URL.canParse(url)) return url;
  const parsed = new URL(url);
  parsed[part] = value;
  return parsed.href;
}

const otherScheme = (url: string): string => withPart(url, 'protocol', url.startsWith('https:') ? 'http:' : 'https:');

/** The URL as typed. Without a scheme it may be either: the audited site's own first, else https. */
function typedUrls(target: string, audit: HydratedAudit | null): string[] {
  if (target.includes('://')) return [target];
  const urls = [`https://${target}`, `http://${target}`];
  return audit?.startUrl.startsWith('http:') ? urls.reverse() : urls;
}

/**
 * What else a target may mean on an audited site: the page under the other
 * scheme, or on the site's port when it was typed without one. A site is
 * found by a name that needs neither, and so is a page of it.
 */
function nearUrls(target: string, audit: HydratedAudit): string[] {
  const either = typedUrls(target, audit).flatMap((url) => [url, otherScheme(url)]);
  const portless = either.filter((url) => URL.canParse(url) && new URL(url).port === '' && audit.domain.startsWith(`${new URL(url).hostname}:`));
  return [...either, ...portless.map((url) => withPart(url, 'host', audit.domain))];
}

/**
 * The links to or on a page of a stored audit, or a site's broken links with
 * the pages that carry them
 */
export async function runLinks(target: string | undefined, options: LinksOptions): Promise<void> {
  const json = options.format === 'json';
  const table = options.format === 'table';
  const failed = (code: string, message: string, hint?: string) => emitCommandError({ json, code, message, ...(hint && { hint }), exitCode: 2 });
  if (options.in && options.out) return failed('invalid-option', '--in and --out cannot be used together.');
  if (options.broken && options.check && options.check !== 'broken') return failed('invalid-option', `--broken and --check ${options.check} cannot be used together.`);
  const siteWide = options.broken === true && !options.in && !options.out;
  if (!target && !(siteWide && options.audit)) {
    return failed('invalid-option', 'Name a page, or a site with --broken.', 'seomator links https://example.com/page --in, or seomator links example.com --broken');
  }
  if (siteWide) {
    const unused = (['type', 'rel', 'placement', 'self', 'viaRedirects', 'repeated'] as const).find((name) => options[name]);
    if (unused) return failed('invalid-option', `--${unused === 'viaRedirects' ? 'via-redirects' : unused} is for the links of one page.`, `Add --in or --out to use it.`);
  }

  try {
    const db = getAuditsDatabase();
    const named = options.audit ?? (siteWide ? target : undefined);
    // A site is a host with its port: a name without one also finds the one site stored on another port of it
    const site = findSite(db, named ?? target!);
    let audit = (named ? db.getAudit(named) : null) ?? db.getLatestAudit(site.domain);
    const knownIn = ({ auditId }: HydratedAudit, urls: string[]) => urls.find((url) => listAuditLinks(db, auditId, url, { limit: 1 }) !== null);
    // The page's address as the audit has it
    let page = audit && !siteWide ? knownIn(audit, typedUrls(target!, audit)) : undefined;
    // A link to another site is found in the audits of the sites that carry it
    const elsewhere = page || siteWide || options.audit || options.out ? null : auditsLinkingTo(db, ...typedUrls(target!, audit));
    const [found, ...others] = elsewhere?.latest ?? [];
    if (found) {
      audit = db.getAudit(found.auditId)!;
      page = knownIn(audit, typedUrls(target!, audit));
      if (others.length > 0) console.error(chalk.dim(`Also linked from ${others.slice(0, 5).map(({ domain }) => domain).join(', ')}${others.length > 5 ? ` and ${others.length - 5} more sites` : ''}: --audit <site> shows those links.`));
    } else if (!page && !siteWide && audit) page = knownIn(audit, nearUrls(target!, audit));
    if (elsewhere && !page) {
      const { older } = elsewhere;
      if (older) {
        return failed('page-not-found', `No latest audit links to ${target}. An earlier one of ${older.domain}, from ${older.startedAt.slice(0, 10)}, does.`, `Read it: seomator links ${target} --audit ${older.auditId}`);
      }
      return failed(
        audit ? 'page-not-found' : 'audit-not-found',
        audit ? `The latest audit of ${audit.domain} neither requested ${target} nor found a link to it, and no other stored audit links to it.` : `No stored audit of "${target}", and none that links to it.`,
        (!audit && otherPorts(site)) || `Name the site whose links to search, or an audit id: seomator links ${target} --audit example.com. List them: seomator report --list`
      );
    }
    if (!audit) {
      return failed(
        'audit-not-found',
        `No stored audit ${options.audit ? `"${options.audit}"` : `of "${target}"`}.`,
        otherPorts(site) ?? `${siteWide ? '' : `Name the audit, or the site it is of: seomator links ${target} --audit example.com. `}List them: seomator report --list`
      );
    }

    const { scope, status, search, sort } = options;
    const slice = { limit: options.limit ?? (table ? TABLE_ROWS : -1), offset: options.offset ?? 0 };
    const check = options.broken ? 'broken' : options.check;
    const shared = { ...(scope && { scope }), ...(check && { check }), ...(status && { status }), ...(search && { search }), ...slice };
    const title = `${audit.domain} · ${audit.auditId}`;
    const flat = table || json ? null : CSV_DELIMITERS[options.format === 'tsv' ? 'tab' : (options.delimiter ?? 'comma')];

    let answer: AuditLinksDto | BrokenLinksDto;
    let text: () => string;
    let rows: () => Iterable<LinkRow>;
    if (siteWide) {
      const broken = listBrokenLinks(db, audit.auditId, {
        ...shared,
        ...(sort && { sort: sort as LinkTargetQuery['sort'] }),
        // A table shows the first few; the CSV reads every link by itself
        sources: table ? TABLE_SOURCES : json ? -1 : 0,
      } as LinkTargetQuery)!;
      answer = broken;
      text = () => renderBroken(broken, slice.offset, title);
      rows = () => linksToTargets(db, audit.auditId, broken.rows);
    } else {
      const { type, rel, placement, self, viaRedirects, repeated } = options;
      const links = page === undefined ? null : listAuditLinks(db, audit.auditId, page, {
        ...shared,
        direction: options.out ? 'out' : 'in',
        ...(type && { type }),
        ...(rel && { rel }),
        ...(placement && { placement }),
        ...(self && { self }),
        ...(viaRedirects && { viaRedirects }),
        ...(repeated && { repeated }),
        ...(sort && { sort: sort as LinkQuery['sort'] }),
      });
      if (!links) return failed('page-not-found', `Audit ${audit.auditId} neither requested ${target} nor found a link to it.`, `List its pages: seomator pages ${audit.auditId}. Another audit: --audit <id or site>`);
      answer = links;
      text = () => renderLinks(links, slice.offset, title);
      rows = () => links.rows;
    }

    if (flat) {
      // A file of links has no place to say that there is no list, and an empty one would say there are no links
      if (!answer.stored) return failed('links-not-stored', answer.notice!);
      if (answer.notice) console.error(chalk.yellow(answer.notice));
      write(linksCsv(rows(), flat), options.output);
    } else if (json) {
      write([`${JSON.stringify(answer, null, 2)}\n`], options.output);
    } else {
      write([`${answer.stored ? text() : `${chalk.bold(title)}\n${chalk.yellow(answer.notice!)}`}\n`], options.output);
    }
  } catch (error) {
    if (error instanceof PageQueryError) return failed('invalid-option', error.message, error.hint);
    if ((error as NodeJS.ErrnoException).syscall && options.output) return failed('write-failed', `Could not write ${options.output}: ${(error as Error).message}`);
    throw error;
  } finally {
    closeAuditsDatabase();
  }
}

function write(pieces: Iterable<string>, output: string | undefined): void {
  if (!output) {
    for (const piece of pieces) process.stdout.write(piece);
    return;
  }
  const file = fs.openSync(output, 'w');
  try {
    for (const piece of pieces) fs.writeSync(file, piece);
  } finally {
    fs.closeSync(file);
  }
  console.error(`Wrote ${output}`);
}

const WIDEST = 60;
const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;
/** The end of a URL tells pages apart */
const shortUrl = (url: string) => {
  const text = printable(url);
  return text.length <= WIDEST ? text : `…${text.slice(1 - WIDEST)}`;
};
const shortText = (text: string) => (text.length <= WIDEST ? printable(text) : `${printable(text.slice(0, WIDEST - 1))}…`);
const NONE = chalk.dim('–');

function outcome({ check, status, reason }: LinkRow['target']): string {
  if (check === 'not-checked') return chalk.dim('not checked');
  // "HTTP 404" says no more than the status does
  const why = reason && reason !== `HTTP ${status}` ? printable(reason) : '';
  const said = [status, why].filter(Boolean).join(' ');
  if (check === 'ok') return said || 'ok';
  return check === 'broken' ? chalk.red(said || 'broken') : chalk.yellow(`unverified${said ? ` (${said})` : ''}`);
}

function footer(shown: number, total: number, offset: number, what: string): string {
  return chalk.dim(
    shown < total
      ? `${offset + 1}–${offset + shown} of ${count(total, what)}. --limit and --offset move through them; --format csv has them all.`
      : count(total, what)
  );
}

function renderLinks(answer: AuditLinksDto, offset: number, title: string): string {
  const { counts, rows, total, direction } = answer;
  const incoming = direction === 'in';
  const lines = [chalk.bold(title), `Links ${incoming ? 'to' : 'on'} ${printable(answer.url)}`];
  if (answer.notice) lines.push(chalk.yellow(answer.notice));
  if (counts) {
    const parts: Array<[number, string]> = incoming
      ? [[counts.nofollow, 'nofollow']]
      : [[counts.external, 'external'], [counts.nofollow, 'nofollow'], [counts.broken, 'broken'], [counts.unverified, 'unverified'], [counts.redirected, 'redirected'], [counts.notChecked, 'not checked']];
    const more = parts.filter(([n]) => n > 0).map(([n, name]) => `${n.toLocaleString('en-US')} ${name}`);
    if (counts.self > 0) more.push(`${count(counts.self, 'link')} to itself left out (--self)`);
    lines.push(chalk.dim([`${count(counts.links, 'link')} ${incoming ? 'from' : 'to'} ${count(counts.pages, incoming ? 'page' : 'URL')}`, ...more].join(' · ')));
    // What else leads here, or from here, and is not a link
    const { canonicals, redirects, viaRedirects, repeated } = counts;
    const besides = [
      canonicals > 0 && (incoming ? `${count(canonicals, 'page')} ${canonicals === 1 ? 'names' : 'name'} it as canonical` : 'its canonical is another URL'),
      redirects > 0 && (incoming ? `${count(redirects, 'URL')} ${redirects === 1 ? 'redirects' : 'redirect'} here` : 'it redirects'),
      viaRedirects.links > 0 && `${count(viaRedirects.links, 'link')} from ${count(viaRedirects.pages, 'page')} to a URL that redirects here (--via-redirects)`,
      repeated > 0 && `${count(repeated, 'link')} read again under a URL that redirects to the linking page left out (--repeated)`,
    ].filter(Boolean);
    if (besides.length > 0) lines.push(chalk.dim(`Besides: ${besides.join(' · ')}`));
  }
  if (rows.length === 0) return [...lines, total > 0 ? `There are ${count(total, 'matching link')}, none past ${offset}.` : 'No link matches.'].join('\n');
  const table = new Table({
    head: [incoming ? 'Source' : 'Target', 'Status', 'Anchor', 'Type', 'Rel', 'Redirects to'],
    style: { head: ['bold'], border: ['dim'], compact: true },
  });
  for (const { source, target, anchor, type, nofollow, sponsored, ugc } of rows) {
    const { redirectsTo } = incoming ? source : target;
    table.push([
      shortUrl(incoming ? source.url : target.url),
      incoming ? String(source.status ?? NONE) : outcome(target),
      anchor ? shortText(anchor) : NONE,
      type,
      [nofollow && 'nofollow', sponsored && 'sponsored', ugc && 'ugc'].filter(Boolean).join(' ') || NONE,
      redirectsTo ? shortUrl(redirectsTo) : NONE,
    ]);
  }
  return [...lines, table.toString(), footer(rows.length, total, offset, 'link')].join('\n');
}

function renderBroken({ notice, rows, total, links }: BrokenLinksDto, offset: number, title: string): string {
  const lines = [chalk.bold(title)];
  if (notice) lines.push(chalk.yellow(notice));
  if (rows.length === 0) return [...lines, total > 0 ? `There are ${count(total, 'matching URL')}, none past ${offset}.` : 'No broken link was found.'].join('\n');
  lines.push(`${count(total, 'broken URL')}, ${count(links, 'link')} to them`);
  for (const { target, pages, links: own, canonicals, redirects, carriers, sources } of rows) {
    const named = [canonicals > 0 && `the canonical of ${count(canonicals, 'page')}`, redirects > 0 && `where ${count(redirects, 'URL')} ${redirects === 1 ? 'redirects' : 'redirect'}`].filter(Boolean);
    lines.push('', `${outcome(target)}  ${printable(target.url)}`, chalk.dim(`  ${[`${count(own, 'link')} on ${count(pages, 'page')}`, ...named].join(' · ')}`));
    for (const { url, anchor, type } of sources) {
      const what = type === 'canonical' || type === 'redirect' ? `(${type})` : anchor ? `"${shortText(anchor)}"` : '';
      lines.push(`  ${printable(url)}${what ? chalk.dim(`  ${what}`) : ''}`);
    }
    if (carriers > sources.length) lines.push(chalk.dim(`  and ${count(carriers - sources.length, 'more page')}`));
  }
  return [...lines, '', footer(rows.length, total, offset, 'URL')].join('\n');
}
