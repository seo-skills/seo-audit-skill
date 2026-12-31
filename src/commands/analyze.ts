import chalk from 'chalk';
import { Auditor } from '../audit/auditor.js';
import { loadConfig } from '../config/index.js';
import * as fs from 'fs';
import {
  openCrawl,
  openLatestCrawl,
  isCrawlFile,
  getCrawlsDir,
  saveReport,
  createReport,
  saveAuditToDatabase,
  getAuditsDbPath,
  type OpenedCrawl,
  type StoredCrawl,
  type StoredPage,
} from '../storage/index.js';
import { withFixFirst } from '../reporters/fix-first.js';
import { savedLine } from '../reporters/next-steps.js';
import { factsOfRun } from './run-origin.js';
import { resolvePersistence, SAVE_DEPRECATION_NOTICE } from './persistence.js';
import { ProgressReporter, renderTerminalReport, outputJsonReport } from '../reporters/index.js';
import { buildAuditResult } from '../scoring/scoring.js';
import { loadAllRules } from '../rules/loader.js';
import { createAuditContext, startPageProblem, type CrawledPage } from '../crawler/index.js';
import type { AuditContext } from '../types.js';
import { crawlWarnings } from './audit.js';
import { emitCommandError } from './machine-error.js';
import { SCORING_VERSION } from '../scoring/scoring.js';
import { applyScoreCaps, readPageFacts, siteCaps } from '../scoring/score-caps.js';
import { parkPage } from '../crawler/park.js';
import { isHtmlAnswer } from '../crawler/html-answer.js';
import { NOT_HTML_SAMPLE, notHtmlAnswers } from '../crawler/crawler.js';
import { assertRunnableConfig, configFileWarnings, externalLinksOptions } from './run-config.js';
import { applyRuleOverrides } from '../rules/overrides.js';
import { describeSkippedGates, evaluateGate } from '../scoring/gate.js';
import { classifyError } from '../shared/classify-error.js';
import type { SeomatorConfig } from '../config/schema.js';
import { parseHtml } from '../pages/parse-html.js';

export interface AnalyzeOptions {
  categories?: string[];
  latest: boolean;
  /** Store the analysis in the history database. True unless `--no-save`. */
  save: boolean;
  /** True only when the user typed the deprecated `--save` flag */
  saveExplicit?: boolean;
  /** Also write the legacy JSON report under .seomator/reports/ */
  jsonReport?: boolean;
  /** List passing checks page by page in the JSON report; otherwise `output.include_passed` */
  includePassed?: boolean;
  json: boolean;
  verbose: boolean;
  /** Analyze a staging crawl: waive the noindex cap */
  staging?: boolean;
  /** Config file path; otherwise seomator.toml is searched for */
  config?: string;
  /** Exit 1 below this score; overrides `[ci] fail_under` */
  failUnder?: number;
  /** Exit 1 when the crawl measured less than this percent; overrides `[ci] min_coverage` */
  minCoverage?: number;
}

/**
 * Create an AuditContext from a stored page.
 *
 * Delegates to the crawler's own `createAuditContext` so replayed pages get
 * exactly the same extraction as a live fetch — including `invalidLinks`,
 * `specialLinks`, `figures`, `inlineSvgs` and `pictureElements`, which rules
 * dereference without guarding.
 */
function createContextFromStoredPage(page: StoredPage): AuditContext {
  const $ = parseHtml(page.html);

  return createAuditContext(
    page.url,
    {
      html: page.html,
      $,
      headers: page.headers,
      statusCode: page.status,
      responseTime: page.loadTime,
    },
    page.cwv || {}
  );
}

/**
 * How much of the site the stored crawl measured, counted as `audit --crawl`
 * counts it. A crawl stored before 9.0 knows how many pages failed, and not
 * how many it never fetched.
 */
function crawlCounts(stats: StoredCrawl['stats'], judged: CrawledPage[]) {
  const { errorCount = 0, rateLimited = 0, notFetched = 0 } = stats;
  const measured = judged.filter((page) => !page.error).length;
  return {
    attempted: judged.length + errorCount + notFetched,
    measured,
    rateLimited,
    failed: errorCount - rateLimited + judged.length - measured,
    notFetched,
  };
}

/**
 * Explain the one cause of "crawl not found" that the user cannot guess.
 *
 * `db migrate` used to rename `.seomator/crawls` to `.seomator/crawls.bak`,
 * and `analyze` only ever reads JSON: nothing reads a crawl back out of
 * `project.db`. So the migration `db stats` recommended made every stored
 * crawl unreachable, and said nothing about it. `db restore` puts them back,
 * which is not a connection anyone would make from "Crawl not found".
 */
function reportArchivedCrawls(baseDir: string): void {
  const archived = `${getCrawlsDir(baseDir)}.bak`;
  if (!fs.existsSync(archived)) return;

  const count = fs.readdirSync(archived).filter(isCrawlFile).length;
  if (count === 0) return;

  console.error();
  console.error(
    chalk.yellow(
      `${count} crawl${count === 1 ? '' : 's'} sitting in ${archived}, moved there by a past ` +
        '`db migrate`.'
    )
  );
  console.error(chalk.yellow('Run `seomator db restore` to put them back where analyze reads.'));
}

/**
 * Say which crawl is being analysed, on stderr.
 *
 * stdout carries the document — the JSON payload under `--json`, the terminal
 * report otherwise — and stderr carries status, the same split `audit` uses.
 * These four lines were plain `console.log` with no `--json` guard, so
 * `analyze <id> --json` printed "Analyzing crawl..." in front of the payload
 * and an agent's `JSON.parse` failed on the first character.
 *
 * Writing status to stderr removes the guard instead of adding a fourth one
 * next to the three that were already there and still missed these.
 */
export function announceAnalysis(crawl: Pick<StoredCrawl, 'id' | 'url'> & { pages: { length: number } }): void {
  console.error(chalk.blue('Analyzing crawl...'));
  console.error(`  Crawl ID: ${crawl.id}`);
  console.error(`  URL: ${crawl.url}`);
  console.error(`  Pages: ${crawl.pages.length}`);
  console.error();
}

export async function runAnalyze(crawlId: string | undefined, options: AnalyzeOptions): Promise<void> {
  const baseDir = process.cwd();

  // Loaded inside the error handling, so a bad config reaches the same
  // code, message and exit 2 as every other failure instead of a stack trace.
  let config: SeomatorConfig;
  let configWarnings: string[];
  try {
    await loadAllRules();
    const loaded = loadConfig(baseDir, {}, options.config);
    configWarnings = [
      ...assertRunnableConfig(loaded.config, loaded.configPath, { categories: options.categories ?? [] }),
      ...configFileWarnings(loaded),
    ];
    config = loaded.config;
  } catch (error) {
    const audited = classifyError(error);
    emitCommandError({
      json: options.json === true,
      code: audited.code,
      message: audited.message,
      ...(audited.hint && { hint: audited.hint }),
      ...(audited.details && { details: audited.details }),
      exitCode: 2,
    });
    return;
  }
  const failUnder = options.failUnder ?? config.ci.fail_under;
  const minCoverage = options.minCoverage ?? config.ci.min_coverage;
  for (const warning of configWarnings) {
    console.error(chalk.yellow(`Config warning: ${warning}`));
  }

  const persistence = resolvePersistence({
    save: options.save,
    saveExplicit: options.saveExplicit ?? false,
    jsonReport: options.jsonReport ?? false,
    configSave: config.output.save,
  });
  if (persistence.deprecatedSaveFlag) {
    console.error(chalk.yellow(`  ${SAVE_DEPRECATION_NOTICE}`));
  }

  // Open the crawl. Its pages are read one at a time further down
  let crawl: OpenedCrawl | null = null;

  if (options.latest || !crawlId) {
    // A stored crawl that cannot be read is passed over, and said on
    // stderr, beside the id of the crawl analysed instead
    crawl = openLatestCrawl(baseDir, ({ reason }) => {
      console.error(chalk.yellow(`Skipped a stored crawl that cannot be read: ${reason}`));
    });
    if (!crawl) {
      emitCommandError({
        json: options.json === true,
        code: 'no-crawls',
        message: 'No crawls found.',
        hint: 'Run `seomator crawl <url>` first.',
        exitCode: 2,
      });
      reportArchivedCrawls(baseDir);
      return;
    }
  } else {
    crawl = openCrawl(baseDir, crawlId);
    if (!crawl) {
      emitCommandError({
        json: options.json === true,
        code: 'crawl-not-found',
        message: `Crawl not found: ${crawlId}`,
        hint: 'List stored crawls with: seomator analyze (no id) or check .seomator/crawls/',
        exitCode: 2,
      });
      reportArchivedCrawls(baseDir);
      return;
    }
  }

  announceAnalysis({ id: crawl.id, url: crawl.url, pages: { length: crawl.pageCount } });

  const progress = new ProgressReporter({
    json: options.json,
    crawl: true,
    verbose: options.verbose,
  });

  const auditor = new Auditor({
    categories: options.categories,
    // `analyze` reads the same seomator.toml as `audit`, so a rule filter
    // applies to both. Analysing a stored crawl under different rules than the
    // audit that would have produced it is not a difference anyone asked for.
    enableRules: config.rules.enable,
    disableRules: config.rules.disable,
    ruleOptions: config.rule_options,
    externalLinks: externalLinksOptions(config),
    custom: config.custom,
    includePassed: options.includePassed || config.output.include_passed === true,
    measureCwv: false, // CWV already measured during crawl
    keepLinks: persistence.database,
    onCategoryStart: (id, name) => progress.onCategoryStart(id, name),
    onCategoryComplete: (id, name, result) => progress.onCategoryComplete(id, name, result),
    onRuleComplete: (id, name, result) => progress.onRuleComplete(id, name, result),
    onPageComplete: (url, pageNumber, totalPages) =>
      progress.onPageComplete(url, pageNumber, totalPages),
  });

  try {
    progress.start();

    if (crawl.pageCount === 0) {
      emitCommandError({
        json: options.json === true,
        code: 'empty-crawl',
        message: 'No pages in crawl data.',
        hint: 'Re-run the crawl: seomator crawl <url>',
        exitCode: 2,
      });
      return;
    }

    // analyze runs in crawl mode, so per-category lines are suppressed. Without
    // this the command sat silent through a multi-page analysis.
    progress.startAnalysisProgress(crawl.pageCount);

    // Read page by page, each kept gzipped until scoring reads it, so a large
    // crawl holds neither every page's HTML nor its parsed document at once
    const crawledAt = Date.parse(crawl.timestamp);
    const pages: CrawledPage[] = [];
    for (const page of crawl.pages()) {
      try {
        // Dates are judged against the time of the crawl, not of the replay
        const context = createContextFromStoredPage(page);
        if (Number.isFinite(crawledAt)) context.now = crawledAt;
        const { statusCode } = context;
        const isFile = pages.length > 0 && statusCode >= 200 && statusCode < 300 && !isHtmlAnswer(context.headers['content-type'], context.html);
        parkPage(context);
        pages.push({ url: page.url, context, ...(isFile && { notHtml: true }) });
      } catch (error) {
        pages.push({
          url: page.url,
          context: null as unknown as AuditContext,
          error: error instanceof Error ? error.message : 'Failed to rebuild page context',
        });
      }
    }

    // A crawl an earlier version stored may start at an error page: it is
    // refused as `audit` refuses one, never scored
    const first = pages[0];
    const problem = first && !first.error ? startPageProblem(first.url, first.context) : null;
    if (problem) throw problem;

    // Score every stored page, not just the first
    const categoryResults = await auditor.auditPages(pages);

    // A file the crawl stored is listed, and is no page of the audit
    const files = pages.filter((page) => page.notHtml);
    const judged = pages.filter((page) => !page.notHtml);

    // Build final result
    const timestamp = new Date().toISOString();
    const built = buildAuditResult(
      crawl.url,
      categoryResults,
      auditor.getCategoriesToAudit(),
      timestamp,
      judged.length,
      undefined,
      undefined,
      {
        pages: judged.map((p) => p.url),
        detail: 'per-page',
        ...crawlCounts(crawl.stats, judged),
        ...(files.length > 0 && { notHtml: files.length, notHtmlSample: notHtmlAnswers(files.slice(0, NOT_HTML_SAMPLE)) }),
      }
    );
    built.pageMetrics = auditor.getPageMetrics();
    const externalLinks = auditor.getExternalLinksReport();
    if (externalLinks) built.extras = { ...built.extras, externalLinks };
    const custom = auditor.getCustomResults();
    if (custom) built.extras = { ...built.extras, custom };

    // Capped like `audit --crawl` when search engines cannot index the start
    // page. That is the first stored page: the crawler records the entry
    // before it queues a single link, and `crawl` stores depth 0 for every
    // page, so depth cannot say. robots.txt is not stored with a crawl, so a
    // replay caps on noindex only. Reading it parses the parked start page
    // once more.
    const start = pages[0];
    const result =
      start && !start.error
        ? applyScoreCaps(built, siteCaps(readPageFacts(start.context), start.url, { staging: options.staging }))
        : built;

    progress.stop();

    applyRuleOverrides(result, config.rules.override);
    result.gate = evaluateGate(result, { failUnder, overrides: config.rules.override, minCoverage, unmeasured: config.ci.unmeasured });

    const gaps = crawlWarnings(result, minCoverage);
    for (const warning of gaps) console.error(chalk.yellow(warning));
    if (configWarnings.length + gaps.length > 0) result.warnings = [...(result.warnings ?? []), ...configWarnings, ...gaps];

    if (persistence.legacyJson) {
      const report = createReport(
        crawl.id,
        crawl.url,
        crawl.project,
        config,
        result.overallScore,
        result.categoryResults
      );
      saveReport(baseDir, report);
      console.error(chalk.green(`Report saved: ${report.id}`));
    }

    Object.assign(result, factsOfRun());
    if (persistence.database) {
      try {
        const saved = saveAuditToDatabase(result, {
          pages: auditor.getPageRecords(),
          links: auditor.getPageLinks(),
          files: auditor.getPageFiles(),
          projectName: crawl.project || config.project.name || 'default',
          config,
          source: 'cli',
          run: {
            crawl: true,
            maxPages: pages.length,
            concurrency: config.crawler.concurrency,
            measureCwv: false,
            mobile: false,
            simulateInteraction: false,
            categories: options.categories ?? [],
            scoringVersion: SCORING_VERSION,
            ...(auditor.getRunRuleOptions() && { ruleOptions: auditor.getRunRuleOptions() }),
            // analyze applies rules.enable/disable too, so the run has to carry
            // them or `compare` reads a filtered analysis as like-for-like.
            enableRules: config.rules.enable,
            disableRules: config.rules.disable,
            ...(options.staging && { staging: true }),
            timeout: config.crawler.timeout_ms,
          },
        });
        const { origin } = Object.assign(result, factsOfRun(saved));
        console.error(chalk.dim(`  ${savedLine(origin)}`));
      } catch (error) {
        console.error(
          chalk.yellow(`  Could not store this analysis in ${getAuditsDbPath()}:`),
          error instanceof Error ? error.message : 'unknown error'
        );
      }
    }

    // Output results
    if (options.json) {
      outputJsonReport(withFixFirst(result));
    } else {
      renderTerminalReport(result);
    }

    // Set the code rather than exiting, so a large --json payload on stdout is
    // not truncated at the pipe buffer. See the note in commands/audit.ts.
    process.exitCode = result.gate.exitCode;
    // A gated rule this run did not ask to read passes, but is named
    for (const line of describeSkippedGates(result.gate)) console.error(chalk.yellow(line));
    if (result.gate.reason) {
      console.error(chalk.red(`Exit 1: ${result.gate.reason}`));
    }
  } catch (error) {
    progress.stop();
    if (options.json) {
      const { code, message, hint } = classifyError(error);
      emitCommandError({ json: true, code, message, ...(hint && { hint }), exitCode: 2 });
      return;
    }
    console.error(chalk.red('Analysis failed:'), error instanceof Error ? error.message : 'Unknown error');
    process.exitCode = 2;
  }
}
