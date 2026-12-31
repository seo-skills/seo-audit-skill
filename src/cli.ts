import './commands/no-color.js';
import { Command, CommanderError, InvalidArgumentError, Option } from 'commander';
import { getCategoryIds } from './categories/index.js';
import { getVersion } from './version.js';
import { emitCommandError } from './commands/machine-error.js';
import { DEBUG_ENV, describeUncaught, wantsJson } from './commands/uncaught-error.js';
import { OUTPUT_FORMATS, type AuditOptions } from './commands/audit.js';
import type { AnalyzeOptions } from './commands/analyze.js';
import type { ServeOptions } from './commands/serve.js';
import { CONFIG_PRESETS } from './config/writer.js';
import { LINK_CHECKS, LINK_LISTS, LINK_PLACEMENTS, LINK_RELS, LINK_SCOPES, LINK_TYPES } from './storage/audits-db/links-model.js';
import { MAX_PAGES_PER_HOST_RANGE, MAX_PAGES_RANGE } from './config/validator.js';
import { REPORT_FORMATS } from './commands/report.js';
import { likelyUrl } from './storage/site.js';
import { parseHosts, parseIntValue } from './commands/cli-values.js';

import './rules/loader.js'; // side-effect: registers every rule so the count below is accurate
import { getRuleCount } from './rules/registry.js';
import {
  runAudit,
  runInit,
  runCrawl,
  runAnalyze,
  runReport,
  runCompare,
  runConfig,
  runDbMigrate,
  runDbStats,
  runDbRestore,
  runDbHtml,
  runDiff,
  runPages,
  runLinks,
  runSchema,
  runFolders,
  runDuplicates,
  runFiles,
  runReports,
  runSelfDoctor,
  runExplain,
} from './commands/index.js';
import { parseAge, runDbPrune } from './commands/db-prune.js';
import { runSelfUpdate } from './commands/self-update.js';
import { runSkillInstall, runSkillUpdate } from './commands/skill.js';
import { installUpdateCheck, runRefreshCommand } from './update/check.js';

/**
 * Validate that a string is a URL the crawler can actually fetch.
 *
 * Runs at parse time so a bad URL is rejected before the banner prints and
 * before any network call. A missing scheme is the most common way to get
 * here, so say so rather than surfacing the underlying parser error.
 */
function validateUrl(value: string): string {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    // Suggest a scheme only when the value does not already carry one and
    // prefixing it actually parses. Without the first condition, "http://"
    // would be offered back as "https://http://".
    if (!value.includes('://')) {
      const withScheme = likelyUrl(value);
      if (URL.canParse(withScheme)) {
        throw new InvalidArgumentError(`Invalid URL "${value}". Did you mean ${withScheme}?`);
      }
    }
    throw new InvalidArgumentError(`Invalid URL "${value}"`);
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new InvalidArgumentError(
      `URL must use http or https, got "${url.protocol.replace(':', '')}"`
    );
  }

  return value;
}

/**
 * Parse and validate category list
 */
function parseCategories(value: string): string[] {
  const validCategories = getCategoryIds();
  const requested = value.split(',').map((c) => c.trim().toLowerCase());

  for (const cat of requested) {
    if (!validCategories.includes(cat)) {
      throw new InvalidArgumentError(
        `Invalid category: "${cat}". Valid: ${validCategories.join(', ')}`
      );
    }
  }

  return requested;
}

/**
 * Validate that an option value is one of a fixed set.
 *
 * Without this, a typo'd `--format josn` silently fell back to console output
 * and exited 0, which in CI looks exactly like success.
 *
 * @param value - The supplied option value
 * @param name - Option name, for the error message
 * @param allowed - The permitted values
 * @returns The value, once known to be permitted
 */
function parseEnum<T extends string>(
  value: string,
  name: string,
  allowed: readonly T[]
): T {
  if (!allowed.includes(value as T)) {
    throw new InvalidArgumentError(
      `Invalid ${name}: "${value}". Valid: ${allowed.join(', ')}`
    );
  }
  return value as T;
}

const program = new Command();

// Usage errors exit 2, gate failures exit 1. Commander's own default is 1 for
// a bad flag, which a CI script cannot tell from "the audit found problems".
// Set before any `.command()`, so every subcommand inherits it.
program.exitOverride();

program
  .name('seomator')
  .description(
    `SEOmator - Comprehensive SEO audit CLI with ${getRuleCount()} rules across 20 categories`
  )
  .version(getVersion());

// Audit command
program
  .command('audit')
  .argument('<url>', 'URL to audit', validateUrl)
  .description('Run SEO audit on a URL')
  .option('-c, --categories <list>', 'Categories to audit', parseCategories)
  .option('-j, --json', 'Output as JSON (deprecated, use --format json)', false)
  .option(
    '-f, --format <type>',
    `Output format: ${OUTPUT_FORMATS.join(', ')}`,
    (v) => parseEnum(v, 'format', OUTPUT_FORMATS)
  )
  .option('-o, --output <path>', 'Output file path (for html/markdown/json/ndjson/llm)')
  .option('--crawl', 'Enable multi-page crawl', false)
  .option('-m, --max-pages <n>', 'Max pages to crawl', (v) => parseIntValue(v, 'max-pages', MAX_PAGES_RANGE.min, MAX_PAGES_RANGE.max), 10)
  .option('--concurrency <n>', 'Concurrent requests', (v) => parseIntValue(v, 'concurrency', 1, 20), 3)
  .option('--timeout <ms>', 'Request timeout', (v) => parseIntValue(v, 'timeout', 1000, 120000), 30000)
  .option('-v, --verbose', 'Show progress', false)
  // `--cwv` first, so the default stays unset: a lone `--no-cwv` would make it
  // true, which is how every audit used to launch a browser nobody asked for.
  .option('--render', 'Render each page in a browser: Core Web Vitals, accessibility, unused code and image sizing (slower)')
  .option('--cwv', 'Same as --render')
  // Still parses so existing scripts keep working; skipping the render is the default now.
  .addOption(new Option('--no-cwv').hideHelp())
  .option('--mobile', 'Also render at a mobile viewport and run mobile-first parity checks (single-page; implies --render)', false)
  .option('--simulate-interaction', 'Click and scroll the page so INP can be measured (reported as synthetic; implies --render)', false)
  .option('--staging', 'Audit a staging site: waive the noindex and robots.txt caps, and crawl past robots.txt', false)
  .option('-r, --refresh', 'Check every external link again instead of using the link cache', false)
  .option('--resume', 'With --crawl: continue the last interrupted crawl of this URL, without fetching its pages again', false)
  .option('--config <path>', 'Config file path')
  // --no-save must be declared before --save so the default stays true.
  .option('--no-save', 'Do not store this audit in the history database')
  .option('--save', 'Deprecated: also write the legacy JSON report (use --json-report)')
  .option('--no-save-html', "Store the audit without its pages' HTML (seomator db html and seomator diff read it)")
  .option('--json-report', 'Also write the legacy JSON report to .seomator/reports/', false)
  .option('--include-passed', 'List every passing check page by page in the JSON report (large: about 170 KB a page)', false)
  .option('--json-compact', 'With --format json: no indentation, about a third smaller', false)
  .option('--compact', 'With --format llm: the whole report on one line, as before 9.0', false)
  .option('--fail-under <n>', 'Exit 1 when the score is below n (default 70, or [ci] fail_under)', (v) => parseIntValue(v, 'fail-under', 0, 100))
  .option('--min-coverage <pct>', 'With --crawl: exit 1 when fewer than pct% of the attempted pages were measured', (v) => parseIntValue(v, 'min-coverage', 0, 100))
  .option('--max-duration <s>', 'With --crawl: stop requesting pages after s seconds and score what was fetched. Scripts and stylesheets are not asked for after it. Link checks and scoring come after it and are not limited, except that checks of a site that spaces its requests (Crawl-delay, HTTP 429) get at most as long again', (v) => parseIntValue(v, 'max-duration', 1, 86400))
  .option('--ignore-crawl-delay', "With --crawl: do not honour the site's robots.txt Crawl-delay", false)
  .option('--no-check-sitemap-urls', 'With --crawl: do not check the status of sitemap URLs the crawl did not reach')
  .option('--no-crawl-sitemap-urls', 'With --crawl: only check the status of sitemap URLs no link led to, instead of auditing them with the page slots left over')
  .option('--include-subdomains', "With --crawl: crawl every host under the URL's domain (support., docs., ...), each with its own robots.txt and pace")
  .option('--hosts <list>', 'With --crawl: also crawl these hosts, comma-separated ("*.example.com" is every host under it)', parseHosts)
  .option('--exclude-hosts <list>', 'With --include-subdomains or --hosts: leave these hosts out, comma-separated', parseHosts)
  .option('--max-pages-per-host <n>', 'With --include-subdomains or --hosts: most pages one host may take of --max-pages (0: no limit of its own)', (v) => parseIntValue(v, 'max-pages-per-host', MAX_PAGES_PER_HOST_RANGE.min, MAX_PAGES_PER_HOST_RANGE.max))
  .option('--phone-layout', "With --crawl --render: also lay each page out at a phone's width, for font size, horizontal scroll and tap targets")
  .action((url: string, options: AuditOptions, command: Command) =>
    runAudit(url, {
      ...options,
      // --render is the name; --cwv the older one for the same thing
      ...((options as { render?: boolean }).render && { cwv: true }),
      saveExplicit: command.getOptionValueSource('save') === 'cli' && options.save === true,
      // Only a flag the user typed overrides seomator.toml; a flag default
      // used to replace the file's value on every run.
      explicitFlags: {
        maxPages: command.getOptionValueSource('maxPages') === 'cli',
        concurrency: command.getOptionValueSource('concurrency') === 'cli',
        timeout: command.getOptionValueSource('timeout') === 'cli',
      },
    })
  );

// Serve command
program
  .command('serve')
  .description('Run the local dashboard: browse past audits in your browser')
  .option('-p, --port <n>', 'Port on 127.0.0.1 (0 picks a free one)', (v) => parseIntValue(v, 'port', 0, 65535), 7360)
  .option('--no-open', 'Do not open a browser')
  .option('-v, --verbose', 'Log one line per request', false)
  .option('--config <path>', 'Config file for the audits started in the dashboard (default: the seomator.toml found from this folder up)')
  .option('--audit <url>', 'Audit this URL as soon as the server starts', validateUrl)
  .option('--crawl', 'With --audit: crawl the site', false)
  .option('-m, --max-pages <n>', 'With --audit: max pages to crawl', (v) => parseIntValue(v, 'max-pages', 1, 10000))
  .option('--render', 'With --audit: render in a browser for Core Web Vitals and the other browser checks (slower)')
  .option('--cwv', 'Same as --render')
  .addOption(new Option('--no-cwv').hideHelp())
  .option('-c, --categories <list>', 'With --audit: categories to run', parseCategories)
  .option('--mobile', 'With --audit: also render at a mobile viewport (implies --render)', false)
  .option('--simulate-interaction', 'With --audit: click and scroll so INP can be measured (implies --render)', false)
  .option('--no-check-sitemap-urls', 'With --audit --crawl: do not check the status of sitemap URLs the crawl did not reach')
  .option('--no-crawl-sitemap-urls', 'With --audit --crawl: only check the status of sitemap URLs no link led to, instead of auditing them')
  .option('--include-subdomains', "With --audit --crawl: crawl every host under the URL's domain")
  .option('--hosts <list>', 'With --audit --crawl: also crawl these hosts, comma-separated', parseHosts)
  .option('--exclude-hosts <list>', 'With --include-subdomains or --hosts: leave these hosts out, comma-separated', parseHosts)
  .option('--max-pages-per-host <n>', 'With --include-subdomains or --hosts: most pages one host may take (0: no limit of its own)', (v) => parseIntValue(v, 'max-pages-per-host', MAX_PAGES_PER_HOST_RANGE.min, MAX_PAGES_PER_HOST_RANGE.max))
  .option('--phone-layout', "With --audit --crawl --render: also lay each page out at a phone's width")
  .action(async (options: ServeOptions) => {
    // Imported lazily so `seomator audit` does not pay for the server module.
    const { runServe } = await import('./commands/serve.js');
    await runServe({ ...options, ...((options as { render?: boolean }).render && { cwv: true }) });
  });

// Init command
program
  .command('init')
  .description('Create seomator.toml config file')
  .option('--name <name>', 'Project name')
  .option(
    '--preset <type>',
    `Use preset (${CONFIG_PRESETS.join(', ')})`,
    (v) => parseEnum(v, 'preset', CONFIG_PRESETS)
  )
  .option('-y, --yes', 'Use defaults without prompts', false)
  .action(runInit);

// Crawl command
program
  .command('crawl')
  .argument('<url>', 'URL to crawl', validateUrl)
  .description('Crawl website without analysis')
  .option('-m, --max-pages <n>', 'Max pages to crawl', (v) => parseIntValue(v, 'max-pages', MAX_PAGES_RANGE.min, MAX_PAGES_RANGE.max))
  .addOption(new Option('-r, --refresh').hideHelp().default(false))
  .option('--resume', 'Continue the last interrupted crawl of this URL, without fetching its pages again', false)
  .option('--output <path>', 'Output directory')
  .option('--ignore-crawl-delay', "Do not honour the site's robots.txt Crawl-delay", false)
  .option('-v, --verbose', 'Show progress', false)
  .action(runCrawl);

// Analyze command
program
  .command('analyze [crawl-id]')
  .description('Run rules on stored crawl data')
  .option('-c, --categories <list>', 'Categories to analyze', parseCategories)
  .option('--latest', 'Use most recent crawl', false)
  .option('--no-save', 'Do not store this analysis in the history database')
  .option('--save', 'Deprecated: also write the legacy JSON report (use --json-report)')
  .option('--json-report', 'Also write the legacy JSON report to .seomator/reports/', false)
  .option('--include-passed', 'List every passing check page by page in the JSON report (large: about 170 KB a page)', false)
  .option('-j, --json', 'Output as JSON', false)
  .option('-v, --verbose', 'Show progress', false)
  .option('--staging', 'Analyze a staging crawl: waive the noindex cap', false)
  .option('--config <path>', 'Config file path')
  .option('--fail-under <n>', 'Exit 1 when the score is below n (default 70, or [ci] fail_under)', (v) => parseIntValue(v, 'fail-under', 0, 100))
  .option('--min-coverage <pct>', 'Exit 1 when the crawl measured fewer than pct% of the pages it attempted (default: [ci] min_coverage)', (v) => parseIntValue(v, 'min-coverage', 0, 100))
  .action((crawlId: string | undefined, options: AnalyzeOptions, command: Command) =>
    runAnalyze(crawlId, {
      ...options,
      saveExplicit: command.getOptionValueSource('save') === 'cli' && options.save === true,
    })
  );

// Report command
program
  .command('report [query]')
  .description('A stored audit as a report (an audit id, or a site for its latest audit), or the list of them')
  .option('--list', 'List all reports', false)
  .option('--project <name>', 'Filter by project')
  .option('--since <date>', 'Filter by date (ISO format)')
  .option(
    '--format <type>',
    'Output format (table, json; for one audit also markdown, html, llm)',
    (v) => parseEnum(v, 'format', REPORT_FORMATS),
    'table'
  )
  .option('-o, --output <path>', 'Write the report of one audit to a file; not with the table')
  .option('--url <page>', 'Everything the audit found on this page, with how to fix it: every fail, warning and check not measured (table, json, markdown, llm)')
  .option('--all-findings', 'With --format json: every finding on every page, not one entry per check', false)
  .action(runReport);

// Compare command
program
  .command('compare [domain]')
  .description('What changed between two audits of a site: scores, issues page by page, titles, status codes, robots.txt, sitemap. Compares the latest audit with the last one before it of the same kind (a crawl with a crawl, one page with one page), passing over a crawl that read less than half as many pages. With none of its kind it exits 2: name one with --from')
  .option('--against <auditId>', 'Compare against this audit instead of the one picked')
  .option('--from <auditId>', 'The earlier audit (the same as --against)')
  .option('--to <auditId>', 'The later audit, instead of the latest one of the site')
  .option('--changed <kinds>', 'List only pages with these changes, comma-separated: title, status, indexability, issues-appeared, gone, new, …')
  .option('--rule <ruleIds>', 'List only pages this rule has an issue on, in either audit; several, comma-separated, are listed one after another. With --trend, on how many pages each had one in each audit')
  .option('--page <url>', 'Everything that changed on one page')
  .option('--limit <n>', 'Most pages listed (default: 20; all with --json)')
  .option('--allow-partial', 'Compare an audit that was interrupted, with a warning', false)
  .option('--trend', 'Show the score history for the domain instead of a two-run diff', false)
  .option('--issues', 'With --trend: the history of every check that had an issue, instead of the score', false)
  .option('-j, --json', 'Output as JSON', false)
  .option('--fail-on-regression', 'Exit 1 when the score dropped or new failures appeared; exit 2 when there is nothing to compare with', false)
  .option('--fail-on-new-issues', 'Exit 1 when an issue appeared on any page, or came with a new one; exit 2 when there is nothing to compare with', false)
  .action(runCompare);

// Page diff command
program
  .command('diff <url> [before] [after]')
  .description('Show what changed on a page between two stored audits (default: the last two that have its HTML)')
  .option('--html', 'Compare the HTML source instead of the visible text', false)
  .option('--raw', 'Also show what a new build or request changes by itself: hashes, nonces, build ids, timestamps', false)
  .option('--rendered', 'Compare the browser-rendered DOM (audits with --render)', false)
  .option('--rich', 'Mark headings, lists, links and image texts, and show links and heading levels that changed under the same words', false)
  .option('--context <n>', 'Unchanged lines around each change', (v) => parseIntValue(v, 'context', 0, 100000), 3)
  .option('-j, --json', 'Output the side-by-side diff as JSON', false)
  .action(runDiff);

// Page list command
program
  .command('pages [target]')
  .description("List the pages of a stored audit, filtered and sorted, or export them as CSV (an audit id, or a site for its latest audit)")
  .option(
    '--filter <condition>',
    'Only pages that match, e.g. "word_count<300", "title~price", "title:empty", status=4xx,5xx, issue=<rule-id> (repeatable: all must match)',
    (value: string, previous: string[]) => [...previous, value],
    [] as string[]
  )
  .option('--view <name>', 'A ready-made filter: non-indexable, errors, redirects, not-in-sitemap, thin, slow, … (--list-fields has all)')
  .option('--search <text>', 'Only pages with this text in the URL or the title')
  .option('--columns <names>', 'Columns to show, comma-separated (--list-fields has all)')
  .option('--sort <field>', 'Order by a field; a - before it puts the largest first, e.g. --sort=-response_ms')
  .option('--limit <n>', 'Most pages listed (default: 50 in a table, all in csv and json)', (v) => parseIntValue(v, 'limit', 1, 10_000_000))
  .option('--offset <n>', 'Pages to skip', (v) => parseIntValue(v, 'offset', 0, 10_000_000), 0)
  .option('--format <format>', 'Output format: table, json, csv', (v) => parseEnum(v, 'format', ['table', 'json', 'csv'] as const), 'table')
  .option('--delimiter <name>', 'CSV delimiter: comma, semicolon (Excel with a decimal comma, as in Turkish), tab', (v) => parseEnum(v, 'delimiter', ['comma', 'semicolon', 'tab'] as const), 'comma')
  .option('-o, --output <path>', 'Write to a file')
  .option('--list-fields', 'Show every column, filter and view', false)
  .action(runPages);

// Structured data of one page
program
  .command('schema <url>')
  .description("Show a page's structured data as a tree, with what schema.org or Google's rich result documentation finds wrong in it (from a stored audit)")
  .option('--audit <id>', "Audit to read, or a site for its latest one (default: the latest of the URL's own site)")
  .option('--rendered', 'Read the page as the browser rendered it, on an audit made with --render', false)
  .option('--issues', 'Only the issues, without the tree', false)
  .option('--source <name>', 'Only the issues of one of them: schema.org, google', (v) => parseEnum(v, 'source', ['schema.org', 'google'] as const))
  .option('--format <format>', 'Output format: table, json, csv (one row per issue)', (v) => parseEnum(v, 'format', ['table', 'json', 'csv'] as const), 'table')
  .option('--delimiter <name>', 'CSV delimiter: comma, semicolon (Excel with a decimal comma, as in Turkish), tab', (v) => parseEnum(v, 'delimiter', ['comma', 'semicolon', 'tab'] as const), 'comma')
  .option('-o, --output <path>', 'Write to a file')
  .action(runSchema);

// Link lists
program
  .command('links [target]')
  .description("List the links to a page of a stored audit (--in) or on it (--out); with only --broken, a site's broken links and the pages that carry them; with --all, every link of a site")
  .option('--audit <id>', "Audit to read, or a site for its latest one (default: the latest of the URL's own site, else the latest that links to it)")
  .option('--in', 'Links to the page (default)')
  .option('--out', 'Links on the page')
  .option('--broken', 'Only broken links; without --in or --out, those of the whole site')
  .option('--all', 'Every link of the whole site, filtered by the options below')
  .option('--list <what>', 'With --all: links (each one, the default), targets (each linked URL) or anchors (each text), with how many links and pages', (v) => parseEnum(v, 'list', LINK_LISTS))
  .option('--target <url>', 'With --all: only links to exactly this URL')
  .option('--anchor <text>', 'With --all: only links with exactly this text')
  .option('--without-anchor', 'With --all: only links without a text')
  .option('--type <type>', 'Only these: link, image (an image is the link), canonical, redirect', (v) => parseEnum(v, 'type', LINK_TYPES))
  .option('--rel <rel>', 'Only these: followed, nofollow, sponsored, ugc', (v) => parseEnum(v, 'rel', LINK_RELS))
  .option('--scope <scope>', 'Only links to the site itself or to others: internal, external', (v) => parseEnum(v, 'scope', LINK_SCOPES))
  .option('--check <result>', 'Only links whose target is ok, broken, unverified, not-checked, or a redirect', (v) => parseEnum(v, 'check', [...LINK_CHECKS, 'redirect'] as const))
  .option('--placement <place>', 'Only links in the content, or in the navigation (nav, header, footer)', (v) => parseEnum(v, 'placement', LINK_PLACEMENTS))
  .option('--status <code>', 'Only this status, 404 or 4xx: of the linking page with --in, else of the linked URL')
  .option('--search <text>', 'Only links with this text in the URL or the anchor text')
  .option('--self', "Include the page's links to itself")
  .option('--via-redirects', 'Include, among the links to a page, those to a URL that redirects to it')
  .option('--repeated', 'Include links read again on a URL that only redirects to the page carrying them')
  .option('--sort <field>', 'position, url, anchor, status or type; with only --broken: pages, links, url or status; with --all also source, and targets, anchors or nofollow where the list has them. A - before it puts the largest first, e.g. --sort=-status')
  .option('--limit <n>', 'Most rows listed (default: 50 in a table, all in csv, tsv and json)', (v) => parseIntValue(v, 'limit', 1, 100_000_000))
  .option('--offset <n>', 'Rows to skip', (v) => parseIntValue(v, 'offset', 0, 100_000_000), 0)
  .option('--format <format>', 'Output format: table, json, csv, tsv', (v) => parseEnum(v, 'format', ['table', 'json', 'csv', 'tsv'] as const), 'table')
  .option('--delimiter <name>', 'CSV delimiter: comma, semicolon (Excel with a decimal comma, as in Turkish), tab', (v) => parseEnum(v, 'delimiter', ['comma', 'semicolon', 'tab'] as const), 'comma')
  .option('-o, --output <path>', 'Write to a file')
  .action(runLinks);
// Issues by folder
program
  .command('folders [target]')
  .description('Where the issues of a stored audit are: pages, fails and top checks per host and folder (an audit id, or a site for its latest audit)')
  .option('--folder <path>', 'Open one folder: example.com/blog, or /blog for an audit of one host')
  .option('--depth <n>', 'Levels of folders shown (default: 2, hosts and their first folders; 1 with --folder)', (v) => parseIntValue(v, 'depth', 1, 20))
  .option('--rule <ids>', 'Count only these checks, comma-separated')
  .option('--category <ids>', 'Count only the checks of these categories, comma-separated')
  .option('--affected', 'Leave out folders without an issue', false)
  .option('--sort <field>', 'pages, affected, share, fails, warnings or name; a - before it puts the largest first, e.g. --sort=-share')
  .option('--limit <n>', 'Most folders in each list (default: 20 in a table, all in csv and json)', (v) => parseIntValue(v, 'limit', 1, 10_000_000))
  .option('--offset <n>', 'Folders to skip', (v) => parseIntValue(v, 'offset', 0, 10_000_000), 0)
  .option('--format <format>', 'Output format: table, json, csv', (v) => parseEnum(v, 'format', ['table', 'json', 'csv'] as const), 'table')
  .option('--delimiter <name>', 'CSV delimiter: comma, semicolon, tab', (v) => parseEnum(v, 'delimiter', ['comma', 'semicolon', 'tab'] as const), 'comma')
  .option('-o, --output <path>', 'Write to a file')
  .action(runFolders);

// Duplicate groups
program
  .command('duplicates [target]')
  .description('Groups of pages with the same or similar content, title, description or H1, and whether a canonical settles them (an audit id, or a site for its latest audit)')
  .option('--kind <kinds>', 'Only these, comma-separated: content, near, title, description, h1')
  .option('--state <state>', 'Only groups that are open, canonicalised or not-competing (unknown for old audits)')
  .option('--group <id>', 'One group with all its pages')
  .option('--page <url>', 'Groups this page is in')
  .option('--search <text>', 'Only groups with this text in a URL or in what they share')
  .option('--members <n>', 'Most pages listed per group (default: 5 in a table, all in csv and json)', (v) => parseIntValue(v, 'members', 1, 10_000_000))
  .option('--limit <n>', 'Most groups listed (default: 20 in a table, all in csv and json)', (v) => parseIntValue(v, 'limit', 1, 10_000_000))
  .option('--offset <n>', 'Groups to skip', (v) => parseIntValue(v, 'offset', 0, 10_000_000), 0)
  .option('--format <format>', 'Output format: table, json, csv', (v) => parseEnum(v, 'format', ['table', 'json', 'csv'] as const), 'table')
  .option('--delimiter <name>', 'CSV delimiter: comma, semicolon, tab', (v) => parseEnum(v, 'delimiter', ['comma', 'semicolon', 'tab'] as const), 'comma')
  .option('-o, --output <path>', 'Write to a file')
  .action(runDuplicates);

// The files the pages use
program
  .command('files [target]')
  .description('The images, scripts and stylesheets the pages of a stored audit use: status, size, and on how many pages (an audit id, or a site for its latest audit)')
  .option('--kind <kind>', 'Only this kind: image, script or style')
  .option('--check <state>', 'Only files that are ok, broken, redirect (they redirect), unverified (asked, no usable answer) or not-checked (never asked)')
  .option('--scope <scope>', 'own: on the audited site or a subdomain of it; other: on another site')
  .option('--search <text>', 'Only files with this text in the URL')
  .option('--file <url>', 'One file, with all the pages that use it')
  .option('--status <code>', 'Only this status, 404 or 4xx; none for no answer, or not asked')
  .option('--file-format <format>', 'Only this format, e.g. jpeg, svg, js; none when it is not known')
  .option('--host <host>', 'Only files on this host')
  .option('--bytes <range>', 'Only files of this size in bytes, e.g. 102400- for 100 KB or more; none when it is not known')
  .option('--pages <range>', 'Only files that this many pages use, e.g. 1-1 or 101-')
  .option('--sort <field>', 'pages, bytes, status or url; a - before it puts the largest first, e.g. --sort=-bytes (default: -pages)')
  .option('--uses <n>', 'Most pages listed per file (default: 10 in json, none in a table, all with --file; csv has the first)', (v) => parseIntValue(v, 'uses', 0, 10_000_000))
  .option('--limit <n>', 'Most files listed (default: 50 in a table, all in csv and json)', (v) => parseIntValue(v, 'limit', 1, 100_000_000))
  .option('--offset <n>', 'Files to skip', (v) => parseIntValue(v, 'offset', 0, 100_000_000), 0)
  .option('--format <format>', 'Output format: table, json, csv', (v) => parseEnum(v, 'format', ['table', 'json', 'csv'] as const), 'table')
  .option('--delimiter <name>', 'CSV delimiter: comma, semicolon, tab', (v) => parseEnum(v, 'delimiter', ['comma', 'semicolon', 'tab'] as const), 'comma')
  .option('-o, --output <path>', 'Write to a file')
  .action(runFiles);

// The crawl in numbers
program
  .command('reports [target]')
  .description('A stored audit in numbers and distributions, beside the crawl before it: pages, indexability, links, redirects, content, duplicates, social tags, languages, speed, files, AI crawlers (an audit id, or a site for its latest audit)')
  .option('--section <ids>', 'Only these, comma-separated: pages, indexability, links, redirects, content, duplicates, social, languages, speed, files, ai')
  .option('--against <audit>', 'Compare with this audit instead of the completed crawl before; none for no comparison')
  .option('--top <n>', 'Rows of a ranking (default: 10)', (v) => parseIntValue(v, 'top', 1, 1000))
  .option('--format <format>', 'Output format: table, json, csv', (v) => parseEnum(v, 'format', ['table', 'json', 'csv'] as const), 'table')
  .option('--delimiter <name>', 'CSV delimiter: comma, semicolon, tab', (v) => parseEnum(v, 'delimiter', ['comma', 'semicolon', 'tab'] as const), 'comma')
  .option('-o, --output <path>', 'Write to a file')
  .action(runReports);

// MCP server
program
  .command('mcp')
  .description('Run the seomator-audit MCP server over stdio, so AI agents can run and read audits')
  .option('--allow-private', 'Let audits reach loopback, private and link-local addresses (local and intranet sites)', false)
  .option(
    '--allow-host <host:port>',
    'Allow one private host:port without --allow-private (repeatable)',
    (value: string, previous: string[]) => [...previous, value],
    [] as string[]
  )
  .option('--config <path>', 'Config file, read at the start of every run (default: seomator.toml search)')
  .action(async (options: { allowPrivate: boolean; allowHost: string[]; config?: string }) => {
    // Imported lazily so other commands do not load the MCP SDK.
    const { startMcpServer } = await import('./mcp/server.js');
    await startMcpServer({
      allowPrivate: options.allowPrivate,
      allowHosts: options.allowHost,
      ...(options.config && { config: options.config }),
    });
  });

// Explain command
program
  .command('explain [rule-id]')
  .description('Explain what a rule checks, how much it counts and how to configure it')
  .option('--list [category]', 'List every rule id, or the ids in one category')
  .option('--json', 'Output as JSON', false)
  .action(runExplain);

// Config command
program
  .command('config [key] [value]')
  .description('View or modify configuration')
  .option('--global', 'Modify global settings', false)
  .option('--local', 'Modify local settings', false)
  .option('--list', 'Show all config values', false)
  .option('--config <path>', 'With validate: check this file instead of searching for seomator.toml')
  .option('--json', 'With validate: print the result as JSON', false)
  .option('--force', 'When setting a value: replace a settings file that is damaged, and keep it as a .bak', false)
  .action(runConfig);

// Database management command
const dbCommand = program
  .command('db')
  .description('Database management commands');

dbCommand
  .command('migrate')
  .description('Migrate JSON files to SQLite databases')
  .option('--dry-run', 'Preview migration without making changes', false)
  .option('--archive', 'Move the original JSON files aside after migrating', false)
  // Kept so existing scripts keep parsing. Not archiving is the default now,
  // because `analyze` and `report` still read those JSON files.
  .option('--no-backup', 'Deprecated: originals are kept unless --archive')
  .action(runDbMigrate);

dbCommand
  .command('stats')
  .description('Show database statistics')
  .option('-v, --verbose', 'Show detailed statistics', false)
  .action(runDbStats);

dbCommand
  .command('html <audit> [url]')
  .description("Print the stored HTML of one page of an audit, or list the audit's stored pages")
  .option('--rendered', 'The browser-rendered DOM instead of the HTML as served (audits with --render)', false)
  .option('-o, --output <path>', 'Write the HTML to a file')
  .option('-j, --json', 'Output as JSON', false)
  .action(runDbHtml);

dbCommand
  .command('prune')
  .description('Delete stored audits, with their page HTML, after showing them')
  .option('--older-than <age>', 'Only audits that ended longer ago than this, such as 90d, 12w or 48h', parseAge)
  .option('--keep-latest <n>', 'Keep the newest n completed audits of each domain', (v) => parseIntValue(v, 'keep-latest', 1, 100000))
  .option('--dry-run', 'Show what would be deleted, and delete nothing', false)
  .option('-y, --yes', 'Delete without asking', false)
  .action(runDbPrune);

dbCommand
  .command('restore')
  .description('Restore from backup (rollback migration)')
  .action(runDbRestore);

// Self command (diagnostics)
const selfCommand = program
  .command('self')
  .description('Self-diagnostics and maintenance');

selfCommand
  .command('doctor')
  .description('Check system setup and dependencies')
  .option('-v, --verbose', 'Show detailed output', false)
  .action(runSelfDoctor);

selfCommand
  .command('update')
  .description('Update SEOmator and the seo-audit skill to the latest version')
  .option('--check', 'Only report: exit 0 when current, 1 when an update exists, 2 when the check failed', false)
  .option('--json', 'Output as JSON', false)
  .action(runSelfUpdate);

// Started in the background by the daily update check; not for people
selfCommand
  .command('__refresh-update-cache', { hidden: true })
  .action(runRefreshCommand);

// Skill command: the agent skill that drives this CLI
const skillCommand = program
  .command('skill')
  .description('Install or update the seo-audit agent skill for this version');

skillCommand
  .command('install')
  .description('Install the seo-audit skill (default: ~/.claude/skills/seo-audit)')
  .option('--project', 'Install into ./.claude/skills/seo-audit instead', false)
  .option('--dir <path>', 'Install into this folder instead')
  .option('--replace', 'Replace a copy installed by another tool, keeping a backup', false)
  .option('--json', 'Output as JSON', false)
  .action((options) => runSkillInstall(options));

skillCommand
  .command('update')
  .description('Update every installed copy of the skill to match this version')
  .option('--dir <path>', 'Update only this folder')
  .option('--json', 'Output as JSON', false)
  .action((options) => runSkillUpdate(options));

// Once a day, in the background: learn whether a newer version exists
installUpdateCheck();

program.parseAsync().catch((error: unknown) => {
  // Commander has already printed its message; only the exit code is ours.
  if (error instanceof CommanderError) {
    process.exit(error.exitCode === 0 ? 0 : 2);
  }
  if (process.env[DEBUG_ENV]) console.error(error);
  emitCommandError({ json: wantsJson(process.argv.slice(2)), ...describeUncaught(error) });
});
