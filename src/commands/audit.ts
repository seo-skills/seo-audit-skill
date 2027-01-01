import chalk from 'chalk';
import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Auditor, runProfileOf } from '../audit/auditor.js';
import {
  ProgressReporter,
  renderTerminalReport,
  outputJsonReport,
  streamNdjson,
  streamJson,
  renderHtmlReport,
  renderMarkdownReport,
  renderLlmReport,
  renderLlmError,
  outputLlmReport,
  renderBanner,
} from '../reporters/index.js';
import { loadConfig } from '../config/index.js';
import { configUsed } from '../config/config-used.js';
import { selectsRuleSubset, RULE_FILTER_NOTICE } from '../config/validator.js';
import { crawlReach, type CrawlReach } from '../config/crawl-reach.js';
import { auditorOptionsOf, type RunFlags, type RunSettings } from '../config/run-settings.js';
import { warnUnimplementedFlags } from './unimplemented-flags.js';
import type { OutputConfig } from '../config/schema.js';
import type { AuditResult } from '../types.js';
import { NO_BROWSER_MESSAGE } from '../render/time-limit.js';
import { AuditAbortedError, writeFailure } from '../shared/errors.js';
import { writeAll, withOutput, writeOutput } from '../shared/write-file.js';
import { classifyError } from '../shared/classify-error.js';
import { setUserAgent } from '../crawler/user-agent.js';
import { stripUserinfo } from '../crawler/url-filter.js';
import { countedChecks } from '../crawler/crawler.js';
import type { GivenUpHost } from '../net/host-patience.js';
import { saveReport, createReport, saveAuditToDatabase, storeCrawl, getAuditsDbPath, getAuditsDatabase, findInterrupted, canContinue, resumeCommand, htmlPolicy, type AuditWriter, type RunJournal } from '../storage/index.js';
import { resolvePersistence, SAVE_DEPRECATION_NOTICE } from './persistence.js';
import { assertRunnableConfig, configFileWarnings } from './run-config.js';
import { applyRuleOverrides } from '../rules/overrides.js';
import { describeSkippedGates, evaluateGate } from '../scoring/gate.js';
import { replayManifestPath } from '../net/replay.js';
import { counted } from '../rules/count.js';
import { withFixFirst } from '../reporters/fix-first.js';
import { savedLine } from '../reporters/next-steps.js';
import { factsOfRun } from './run-origin.js';

/**
 * Output formats the audit command can render.
 *
 * The array is the source of truth so the CLI validates `--format` against the
 * same list this type is derived from.
 */
export const OUTPUT_FORMATS = ['console', 'json', 'html', 'markdown', 'llm', 'ndjson'] as const;

export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export interface AuditOptions {
  categories?: string[];
  json: boolean;
  crawl: boolean;
  maxPages: number;
  concurrency: number;
  timeout: number;
  verbose: boolean;
  /** `--cwv` is true, `--no-cwv` is false, neither is undefined */
  cwv?: boolean;
  mobile?: boolean;
  simulateInteraction?: boolean;
  /** Audit a staging site: waive the noindex and robots.txt caps */
  staging?: boolean;
  refresh: boolean;
  resume: boolean;
  config?: string;
  /** Store the audit in the history database. True unless `--no-save`. */
  save: boolean;
  /** False (`--no-save-html`) to store the audit without its pages' HTML; otherwise `storage.save_html` */
  saveHtml?: boolean;
  /** True only when the user typed the deprecated `--save` flag */
  saveExplicit?: boolean;
  /** Also write the legacy JSON report under .seomator/reports/ */
  jsonReport?: boolean;
  /** List passing checks page by page in the JSON report; otherwise `output.include_passed` */
  includePassed?: boolean;
  /** The JSON report without indentation; otherwise `output.json_compact` */
  jsonCompact?: boolean;
  /** The LLM report on one line, its only layout before 9.0 */
  compact?: boolean;
  format?: OutputFormat;
  output?: string;
  /** Exit 1 below this score; overrides `[ci] fail_under` */
  failUnder?: number;
  /**
   * Which of `maxPages`, `concurrency` and `timeout` the user typed. Only those
   * override `[crawler]` in seomator.toml. Absent (a programmatic caller)
   * means all three are explicit, as they always were.
   */
  explicitFlags?: { maxPages?: boolean; concurrency?: boolean; timeout?: boolean };
  /** Exit 1 when a crawl measured less than this percent; overrides `[ci] min_coverage` */
  minCoverage?: number;
  /** Stop requesting a crawl's pages after this many seconds; overrides `crawler.max_duration_s` */
  maxDuration?: number;
  /** Do not honour robots.txt Crawl-delay */
  ignoreCrawlDelay?: boolean;
  /**
   * False (`--no-check-sitemap-urls`) to skip a crawl's status checks of
   * sitemap URLs it did not reach; otherwise `crawler.check_sitemap_urls`
   */
  checkSitemapUrls?: boolean;
  /** False (`--no-crawl-sitemap-urls`) to check sitemap URLs no link led to instead of auditing them */
  crawlSitemapUrls?: boolean;
  /** Crawl every host under the start URL's domain; otherwise `crawler.include_subdomains` */
  includeSubdomains?: boolean;
  /** Hosts to crawl besides; replaces `crawler.hosts` */
  hosts?: string[];
  /** Hosts to leave out; replaces `crawler.exclude_hosts` */
  excludeHosts?: string[];
  /** Most pages one host may take; overrides `crawler.max_pages_per_host` */
  maxPagesPerHost?: number;
  /** Also lay a rendered crawl's pages out at a phone's width; otherwise `crawler.phone_layout` */
  phoneLayout?: boolean;
}

/**
 * Formats whose job is to put a document on stdout.
 *
 * Progress display, completion lines and anything else chatty must stay off
 * stdout for these, or the document is not parseable. This started life as
 * `json || llm` inline, so `--format markdown` printed the terminal progress
 * summary to stdout while the real report went to a file nobody asked for.
 *
 * Exported so the rule can be tested directly. A test that restates the list is
 * a test of its own copy.
 */
/**
 * Render a failure in whatever shape the caller is reading.
 *
 * Shared by the audit's own catch and by config loading, which happens before
 * the run starts. A bad `--config` path used to escape as an unhandled throw:
 * a typo printed a Node stack trace and exited 1, while every other error in
 * this command produced a message, a hint and exit 2.
 */
function reportAuditError(
  error: unknown,
  url: string,
  isMachineMode: boolean,
  isJsonMode: boolean,
  indent = 2
): void {
  const audited = classifyError(error);

  if (!isMachineMode) {
    console.error();
    console.error(chalk.red('Error: ') + audited.message);
    if (audited.hint) {
      console.error(chalk.dim(`  ${audited.hint}`));
    }
    console.error();
  } else if (!isJsonMode) {
    console.log(
      renderLlmError({
        url,
        code: audited.code,
        message: audited.message,
        ...(audited.hint && { hint: audited.hint }),
      })
    );
  } else {
    console.log(
      JSON.stringify(
        {
          error: true,
          code: audited.code,
          message: audited.message,
          ...(audited.hint && { hint: audited.hint }),
          ...(audited.details && { details: audited.details }),
          timestamp: new Date().toISOString(),
        },
        null,
        indent
      )
    );
  }

  // Same reason as the success path: let stdout drain before the process ends.
  process.exitCode = 2;
}

/**
 * Decide which format to render and where to put it.
 *
 * Precedence is flag > config file > default. This used to be computed before
 * `loadConfig` ran, so `[output] format` and `[output] path` were parsed,
 * validated, printed by `seomator config`, and then never consulted.
 *
 * `text` is a config-only spelling of the human-readable format with no CLI
 * equivalent, so it resolves to `console` rather than failing a run over a
 * synonym the config schema itself accepts.
 *
 * `format` and `path` are one instruction, not two fields: "my runs produce
 * JSON at reports/audit.json". Inheriting the path while the caller overrides
 * the format writes markdown into a file named `audit.json` and leaves stdout
 * empty, so `--format` without `-o` streams. A caller who overrides the format
 * and still wants a file names it.
 */
export function resolveOutputTarget(
  cli: { format?: OutputFormat; json?: boolean; output?: string },
  config: OutputConfig
): { format: OutputFormat; path: string | undefined } {
  const fromConfig: OutputFormat = config.format === 'text' ? 'console' : config.format;
  const overridesFormat = cli.format !== undefined || cli.json === true;
  const configPath = overridesFormat ? undefined : config.path || undefined;
  return {
    format: cli.format ?? (cli.json ? 'json' : fromConfig),
    path: cli.output ?? configPath,
  };
}

/**
 * Write a report to `outputPath`, creating its parent directories first.
 *
 * `-o reports/audit.json` failed with a bare ENOENT: nothing created the
 * directory, so the natural CI shape (a report under a subdirectory) could not
 * be written at all. The `ci` preset ships exactly that path as its default.
 *
 * The confirmation goes to stderr so a redirect still captures only the report.
 *
 * `contents` may be a function that writes the report in pieces, for a report
 * too long for one string (see `streamJson`). The pieces go to a temporary
 * file beside `outputPath`, renamed into place once all are written, so a run
 * that fails part way leaves no cut-off report under the real name. A path
 * that is not a plain file is written in place: no file can be created beside
 * /dev/stdout, and a rename would replace a symbolic link instead of writing
 * to the file it points to.
 */
export function writeReport(
  outputPath: string,
  contents: string | ((write: (chunk: string) => void) => void),
  label: string
): void {
  try {
    writeReportFile(outputPath, contents);
  } catch (error) {
    // Only what the file system said is about the path; a report that could
    // not be rendered is not
    throw (error as NodeJS.ErrnoException | null)?.syscall ? writeFailure(outputPath, error) : error;
  }
  console.error(chalk.green(`${label} saved to: ${outputPath}`));
}

function writeReportFile(
  outputPath: string,
  contents: string | ((write: (chunk: string) => void) => void)
): void {
  const dir = path.dirname(outputPath);
  if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
  let plainFile = true;
  try {
    plainFile = fs.lstatSync(outputPath).isFile();
  } catch {
    // Nothing there yet: a new report
  }
  if (typeof contents === 'string') {
    writeOutput(outputPath, contents);
  } else if (!plainFile) {
    withOutput(outputPath, (fd) => contents((chunk) => writeAll(fd, chunk)));
  } else {
    // A random name opened with 'wx': a guessable name opened with 'w' would
    // follow a link someone else planted there and overwrite its target
    const partial = `${outputPath}.${randomBytes(8).toString('hex')}.partial`;
    const fd = fs.openSync(partial, 'wx');
    try {
      contents((chunk) => writeAll(fd, chunk));
      fs.closeSync(fd);
      fs.renameSync(partial, outputPath);
    } catch (error) {
      try {
        fs.closeSync(fd);
      } catch {
        // Already closed before the rename failed
      }
      fs.rmSync(partial, { force: true });
      throw error;
    }
  }
}

/** "17 min", "45 s", "2 h 5 min" */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * "Phases: crawl 12.3 s, 120 requests · own-link checks …", for `--verbose`.
 * Null for a single page, or a stored audit from before phases were kept.
 */
export function phaseLine(result: AuditResult): string | null {
  const phases = (result.extras?.['crawl'] as { phases?: Record<string, { ms?: unknown; requests?: unknown }> } | undefined)?.phases;
  if (!phases) return null;
  const names: Array<[string, string]> = [
    ['crawl', 'crawl'],
    ['pageRules', 'page rules'],
    ['ownLinkChecks', 'own-link checks'],
    ['externalChecks', 'external checks'],
    ['imageChecks', 'image checks'],
    ['fileChecks', 'script and stylesheet checks'],
    ['scoring', 'scoring'],
  ];
  const parts = names.flatMap(([key, label]) => {
    const reading = phases[key];
    // Not part of a crawl an older version stored
    if (key === 'fileChecks' && !reading) return [];
    const ms = typeof reading?.ms === 'number' ? reading.ms : 0;
    // Time spent scoring pages while the crawl went on: inside the crawl's
    // own time, and absent from a crawl stored before pages were scored early
    if (key === 'pageRules') return ms > 0 ? [`${label} ${(ms / 1000).toFixed(1)} s, during the crawl`] : [];
    const requests = typeof reading?.requests === 'number' ? reading.requests : 0;
    return `${label} ${(ms / 1000).toFixed(1)} s, ${requests} ${requests === 1 ? 'request' : 'requests'}`;
  });
  return `Phases: ${parts.join(' · ')} (link and image checks run side by side)`;
}

/** Said when a crawl stopped starting pages near the heap limit */
export const MEMORY_STOP_NOTICE =
  'The crawl stopped near the memory limit and scored the pages it had; pages still queued were not fetched. ' +
  'Lower max_pages, or give Node more memory: NODE_OPTIONS=--max-old-space-size=8192.';

/**
 * What a crawl could not measure, said once after the run, on stderr.
 *
 * Each host that rate-limited the crawl is named with a setting that would
 * have spaced the requests out; a crawl that measured under 90% of its pages
 * says so even when no coverage gate is set.
 */
export function crawlWarnings(result: AuditResult, minCoverage: number): string[] {
  const warnings: string[] = [];
  const crawl = result.extras?.['crawl'] as
    | {
        rateLimitedHosts?: Array<{ host: string; pages: number; lastRetryAfterS: number | null }>;
        abandonedHosts?: string[];
        givenUpHosts?: GivenUpHost[];
        stoppedByDeadline?: boolean;
        stoppedByMemory?: boolean;
        startUrlWarning?: string;
      }
    | undefined;
  // First: it says the crawl may have covered another site than the one meant
  if (crawl?.startUrlWarning) warnings.push(crawl.startUrlWarning);
  for (const host of crawl?.rateLimitedHosts ?? []) {
    const suggested = Math.max(1000, (host.lastRetryAfterS ?? 2) * 1000);
    warnings.push(
      `${host.host} rate-limited ${host.pages} ${host.pages === 1 ? 'page' : 'pages'}. ` +
        `Space requests out with crawler.per_host_delay_ms = ${suggested}, or lower --concurrency.`
    );
  }
  for (const host of crawl?.abandonedHosts ?? []) {
    warnings.push(`${host} kept failing, so the crawl stopped requesting it; its remaining pages were not fetched.`);
  }
  for (const { host, reason, status, notAsked } of crawl?.givenUpHosts ?? []) {
    warnings.push(
      `${host} ${reason === 'refused' ? `kept refusing requests (HTTP ${status})` : 'did not answer'}, so ${notAsked} more ` +
        `${notAsked === 1 ? 'request to it was' : 'requests to it were'} not made; the links and images they check are not verified.`
    );
  }
  if (crawl?.stoppedByDeadline) {
    warnings.push('The crawl reached its time limit; pages still queued were not fetched.');
  }
  if (crawl?.stoppedByMemory) {
    warnings.push(MEMORY_STOP_NOTICE);
  }
  const coverage = result.coverage;
  if (coverage?.notRenderedSample?.some((page) => page.problem === NO_BROWSER_MESSAGE)) {
    warnings.push(`${NO_BROWSER_MESSAGE}. Everything that needs a render is not measured.`);
  }
  if (coverage?.sitemapNotChecked) {
    const asked = (coverage.sitemapChecked ?? 0) + coverage.sitemapNotChecked;
    warnings.push(
      `Sitemap: checked ${coverage.sitemapChecked ?? 0} of ${asked} URLs before the time limit; ` +
        'raise --max-duration (MCP: maxDurationS) or set check_sitemap_urls = false.'
    );
  }
  if (!minCoverage && coverage?.attempted && coverage.measured !== undefined) {
    const percent = Math.floor((coverage.measured / coverage.attempted) * 100);
    if (percent < 90) {
      warnings.push(
        `Measured ${coverage.measured} of ${coverage.attempted} pages (${percent}%). Set --min-coverage to make CI fail on this.`
      );
    }
  }
  return warnings;
}

export function isDocumentFormat(outputFormat: string): boolean {
  return (
    outputFormat === 'json' ||
    outputFormat === 'ndjson' ||
    outputFormat === 'llm' ||
    outputFormat === 'html' ||
    outputFormat === 'markdown'
  );
}

export async function runAudit(url: string, options: AuditOptions): Promise<void> {
  // What the terminal, the reports and the errors show: the URL without any
  // `user:password@`, which is never printed or stored
  const shownUrl = stripUserinfo(url);
  const isCrawlMode = options.crawl;
  const isVerbose = options.verbose;
  const maxPages: number = options.maxPages;
  const concurrency: number = options.concurrency;

  // Load config before resolving output, not after. Format used to be decided
  // on the line above this call, so `[output] format` and `[output] path` in
  // seomator.toml were read, displayed by `seomator config`, and then never
  // consulted — `init --preset ci` writes both, and produced a coloured console
  // banner on stdout and no file.
  // How to report a failure that happens before the config is known. The
  // config can change the output format, but a config that failed to load
  // cannot, so the flags alone are the right view here.
  const cliFormat: OutputFormat = options.format ?? (options.json ? 'json' : 'console');

  let loaded;
  let configWarnings: string[] = [];
  try {
    const explicit = options.explicitFlags ?? { maxPages: true, concurrency: true, timeout: true };
    loaded = loadConfig(
      process.cwd(),
      {
        crawler: {
          ...(explicit.maxPages && { max_pages: maxPages }),
          ...(explicit.concurrency && { concurrency }),
          ...(explicit.timeout && { timeout_ms: options.timeout }),
        },
      },
      options.config
    );
    // A config that does not mean what it says stops here, before any
    // request: a typo'd `fail_ci` rule id would otherwise be a gate that
    // never fires.
    configWarnings = [
      ...assertRunnableConfig(loaded.config, loaded.configPath, { categories: options.categories ?? [] }),
      ...configFileWarnings(loaded),
    ];
  } catch (error) {
    reportAuditError(error, shownUrl, isDocumentFormat(cliFormat), cliFormat === 'json' || cliFormat === 'ndjson', cliFormat === 'ndjson' || options.jsonCompact ? 0 : 2);
    return;
  }
  const { configPath } = loaded;
  const persistence = resolvePersistence({
    save: options.save,
    saveExplicit: options.saveExplicit ?? false,
    jsonReport: options.jsonReport ?? false,
    configSave: loaded.config.output.save,
  });

  // `--resume`: the last interrupted crawl of this URL goes on, with the
  // settings it was started with. How the result is reported and judged
  // ([output], [ci] and their flags) is this command's own.
  const resumed = options.resume ? interruptedCrawl(url, isCrawlMode, persistence.database) : null;
  const settings: RunSettings = resumed
    ? (resumed.journal.settings as RunSettings)
    : { config: loaded.config, flags: runFlags(options) };
  const config = { ...settings.config, output: loaded.config.output, storage: loaded.config.storage, ci: loaded.config.ci };
  const flags = settings.flags;
  // A resumed crawl keeps HTML only when the first run was to keep it as well
  const html = htmlPolicy(config.storage);
  html.save &&= options.saveHtml !== false && flags.saveHtml !== false && settings.config.storage?.save_html !== false;

  // One mapping for every surface, so a setting means the same on all of them
  const engineOptions = auditorOptionsOf({ config, flags }, options.refresh === true);
  const measureCwv = engineOptions.measureCwv === true;
  const reach = crawlReach(config.crawler, flags);

  const failUnder = options.failUnder ?? config.ci.fail_under;
  const minCoverage = options.minCoverage ?? config.ci.min_coverage;
  for (const warning of configWarnings) {
    console.error(chalk.yellow(`Config warning: ${warning}`));
  }

  warnUnimplementedFlags(options as unknown as Record<string, unknown>, 'audit');
  if (resumed) {
    console.error(
      chalk.yellow(
        `Resuming the interrupted crawl ${resumed.auditId} with its own settings: ${resumed.journal.pages} pages are already here. ` +
          'Flags and config that change what is crawled or checked are not read again.'
      )
    );
  }
  // A single-page audit never checks sitemap URLs, so the flag changes nothing
  if (options.checkSitemapUrls === false && !isCrawlMode) {
    console.error(chalk.yellow('Note: --no-check-sitemap-urls has no effect without --crawl; a single-page audit does not check sitemap URLs.'));
  }

  for (const note of reachNotes(options, isCrawlMode, reach, measureCwv)) console.error(chalk.yellow(`Note: ${note}`));

  // A filtered run scores differently from a full one. Say so on the run it
  // affects, on stderr so a redirected document is still only the document.
  if (selectsRuleSubset(config.rules)) {
    const where = configPath ? ` (${configPath})` : '';
    console.error(chalk.yellow(`Note${where}: ${RULE_FILTER_NOTICE}`));
  }

  const { format: outputFormat, path: outputPath } = resolveOutputTarget(options, config.output);
  if (options.compact && outputFormat !== 'llm') {
    console.error(chalk.yellow('Note: --compact has no effect without --format llm.'));
  }

  if (options.jsonCompact && outputFormat !== 'json') {
    console.error(chalk.yellow('Note: --json-compact has no effect without --format json.'));
  }

  const isJsonMode = outputFormat === 'json' || outputFormat === 'ndjson';
  // Spaces a level of JSON is indented by: none on NDJSON's lines
  const jsonIndent = outputFormat === 'ndjson' || options.jsonCompact || config.output.json_compact === true ? 0 : 2;
  // `--format llm` exists so an agent can read stdout. A failure that prints
  // only to stderr leaves that agent with an empty string, which reads exactly
  // like a clean audit.
  const isMachineMode = isDocumentFormat(outputFormat);

  // Apply the configured identity to every request this run makes
  setUserAgent(config.crawler.user_agent);

  if (persistence.deprecatedSaveFlag) {
    console.error(chalk.yellow(`  ${SAVE_DEPRECATION_NOTICE}`));
  }

  // Create progress reporter
  const progress = new ProgressReporter({
    // Machine mode, not JSON mode. `--format llm` also writes a document to
    // stdout for a program to parse, and passing `isJsonMode` here let the
    // progress display print into the middle of it: every `--format llm` run
    // emitted "✗ Core …" lines before `<seo-audit>`, so the output was not
    // parseable XML at all.
    json: isMachineMode,
    crawl: isCrawlMode,
    verbose: isVerbose,
  });

  // Ctrl-C now stops the run rather than leaving the process to die with
  // requests in flight and a half-drawn progress bar.
  const controller = new AbortController();
  let interruptedAt = 0;
  const onInterrupt = (): void => {
    // Asked again: end now, should the run be slow to stop. A launcher such as
    // npx can pass on the signal the terminal already sent, which is not asking twice
    if (interruptedAt > 0 && Date.now() - interruptedAt > 500) process.exit(130);
    if (!controller.signal.aborted) {
      interruptedAt = Date.now();
      controller.abort();
      progress.stop();
      console.error();
      console.error(chalk.yellow('Cancelling…'));
    }
  };
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onInterrupt);

  // Stores a crawl's pages while it runs, so a run that is killed or
  // cancelled keeps the pages it had
  let writer: AuditWriter | undefined;
  // Keeps the pages it fetched, so that such a run can go on (`--resume`)
  let journal: RunJournal | null = resumed?.journal ?? null;

  try {
    // Show banner (only for console output)
    if (outputFormat === 'console') {
      renderBanner({
        url: shownUrl,
        configPath: configPath ?? undefined,
        maxPages: config.crawler.max_pages,
        crawlMode: isCrawlMode,
      });
    }

    // Start timing
    const startTime = Date.now();

    // Start progress display
    progress.start();

    // A resumed crawl goes on with the settings it was started with, and its audit names them already
    const firstRun = resumed && getAuditsDatabase().getAudit(resumed.auditId)?.run;
    const used = resumed ? firstRun?.config : configUsed(config, configPath);
    const saveOptions = {
      projectName: config.project.name || 'default',
      config,
      source: 'cli' as const,
      run: {
        ...runProfileOf(engineOptions, {
          crawl: isCrawlMode,
          maxPages: config.crawler.max_pages,
          concurrency: config.crawler.concurrency,
        }),
        ...(resumed && !options.refresh && { refresh: firstRun?.refresh }),
        ...(used && { config: used }),
      },
      html,
    };
    if (persistence.database && isCrawlMode) {
      try {
        ({ writer, journal } = storeCrawl(url, saveOptions, settings, resumed));
      } catch {
        // The audit goes on; storing it is tried again, and reported, at the end
      }
    }

    // A document on stdout keeps stderr to what matters; one that goes to a
    // file leaves the terminal, or the log, to say what the run is doing
    const saysSteps = outputFormat === 'console' || isVerbose || outputPath !== undefined;

    // Create auditor with options and callbacks
    const auditor = new Auditor({
      ...engineOptions,
      onStep: (step) => {
        if (saysSteps) progress.onStep(step);
      },
      onExternalLinks: (count) => {
        if (saysSteps) progress.onExternalLinks(count);
      },
      onLinkChecks: (checks) => {
        if (saysSteps) progress.onLinkChecks(checks);
      },
      // The checks after the pages can run for minutes under a Crawl-delay
      onStatusChecks: (checks) => {
        if (saysSteps) progress.onStatusChecks(checks);
      },
      // Said before the first page, on stderr, and the run carries on: a
      // projection is information, not a question an unattended run can answer.
      onCrawlDelay: (notice) => {
        const capped = notice.capped ? ` (capped from ${Math.round(notice.requestedMs / 1000)} s)` : '';
        const checks = countedChecks(notice);
        const sitemap = checks
          ? ` It counts up to ${checks} after the pages` +
            (notice.sitemapChecks ? '; --no-check-sitemap-urls skips the sitemap ones.' : '.')
          : '';
        progress.note(
          chalk.yellow(
            `${notice.host} asks for ${notice.delayMs / 1000} s between requests${capped}. ` +
              `This crawl may take up to ${formatDuration(notice.projectedMs)}. Pass --ignore-crawl-delay to skip the delay.${sitemap}` +
              ' Link, image and rule requests wait for the delay too, and come on top.'
          )
        );
      },
      onWaiting: (waiting) => {
        // A sub-second pause is not worth a line; a long one should not look like a hang
        if (saysSteps && waiting.waitMs >= 1000) {
          progress.note(chalk.dim(`  waiting on ${waiting.host} (rate limited, ${Math.ceil(waiting.waitMs / 1000)} s)`));
        }
      },
      onCategoryStart: (categoryId, categoryName) => {
        progress.onCategoryStart(categoryId, categoryName);
      },
      onCategoryComplete: (categoryId, categoryName, result) => {
        progress.onCategoryComplete(categoryId, categoryName, result);
      },
      onRuleComplete: (ruleId, ruleName, result) => {
        progress.onRuleComplete(ruleId, ruleName, result);
      },
      onPageComplete: (pageUrl, pageNumber, totalPages) => {
        progress.onPageComplete(pageUrl, pageNumber, totalPages);
      },
      onCrawlProgress: (crawlProgress) => {
        progress.onCrawlProgress(crawlProgress);
      },
      includePassed: options.includePassed || config.output.include_passed === true,
      signal: controller.signal,
      ...(writer ? { recorder: writer } : { keepLinks: persistence.database }),
      ...(journal && { answers: journal, startedAt: journal.startedAt }),
    });

    let result;

    if (isCrawlMode) {
      progress.startCrawlProgress(config.crawler.max_pages);
      result = await auditor.auditWithCrawl(url, config.crawler.max_pages, config.crawler.concurrency);
    } else {
      result = await auditor.audit(url);
    }

    // Stop any progress indicators
    progress.stop();

    // Overrides re-rank findings and mark gated rules; they never touch the
    // score. The gate is decided here so every format carries it.
    applyRuleOverrides(result, config.rules.override);
    result.gate = evaluateGate(result, { failUnder, overrides: config.rules.override, minCoverage, unmeasured: config.ci.unmeasured });
    const runWarnings = [...configWarnings, ...crawlWarnings(result, minCoverage)];
    for (const warning of runWarnings.slice(configWarnings.length)) console.error(chalk.yellow(warning));
    if (runWarnings.length > 0) result.warnings = [...(result.warnings ?? []), ...runWarnings];
    // Where a crawl's time and requests went, on stderr
    const phases = isVerbose ? phaseLine(result) : null;
    if (phases) console.error(chalk.dim(phases));

    // Calculate elapsed time
    const elapsedMs = Date.now() - startTime;
    const elapsedSec = (elapsedMs / 1000).toFixed(1);

    // Show completion message. Verbose must not reopen the hole: with
    // `--format llm --verbose` this line would print into the middle of the
    // document stdout is carrying.
    if (outputFormat === 'console' || (isVerbose && !isMachineMode)) {
      const pageText = result.crawledPages === 1 ? 'page' : 'pages';
      console.log();
      console.log(chalk.green(`\u2713 Audited ${result.crawledPages} ${pageText} in ${elapsedSec}s`));
    }

    // The legacy per-project JSON report, on request only
    if (persistence.legacyJson) {
      const report = createReport(
        '', // No crawl ID for inline audits
        shownUrl,
        config.project.name || 'default',
        config,
        result.overallScore,
        result.categoryResults
      );
      saveReport(process.cwd(), report);
    }

    Object.assign(result, factsOfRun());

    // The history database, which `seomator compare`, `seomator report` and
    // the desktop app read. On by default; never let a storage failure lose
    // the report the user is waiting on, and never hide the failure either.
    if (persistence.database) {
      try {
        const pages = auditor.getPageRecords();
        const site = auditor.getSiteFiles();
        const saved = writer
          ? writer.complete(result, { pages, site })
          : saveAuditToDatabase(result, { ...saveOptions, pages, site, links: auditor.getPageLinks(), files: auditor.getPageFiles(), ...(!isCrawlMode && { pageHtml: auditor.getPageHtml() }) });
        if (writer?.htmlProblem) {
          console.error(chalk.yellow(`  The HTML of some pages was not stored: ${writer.htmlProblem}. The audit itself is complete.`));
        }
        journal?.remove();
        const { origin } = Object.assign(result, factsOfRun(saved));
        // Beside a report in a file, on stderr: the id is what every other command asks for
        const line = chalk.dim(`  ${savedLine(origin)}`);
        if (outputFormat === 'console') console.log(line);
        else if (outputPath) console.error(line);
      } catch (error) {
        console.error(
          chalk.yellow(`  Could not store this audit in ${getAuditsDbPath()}:`),
          error instanceof Error ? error.message : 'unknown error'
        );
        console.error(chalk.dim('  The report below is complete. Run `seomator self doctor` to check the data directory.'));
      }
    }

    // Output results based on format
    switch (outputFormat) {
      case 'json':
        if (outputPath) {
          writeReport(outputPath, (write) => streamJson(withFixFirst(result), write, jsonIndent), 'Report');
        } else {
          outputJsonReport(withFixFirst(result), jsonIndent);
        }
        break;

      case 'ndjson':
        if (outputPath) {
          writeReport(outputPath, (write) => streamNdjson(result, write), 'NDJSON report');
        } else {
          streamNdjson(result, (chunk) => process.stdout.write(chunk));
        }
        break;

      // html and markdown used to write `seo-report-<id>.html` into the working
      // directory whatever the caller asked for, so `--format html > page.html`
      // produced a file of terminal output beside a stray report with an
      // invented name. They stream now, like json and llm: `-o` is the one way
      // to get a file, and it is the only thing that writes one.
      case 'html':
        if (outputPath) {
          writeReport(outputPath, renderHtmlReport(result), 'HTML report');
        } else {
          console.log(renderHtmlReport(result));
        }
        break;

      case 'markdown':
        if (outputPath) {
          writeReport(outputPath, renderMarkdownReport(result), 'Markdown report');
        } else {
          console.log(renderMarkdownReport(result));
        }
        break;

      case 'llm': {
        const llmLayout = options.compact ? 'compact' : 'lines';
        if (outputPath) {
          writeReport(outputPath, renderLlmReport(result, llmLayout), 'LLM report');
        } else {
          outputLlmReport(result, llmLayout);
        }
        break;
      }

      case 'console':
      default:
        renderTerminalReport(result);
        break;
    }

    // Developer tooling (SEOMATOR_REPLAY): what the recordings could not
    // answer, beside the report so scripts/verdict-diff.mjs finds it
    const replayManifest = auditor.getReplayManifest();
    if (replayManifest && outputPath) {
      fs.writeFileSync(replayManifestPath(outputPath), `${JSON.stringify(replayManifest, null, 2)}\n`);
    } else if (replayManifest) {
      console.error(chalk.yellow(`Replay: ${counted(replayManifest.misses.length, 'request')} had no recording. Pass -o <file>.json to keep the manifest.`));
    }

    // Set the code rather than calling process.exit(), which would discard
    // anything still buffered on stdout. Writes to a file are synchronous on
    // POSIX but writes to a pipe are not, so `--format json | jq` lost
    // everything past the 64KB pipe buffer while the same command redirected
    // to a file was complete. The process exits on its own once the event loop
    // drains, by which point stdout has been flushed.
    process.exitCode = result.gate.exitCode;
    // The last line says why a run failed, on stderr so stdout stays the
    // document. Without it a CI log shows exit 1 next to a passing score.
    // A gated rule this run did not ask to read passes, but is named
    for (const line of describeSkippedGates(result.gate)) console.error(chalk.yellow(line));
    if (result.gate.reason) {
      console.error(chalk.red(`Exit 1: ${result.gate.reason}`));
    }
  } catch (error) {
    progress.stop();
    const kept = writer?.interrupt(canContinue(journal, error));
    if (kept) {
      console.error(chalk.yellow(`The pages scored so far are stored as an interrupted audit: seomator report ${kept}`));
      if (canContinue(journal, error)) console.error(chalk.yellow(`Continue it with: ${resumeCommand(shownUrl)}`));
    } else if (!resumed) {
      journal?.remove();
    }

    if (error instanceof AuditAbortedError) {
      if (!isMachineMode) {
        console.error(chalk.yellow('Audit cancelled.'));
      } else if (isJsonMode) {
        console.log(JSON.stringify({ error: true, code: 'aborted', message: 'Audit cancelled' }, null, jsonIndent));
      } else {
        console.log(renderLlmError({ url: shownUrl, code: 'aborted', message: 'Audit cancelled' }));
      }
      process.exitCode = 130;
      return;
    }

    reportAuditError(error, shownUrl, isMachineMode, isJsonMode, jsonIndent);
  } finally {
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onInterrupt);
    journal?.close();
  }
}

function runFlags(options: AuditOptions): RunFlags {
  const { categories, cwv, mobile, simulateInteraction, staging, maxDuration, ignoreCrawlDelay, saveHtml } = options;
  const { checkSitemapUrls, crawlSitemapUrls, includeSubdomains, hosts, excludeHosts, maxPagesPerHost, phoneLayout } = options;
  return {
    categories, cwv, mobile, simulateInteraction, staging, maxDuration, ignoreCrawlDelay, saveHtml,
    checkSitemapUrls, crawlSitemapUrls, includeSubdomains, hosts, excludeHosts, maxPagesPerHost, phoneLayout,
  };
}

/** Typed flags that change nothing in this run, one sentence each */
function reachNotes(options: AuditOptions, crawl: boolean, reach: CrawlReach, render: boolean): string[] {
  const wide = reach.includeSubdomains || reach.hosts.length > 0;
  const typed: Array<[boolean, string]> = [
    [options.crawlSitemapUrls === false, '--no-crawl-sitemap-urls'],
    [options.includeSubdomains === true, '--include-subdomains'],
    [options.hosts !== undefined, '--hosts'],
    [options.excludeHosts !== undefined, '--exclude-hosts'],
    [options.maxPagesPerHost !== undefined, '--max-pages-per-host'],
    [options.phoneLayout === true, '--phone-layout'],
  ];
  if (!crawl) {
    typed.push(
      [options.maxDuration !== undefined, '--max-duration'],
      [options.minCoverage !== undefined, '--min-coverage'],
      [options.ignoreCrawlDelay === true, '--ignore-crawl-delay']
    );
    return typed.flatMap(([on, flag]) =>
      on ? [`${flag} has no effect without --crawl${flag === '--phone-layout' ? '; --mobile reads the phone layout of a single page' : ''}.`] : []
    );
  }
  return [
    ...(options.excludeHosts && !wide ? ['--exclude-hosts has no effect without --include-subdomains or --hosts.'] : []),
    ...(options.maxPagesPerHost !== undefined && !wide ? ['--max-pages-per-host has no effect without --include-subdomains or --hosts.'] : []),
    ...(options.phoneLayout && !render ? ['--phone-layout has no effect without --render.'] : []),
  ];
}

/**
 * The crawl `--resume` continues. Null, and said on stderr, when there is
 * none: the run then starts from the beginning, so a script can pass the flag
 * every time.
 */
function interruptedCrawl(url: string, crawl: boolean, database: boolean): ReturnType<typeof findInterrupted> {
  const note = (text: string) => console.error(chalk.yellow(`Note: ${text}`));
  if (!crawl || !database) {
    note(`--resume has no effect ${crawl ? 'when the audit is not stored (--no-save)' : 'without --crawl'}.`);
    return null;
  }
  let found = null;
  try {
    found = findInterrupted(getAuditsDatabase(), url);
  } catch {
    // The database cannot be read; storing the new run will say why
  }
  if (!found) note(`No interrupted crawl of ${stripUserinfo(url)} to resume; starting a new one.`);
  return found;
}
