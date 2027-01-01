import chalk from 'chalk';
import { emitCommandError } from './machine-error.js';
import { createTable } from './table.js';
import {
  listReports,
  loadReport,
  getAuditsDatabase,
  closeAuditsDatabase,
} from '../storage/index.js';
import { getPageFindings } from '../dashboard/page-findings.js';
import { getPagesOverview } from '../dashboard/pages.js';
import { getAuditDetail, listAudits } from '../dashboard/queries.js';
import { fullJson, summaryDocument } from '../dashboard/audit-json.js';
import { renderHtmlReport, renderLlmError, renderLlmReport, renderMarkdownReport, renderTerminalReport, outputJsonReport } from '../reporters/index.js';
import { streamJson } from '../reporters/json.js';
import { pageReport, renderPageLlm, renderPageMarkdown, renderPageTerminal } from '../reporters/page-report.js';
import { urlHost } from '../storage/audits-db/page-explorer.js';
import { stripUserinfo } from '../crawler/url-filter.js';
import { writeOutput } from '../shared/write-file.js';
import { findSite, openedInstead, otherPorts, wwwSister } from '../storage/site.js';
import type { AuditDetail } from '../dashboard/contract.js';
import type { StoredAuditResult } from '../types.js';

/** `table` is the terminal report; the others are documents, the same ones `audit --format` writes */
export const REPORT_FORMATS = ['table', 'json', 'markdown', 'html', 'llm'] as const;
type ReportFormat = (typeof REPORT_FORMATS)[number];

const RENDER = { markdown: renderMarkdownReport, html: renderHtmlReport, llm: renderLlmReport } as const;

export interface ReportOptions {
  list: boolean;
  project?: string;
  since?: string;
  format: ReportFormat;
  /** With `json`: every finding of the audit, not one entry per check */
  allFindings?: boolean;
  /** Everything found on this page, not the report of the whole audit */
  url?: string;
  /** Write one audit's document to this file */
  output?: string;
}

/** A page as somebody types it: a path of the audited site, or an address without its scheme */
function pageAddress(asked: string, startUrl: string): string {
  if (asked.includes('://')) return asked;
  try {
    return asked.startsWith('/') ? new URL(asked, startUrl).href : new URL(`${new URL(startUrl).protocol}//${asked}`).href;
  } catch {
    return asked;
  }
}

/** The address with its host put through `change`; as it was when it is not a URL */
function withHost(address: string, change: (host: string) => string): string {
  if (!URL.canParse(address)) return address;
  const url = new URL(address);
  url.host = change(url.host);
  return url.href;
}

/** Local wall-clock rendering, the same as `compare` and the reports */
function formatLocal(iso: string): string {
  return new Date(iso).toLocaleString();
}

/**
 * View stored audits.
 *
 * Reads the audits database first, which is where every run has been stored
 * since 3.4.0. The per-project JSON store under `.seomator/reports/` is still
 * consulted so reports written by older versions, or with `--json-report`,
 * stay reachable.
 */
export async function runReport(query: string | undefined, options: ReportOptions): Promise<void> {
  const baseDir = process.cwd();
  const { format, output } = options;
  const failed = (code: string, message: string, hint: string): void => {
    // An agent that asked for the LLM report reads stdout, and nothing there looks like an audit without findings
    if (format === 'llm') console.log(renderLlmError({ url: query ?? '', code, message, hint }));
    emitCommandError({ json: format === 'json', code, message, hint, exitCode: 2 });
  };
  /** Hand over one audit's report in the format asked for */
  const print = (result: StoredAuditResult, json: () => Iterable<string> | object): void => {
    if (format === 'table') {
      renderTerminalReport(result);
      return;
    }
    if (format === 'json') {
      const document = json();
      if (!(Symbol.iterator in document)) {
        if (!output) return outputJsonReport(document);
        const pieces: string[] = [];
        streamJson(document, (piece) => pieces.push(piece));
        return write([...pieces, '\n']);
      }
      return write(document);
    }
    const text = RENDER[format](result);
    if (output) write([text, '\n']);
    else console.log(text);
  };
  /** Everything the audit has on one page */
  const printPage = (db: ReturnType<typeof getAuditsDatabase>, detail: AuditDetail, asked: string): void => {
    const { auditId, startUrl, domain, status } = detail.audit;
    const address = pageAddress(asked, startUrl);
    // `www.` typed before a site that is audited without it, or the other way round, names the same page
    const sister = withHost(address, (host) => (wwwSister(host) === domain ? domain : host));
    const found = getPageFindings(db, detail, address) ?? getPageFindings(db, detail, sister);
    if (!found) {
      const host = urlHost(address);
      const hosts = [domain, wwwSister(domain), urlHost(startUrl), ...(getPagesOverview(db, auditId)?.hosts ?? []).map((one) => one.host)];
      if (host && !hosts.includes(host)) {
        const known = db.getAuditedDomains().includes(host);
        return failed(
          'other-site',
          `${stripUserinfo(address)} is on ${host}, and audit ${auditId} is of ${domain}.`,
          known ? `Ask that site's latest audit: seomator report ${host} with the same --url.` : `Name a page of ${domain}. There is no stored audit of ${host}.`
        );
      }
      const unfinished = status === 'completed' ? '' : ` It is ${status}, and has only the pages it got to.`;
      return failed('page-not-found', `Audit ${auditId} has no page ${stripUserinfo(address)}, so nothing is known about it.${unfinished}`, `Find its address as the audit has it: seomator pages ${auditId} --search TEXT`);
    }
    const report = pageReport(detail, found);
    const { origin } = detail.result;
    if (format === 'json') {
      const pieces: string[] = [];
      streamJson(report, (piece) => pieces.push(piece));
      return write([...pieces, '\n']);
    }
    const text = format === 'llm' ? renderPageLlm(report, found, origin) : format === 'markdown' ? renderPageMarkdown(report, found, origin) : renderPageTerminal(report, found);
    if (output) write([text, '\n']);
    else console.log(text);
  };
  const write = (pieces: Iterable<string>): void => {
    if (!output) {
      for (const piece of pieces) process.stdout.write(piece);
      return;
    }
    writeOutput(output, pieces);
    console.error(`Wrote ${output}`);
  };

  try {
    if (options.list || !query) {
      if (options.url !== undefined) return failed('invalid-option', '--url needs the audit to read the page from.', 'Name an audit id, or a site for its latest audit: seomator report example.com --url https://example.com/pricing');
      const single = output ? '-o' : format !== 'table' && format !== 'json' ? `--format ${format}` : null;
      if (single) return failed('invalid-option', `${single} needs one audit.`, 'Name an audit id, or a site for its latest audit: seomator report example.com --format llm. List them: seomator report --list');
    } else if (output && format === 'table') {
      return failed('invalid-option', '-o needs a document to write.', `Add --format ${REPORT_FORMATS.slice(1).join(', ')}.`);
    }

    if (options.url !== undefined && (options.allFindings || format === 'html')) {
      return failed('invalid-option', options.allFindings ? '--url and --all-findings do not go together: --url has every finding of its page.' : '--url has no HTML report.', 'Use --url with --format table, json, markdown or llm.');
    }

    if (options.allFindings && (options.format !== 'json' || options.list || !query)) {
      emitCommandError({
        json: options.format === 'json',
        code: 'invalid-option',
        message: '--all-findings needs one audit and --format json.',
        hint: 'Run: seomator report <audit id> --format json --all-findings',
        exitCode: 2,
      });
      return;
    }

    if (options.list || !query) {
      const since = options.since ? new Date(options.since) : undefined;
      if (since && Number.isNaN(since.getTime())) {
        emitCommandError({
          json: options.format === 'json',
          code: 'invalid-option',
          message: `--since must be a date, not "${options.since}".`,
          hint: 'Write it as 2026-12-31.',
          exitCode: 2,
        });
        return;
      }
      const db = getAuditsDatabase();
      const audits = listAudits(db, {
        ...(options.project && { projectName: options.project }),
        ...(since && { since }),
        status: 'all',
        limit: 100,
      });

      if (audits.length > 0) {
        if (options.format === 'json') {
          console.log(JSON.stringify(audits, null, 2));
          return;
        }

        const unfinished = audits.some((audit) => audit.status !== 'completed');
        const table = createTable({
          head: ['ID', 'URL', 'Project', 'Score', 'Pages', 'Date'],
          colWidths: [20, 40, 15, unfinished ? 13 : 8, 7, 25],
        });
        for (const audit of audits) {
          const score = audit.overallScore;
          table.push([
            audit.auditId,
            audit.startUrl.slice(0, 38),
            audit.projectName || '-',
            // Part of a site has no score to set beside a whole one's
            audit.status !== 'completed' ? chalk.yellow(audit.status) : score === null ? chalk.yellow('–') : (score >= 70 ? chalk.green : chalk.red)(String(score)),
            String(audit.pagesAudited),
            formatLocal(audit.startedAt),
          ]);
        }
        console.log(table.toString());
        return;
      }

      // Nothing in the database: fall back to the legacy JSON store
      const reports = listReports(baseDir, { project: options.project, since });
      if (reports.length === 0) {
        // An empty result is not an error, so this stays exit 0 — but under
        // `--format json` it has to be an empty array, not a sentence. It used
        // to print prose on stdout and exit 0, so an agent's parse failed
        // while the exit code said everything was fine.
        if (options.format === 'json') {
          console.log('[]');
          return;
        }
        // And it is only "nothing stored" when nothing was filtered out.
        const filtered = options.project !== undefined || since !== undefined;
        console.log(
          chalk.yellow(
            filtered
              ? 'No audits match that filter.'
              : 'No audits stored yet. Run `seomator audit <url>` to create one.'
          )
        );
        return;
      }

      if (options.format === 'json') {
        console.log(JSON.stringify(reports, null, 2));
        return;
      }

      const table = createTable({
        head: ['ID', 'URL', 'Project', 'Score', 'Date'],
        colWidths: [20, 40, 15, 8, 25],
      });
      for (const report of reports) {
        const scoreColor = report.overallScore >= 70 ? chalk.green : chalk.red;
        table.push([
          report.id,
          report.url.slice(0, 38),
          report.project || '-',
          scoreColor(report.overallScore.toString()),
          new Date(report.timestamp).toLocaleString(),
        ]);
      }
      console.log(table.toString());
      console.log(chalk.dim('  Showing legacy JSON reports. Run `seomator db migrate` to move them into the audits database.'));
      return;
    }

    // A specific audit: its id in the database, then in the JSON store, then a site's latest audit
    const db = getAuditsDatabase();
    let detail = getAuditDetail(db, query);
    const report = detail ? null : loadReport(baseDir, query);
    if (!detail && !report) {
      const site = findSite(db, query);
      const latest = db.getLatestAudit(site.domain);
      detail = latest && getAuditDetail(db, latest.auditId);
      if (!detail) {
        return failed('audit-not-found', `Audit not found: ${query}`, otherPorts(site) ?? 'Name an audit id, or a site for its latest audit. List what is stored with: seomator report --list');
      }
      const instead = openedInstead(site);
      if (instead) console.error(chalk.dim(instead));
      console.error(chalk.dim(`Audit ${detail.audit.auditId} of ${detail.audit.domain}, ${formatLocal(detail.audit.startedAt)}`));
    }
    if (detail) {
      const found = detail;
      if (options.url !== undefined) return printPage(db, found, options.url);
      print(found.result, () => (options.allFindings ? fullJson(db, found) : summaryDocument(found)));
      if (format === 'table') for (const warning of found.result.warnings ?? []) console.error(chalk.yellow(warning));
      return;
    }

    if (options.url !== undefined) return failed('no-page-data', `Report ${query} is a legacy JSON report, which is not read page by page.`, 'Move it into the audits database with: seomator db migrate');
    const { url, overallScore, categoryResults, timestamp } = report!;
    const result = { url, overallScore, categoryResults, timestamp, crawledPages: 1 };
    print(result, () => result);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).syscall && output) return failed('write-failed', `Could not write ${output}: ${(error as Error).message}`, 'Name a file in a folder that exists and can be written to.');
    throw error;
  } finally {
    closeAuditsDatabase();
  }
}
