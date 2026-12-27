import chalk from 'chalk';
import { emitCommandError } from './machine-error.js';
import { createTable } from './table.js';
import {
  listReports,
  loadReport,
  getAuditsDatabase,
  closeAuditsDatabase,
} from '../storage/index.js';
import { getAuditDetail, listAudits } from '../dashboard/queries.js';
import { fullJson, summaryDocument } from '../dashboard/audit-json.js';
import { renderTerminalReport, outputJsonReport } from '../reporters/index.js';

export interface ReportOptions {
  list: boolean;
  project?: string;
  since?: string;
  format: 'table' | 'json';
  /** With `json`: every finding of the audit, not one entry per check */
  allFindings?: boolean;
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

  try {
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

    // A specific audit: database first, JSON store second
    const db = getAuditsDatabase();
    const detail = getAuditDetail(db, query);
    if (detail) {
      if (options.allFindings) {
        for (const chunk of fullJson(db, detail)) process.stdout.write(chunk);
      } else if (options.format === 'json') {
        outputJsonReport(summaryDocument(detail));
      } else {
        renderTerminalReport(detail.result);
        for (const warning of detail.result.warnings ?? []) console.error(chalk.yellow(warning));
      }
      return;
    }

    const report = loadReport(baseDir, query);
    if (!report) {
      emitCommandError({
        json: options.format === 'json',
        code: 'audit-not-found',
        message: `Audit not found: ${query}`,
        hint: 'List what is stored with: seomator report --list',
        exitCode: 2,
      });
      return;
    }

    if (options.format === 'json') {
      outputJsonReport({
        url: report.url,
        overallScore: report.overallScore,
        categoryResults: report.categoryResults,
        timestamp: report.timestamp,
        crawledPages: 1,
      });
    } else {
      renderTerminalReport({
        url: report.url,
        overallScore: report.overallScore,
        categoryResults: report.categoryResults,
        timestamp: report.timestamp,
        crawledPages: 1,
      });
    }
  } finally {
    closeAuditsDatabase();
  }
}
