import chalk from 'chalk';
import { spawn } from 'child_process';
import * as path from 'path';
import { fileURLToPath } from 'url';
import * as fs from 'fs';
import { createServer, generateToken, type Route } from '../dashboard/server.js';
import { createReadRoutes } from '../dashboard/api.js';
import { createPageRoutes } from '../dashboard/pages-api.js';
import { createLinkRoutes } from '../dashboard/links-api.js';
import { createSiteReportRoutes } from '../dashboard/site-reports-api.js';
import { createSiteViewRoutes } from '../dashboard/site-views-api.js';
import { createHtmlRoutes } from '../dashboard/html-api.js';
import { createRunRoutes } from '../dashboard/run-api.js';
import { EventHub } from '../dashboard/events.js';
import { AuditSession } from '../dashboard/audit-session.js';
import { findWebAssets } from '../dashboard/static.js';
import { writeServeFile, removeServeFile, getServeFilePath } from '../dashboard/token.js';
import { getAuditsDatabase, closeAuditsDatabase } from '../storage/audits-db/index.js';
import { getGlobalDir } from '../storage/paths.js';
import { getVersion } from '../version.js';
import { tildePath } from '../shared/tilde-path.js';
import { projectRun, projectSettings } from '../dashboard/project-settings.js';
import { configuredHtmlPolicy } from '../config/storage-policy.js';
import { emitNotice } from '../update/check.js';

/** Where the docs for a given failure live */
// The README's dashboard troubleshooting headings, as the npm page renders them
const DOCS = 'https://www.npmjs.com/package/@seomator/seo-audit';

export interface ServeOptions {
  port: number;
  open: boolean;
  verbose: boolean;
  /** The seomator.toml runs started here read, instead of the folder's own */
  config?: string;
  /** Start an audit of this URL as soon as the server is listening */
  audit?: string;
  crawl?: boolean;
  maxPages?: number;
  cwv?: boolean;
  categories?: string[];
  mobile?: boolean;
  simulateInteraction?: boolean;
  /** False with `--no-check-sitemap-urls`: the crawl skips its sitemap URL checks */
  checkSitemapUrls?: boolean;
  /** False with `--no-crawl-sitemap-urls`: sitemap URLs no link led to are checked, not audited */
  crawlSitemapUrls?: boolean;
  includeSubdomains?: boolean;
  hosts?: string[];
  excludeHosts?: string[];
  maxPagesPerHost?: number;
  phoneLayout?: boolean;
}

/** Where this build's files sit, whether running from source or from dist */
function distDirectory(): string {
  // At runtime this file is bundled into dist/cli.js, so its own directory is
  // dist/. Running from source (vitest, tsx) it is src/commands/.
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.basename(here) === 'commands' ? path.resolve(here, '../../dist') : here;
}

/** A source checkout has a src/ directory beside package.json */
function isSourceCheckout(): boolean {
  return fs.existsSync(path.resolve(distDirectory(), '../src'));
}

/** How the CLI was started, so messages suggest the right command */
function invocation(): 'npx' | 'global' {
  return process.env['npm_command'] === 'exec' ? 'npx' : 'global';
}

/** Open the dashboard in the default browser; a failure is only a warning */
function openBrowser(url: string): void {
  if (process.env['BROWSER'] === 'none') return;

  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];

  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {
      console.log(chalk.dim(`  Could not open a browser. Visit ${url}`));
    });
    child.unref();
  } catch {
    console.log(chalk.dim(`  Could not open a browser. Visit ${url}`));
  }
}

/**
 * Run the local dashboard.
 *
 * Resolves when the server has stopped, so the CLI process stays alive for as
 * long as it is listening.
 */
export async function runServe(options: ServeOptions): Promise<void> {
  const dataDir = getGlobalDir();
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.accessSync(dataDir, fs.constants.W_OK);
  } catch (error) {
    console.error(chalk.red(`Cannot use the data directory ${tildePath(dataDir)}:`));
    console.error(`  ${error instanceof Error ? error.message : String(error)}`);
    console.error(chalk.dim('  Set SEOMATOR_HOME to a writable path.'));
    console.error(chalk.dim(`  See: ${DOCS}#data-directory`));
    process.exitCode = 1;
    return;
  }

  const distDir = distDirectory();
  const assets = findWebAssets(distDir);
  if (!assets.available) {
    if (isSourceCheckout()) {
      console.log(
        chalk.yellow('  Web assets are not built — serving /api only.') +
          chalk.dim(' Run `npm run build`, or `npm run web:dev` for the Vite loop.')
      );
    } else {
      console.error(chalk.red(`Web assets are missing from this install (${assets.root}).`));
      console.error(chalk.dim(`  Reinstall: npm install -g @seomator/seo-audit@${getVersion()}`));
      console.error(chalk.dim(`  See: ${DOCS}#missing-web-assets`));
      process.exitCode = 1;
      return;
    }
  }

  const configFile = options.config === undefined ? undefined : path.resolve(options.config);
  const project = projectSettings(configFile);
  if (project.problem && configFile) {
    // Asked for by name, so a dashboard whose every run is refused is no answer
    console.error(chalk.red(project.problem));
    process.exitCode = 2;
    return;
  }

  const token = generateToken();
  const startedAt = Date.now();
  const session = new AuditSession({
    source: 'dashboard',
    project: () => projectRun(configFile),
    htmlPolicy: () => configuredHtmlPolicy(configFile),
  });
  const events = new EventHub({ session });

  // The index route describes the table it lives in, so the array is created
  // first and the handler reads it through a closure.
  const routes: Route[] = [];
  routes.push(
    ...createReadRoutes({
      db: () => getAuditsDatabase(),
      capabilities: session.capabilities,
      startedAt,
      invocation: invocation(),
      projectSettings: (earlier) => projectSettings(configFile, earlier),
      routes: () => routes,
    }),
    ...createHtmlRoutes({ db: () => getAuditsDatabase() }),
    ...createPageRoutes({ db: () => getAuditsDatabase() }),
    ...createLinkRoutes({ db: () => getAuditsDatabase() }),
    ...createSiteReportRoutes({ db: () => getAuditsDatabase() }),
    ...createSiteViewRoutes({ db: () => getAuditsDatabase() }),
    ...createRunRoutes({ session, events })
  );

  const { server } = createServer({
    routes,
    distDir,
    token,
    verbose: options.verbose,
  });

  const listening = await new Promise<{ port: number } | Error>((resolve) => {
    server.once('error', (error: NodeJS.ErrnoException) => resolve(error));
    server.listen(options.port, '127.0.0.1', () => {
      const address = server.address();
      resolve({ port: typeof address === 'object' && address ? address.port : options.port });
    });
  });

  if (listening instanceof Error) {
    const error = listening as NodeJS.ErrnoException;
    if (error.code === 'EADDRINUSE') {
      console.error(chalk.red(`Port ${options.port} is in use.`));
      console.error(chalk.dim(`  Try: seomator serve --port ${options.port + 1}`));
      console.error(chalk.dim(`  See: ${DOCS}#port-in-use`));
    } else {
      console.error(chalk.red(`Could not start the dashboard: ${error.message}`));
      console.error(chalk.dim(`  See: ${DOCS}#startup`));
    }
    process.exitCode = 1;
    return;
  }

  const { port } = listening;
  const url = `http://127.0.0.1:${port}`;
  writeServeFile({ port, token, pid: process.pid, startedAt: new Date(startedAt).toISOString() });

  console.log();
  console.log(`  ${chalk.bold('SEOmator dashboard')} → ${chalk.cyan(url)}`);
  console.log(chalk.dim(`  Token: ${token}`));
  console.log(chalk.dim(`  Agents: read it from ${tildePath(getServeFilePath())}, send it as X-SEOmator-Token.`));
  if (project.file && !project.problem) console.log(chalk.dim(`  Runs use ${project.file}.`));
  console.log(chalk.dim('  Press Ctrl-C to stop.'));
  // The audits can be read all the same; only a new run is refused
  if (project.problem) console.error(chalk.yellow(`  No audit can start here yet. ${project.problem.replaceAll('\n', '\n  ')}`));
  for (const warning of project.warnings) console.error(chalk.yellow(`  Config warning: ${warning}`));
  console.log();
  // It runs for hours, so the update notice comes now rather than at exit
  if (process.stderr.isTTY) emitNotice('serve');

  if (options.open && assets.available) openBrowser(url);

  // `serve --audit <url>` starts a run without anyone touching the UI, so a
  // script can hand a colleague a link to a running audit.
  if (options.audit) {
    try {
      session
        .start({
          url: options.audit,
          ...(options.crawl !== undefined && { crawl: options.crawl }),
          ...(options.maxPages !== undefined && { maxPages: options.maxPages }),
          ...(options.cwv !== undefined && { measureCwv: options.cwv }),
          ...(options.categories && { categories: options.categories }),
          ...(options.mobile !== undefined && { mobile: options.mobile }),
          ...(options.simulateInteraction !== undefined && { simulateInteraction: options.simulateInteraction }),
          ...(options.checkSitemapUrls === false && { checkSitemapUrls: false }),
          ...(options.crawlSitemapUrls === false && { crawlSitemapUrls: false }),
          ...(options.includeSubdomains && { includeSubdomains: true }),
          ...(options.hosts && { hosts: options.hosts }),
          ...(options.excludeHosts && { excludeHosts: options.excludeHosts }),
          ...(options.maxPagesPerHost !== undefined && { maxPagesPerHost: options.maxPagesPerHost }),
          ...(options.phoneLayout && { phoneLayout: true }),
        })
        .catch(() => {
          // Reported through the run state, which the dashboard is showing.
        });
      console.log(chalk.dim(`  Auditing ${options.audit} — follow it at ${url}/run`));
    } catch (error) {
      console.error(chalk.yellow(`  Could not start the audit: ${error instanceof Error ? error.message : error}`));
    }
  }

  await new Promise<void>((resolve) => {
    let stopping = false;

    const shutdown = (): void => {
      if (stopping) {
        // A second signal means the user is done waiting.
        process.exit(130);
      }
      stopping = true;
      console.log(chalk.dim('\n  Stopping…'));

      removeServeFile();
      // A run in flight would otherwise keep fetching after the user asked to
      // stop, and an open event stream is a live connection that `close()`
      // waits on — so both go first.
      session.cancel();
      events.closeAll();
      server.close(() => {
        try {
          closeAuditsDatabase();
        } catch {
          // Already closed
        }
        resolve();
      });
      // An idle keep-alive socket would hold close() open indefinitely.
      server.closeAllConnections();
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });
}
