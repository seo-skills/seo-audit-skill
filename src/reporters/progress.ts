import ora, { type Ora } from 'ora';
import cliProgress from 'cli-progress';
import chalk from 'chalk';
import type { CategoryResult, RuleResult, RuleStatus } from '../types.js';
import type { RunStep } from '../audit/auditor-options.js';
import type { LinkCheckProgress } from '../audit/check-progress.js';
import { aboutTime, checkCounts, givenUpWords, timeWords, waitReason } from '../audit/check-words.js';
import type { CrawlProgress, StatusCheckProgress } from '../crawler/crawler.js';
import { getCategoryById } from '../categories/index.js';
import { getRuleCount } from '../rules/registry.js';
import { hasCategoryScore } from '../scoring/category-score.js';

/** Whether a bar or a spinner draws on stderr: in a pipe or a log neither shows anything */
const isTerminal = (): boolean => process.stderr.isTTY === true && process.stderr.columns !== 0;

/** Where nothing redraws, how often a line says how far the link checks are */
const CHECK_LINE_EVERY_MS = 60_000;

/**
 * Progress reporter using ora spinners and cli-progress bars
 * Provides real-time feedback during audit execution
 */
export class ProgressReporter {
  private spinner: Ora | null = null;
  private progressBar: cliProgress.SingleBar | null = null;
  /** The crawl phase's own bar, replaced by `progressBar` once scoring starts */
  private crawlBar: cliProgress.SingleBar | null = null;
  private categoryResults: Map<string, CategoryResult> = new Map();
  /** What the link checks wrote a line about: each host waited for, and each given up */
  private readonly checksSaid = new Set<string>();
  private checkLineAt = 0;
  private isJsonMode: boolean;
  private isCrawlMode: boolean;
  private isVerbose: boolean;

  /**
   * `json` means "stdout carries a document for a program to parse", which is
   * true of `--format json` and `--format llm` alike. It is not about JSON.
   * Callers that read it as JSON-only let progress output print into the middle
   * of an XML report.
   */
  constructor(options: { json?: boolean; crawl?: boolean; verbose?: boolean } = {}) {
    this.isJsonMode = options.json ?? false;
    this.isCrawlMode = options.crawl ?? false;
    this.isVerbose = options.verbose ?? false;
  }

  /**
   * Check if we should show progress (either not JSON mode, or verbose mode)
   */
  private shouldShowProgress(): boolean {
    return !this.isJsonMode || this.isVerbose;
  }

  /**
   * Log to stderr (for verbose mode in JSON output)
   */
  private log(message: string): void {
    if (this.isJsonMode && this.isVerbose) {
      process.stderr.write(message + '\n');
    } else if (!this.isJsonMode) {
      console.log(message);
    }
  }

  /**
   * Start the audit progress display
   * Note: Banner is now rendered separately before this is called
   */
  start(): void {
    if (!this.shouldShowProgress()) {
      return;
    }
    // Banner already shows URL, just add spacing
    this.log('');
  }

  /**
   * Called when a category audit starts
   */
  onCategoryStart(_categoryId: string, categoryName: string): void {
    if (!this.shouldShowProgress()) {
      return;
    }

    // In verbose JSON mode, just log to stderr (no spinner)
    if (this.isJsonMode && this.isVerbose) {
      this.log(chalk.yellow(`Auditing ${categoryName}...`));
      return;
    }

    // A per-category spinner would fight the page progress bar for the same
    // terminal line during a crawl.
    if (this.isCrawlMode) {
      return;
    }

    this.spinner?.stop();
    this.spinner = this.makeSpinner(`Auditing ${categoryName}...`);
  }

  private makeSpinner(text: string): Ora {
    return ora({
      text: chalk.yellow(text),
      spinner: 'dots',
      // ora counts the lines to erase as text width / terminal width. A terminal
      // that reports 0 columns (some embedded and IDE terminals) made that
      // Infinity, and every frame erased lines forever. Print plain lines there.
      ...(process.stderr.columns === 0 && { isEnabled: false }),
    }).start();
  }

  /**
   * A part of the run starts (see `RunStep`). In a terminal the live bar or a
   * spinner names it; elsewhere it is one line on stderr, so that a run in a
   * log or one that writes its report to a file does not look stuck. The
   * caller leaves it out where stderr is to stay quiet.
   */
  onStep({ step, pages }: RunStep): void {
    const ofPages = this.isCrawlMode ? ` of ${pages} page${pages === 1 ? '' : 's'}` : '';
    const message = {
      fetch: 'fetching the page',
      render: 'loading the page in a browser',
      'site-files': 'reading robots.txt and the sitemap',
      crawl: `crawling up to ${pages} page${pages === 1 ? '' : 's'}`,
      checks: `checking the links and images${ofPages}`,
      rules: `running the rules${ofPages && ofPages.replace(' of', ' on')}`,
    }[step];
    const bar = this.progressBar ?? this.crawlBar;
    if (bar) bar.update({ url: message });
    // The console says both itself: the crawl's heading, a line for each category
    const isSaid = !this.isJsonMode && (step === 'crawl' || (step === 'rules' && !this.isCrawlMode));
    if (isSaid || (bar && isTerminal())) return;
    // `-v` writes lines of its own while it goes
    if (!isTerminal() || (this.isJsonMode && this.isVerbose)) {
      process.stderr.write(`${chalk.dim(`  ${message}`)}\n`);
      return;
    }
    if (this.spinner) this.spinner.text = chalk.yellow(message);
    else this.spinner = this.makeSpinner(message);
  }

  /** A line of its own on stderr, above a live spinner */
  note(line: string): void {
    this.spinner?.clear();
    console.error(line);
  }

  /**
   * Called when a rule completes
   */
  onRuleComplete(_ruleId: string, ruleName: string, result: RuleResult): void {
    if (!this.shouldShowProgress()) {
      return;
    }

    const statusIcon = this.getStatusIcon(result.status);

    // In verbose JSON mode, log each rule to stderr
    if (this.isJsonMode && this.isVerbose) {
      this.log(`  ${statusIcon} ${ruleName}`);
      return;
    }

    if (this.spinner) {
      this.spinner.text = chalk.yellow(`Auditing... ${statusIcon} ${ruleName}`);
    }
  }

  /**
   * Called when a category audit completes
   */
  onCategoryComplete(
    categoryId: string,
    categoryName: string,
    result: CategoryResult
  ): void {
    if (!this.shouldShowProgress()) {
      return;
    }

    this.categoryResults.set(categoryId, result);

    if (this.spinner) {
      this.spinner.stop();
      this.spinner = null;
    }

    // In crawl mode this fires once per category *per page*, so an 8-page crawl
    // printed 160 unlabelled category rows and a 100-page crawl printed 2000.
    // The page progress bar is the crawl-mode display, and the final report
    // prints the full breakdown, so per-page rows are noise on top of both.
    if (this.isCrawlMode) {
      return;
    }

    // Print category result line
    this.printCategoryResult(categoryName, result);
  }

  /**
   * Print a single category result with pass/fail indicators
   */
  private printCategoryResult(
    categoryName: string,
    result: CategoryResult
  ): void {
    const scored = hasCategoryScore(result);
    const scoreColor = scored ? this.getScoreColor(result.score) : chalk.gray;
    const scoreStr = (scored ? `${result.score}` : '–').padStart(3);

    const passStr = chalk.green(`${result.passCount} passed`);
    const warnStr = result.warnCount > 0 ? chalk.yellow(`, ${result.warnCount} warnings`) : '';
    const failStr = result.failCount > 0 ? chalk.red(`, ${result.failCount} failed`) : '';
    // Reported separately from warnings so a 100 alongside a list of skipped
    // checks reads as "nothing measured them" rather than "nothing is wrong".
    const notMeasured = result.notMeasuredCount ?? 0;
    const skipStr = notMeasured > 0 ? chalk.gray(`, ${notMeasured} not measured`) : '';

    this.log(
      `  ${this.getCategoryIcon(result)} ${categoryName.padEnd(20)} ` +
      `${scoreColor(scoreStr)} ${passStr}${warnStr}${failStr}${skipStr}`
    );
  }

  /**
   * Get icon for category based on result
   */
  private getCategoryIcon(result: CategoryResult): string {
    if (result.failCount > 0) {
      return chalk.red('\u2717'); // Cross mark
    }
    if (result.warnCount > 0) {
      return chalk.yellow('\u26A0'); // Warning
    }
    return chalk.green('\u2713'); // Check mark
  }

  /**
   * Get status icon for a rule result
   */
  private getStatusIcon(status: RuleStatus): string {
    switch (status) {
      case 'not-measured':
        return chalk.gray('–');
      case 'pass':
        return chalk.green('\u2713');
      case 'warn':
        return chalk.yellow('\u26A0');
      case 'fail':
        return chalk.red('\u2717');
    }
  }

  /**
   * Get chalk color function based on score
   */
  private getScoreColor(score: number): (text: string) => string {
    if (score >= 90) return chalk.green;
    if (score >= 70) return chalk.yellow;
    return chalk.red;
  }

  /**
   * Start the bar of `analyze`: the pages are in a stored crawl, so none is
   * fetched and their number is known.
   */
  startAnalysisProgress(pages: number): void {
    if (!this.shouldShowProgress()) return;
    this.log('');
    this.log(chalk.bold(`Analyzing ${pages} stored ${pages === 1 ? 'page' : 'pages'}...`));
    this.log('');
    if (this.isJsonMode) return;
    this.progressBar = this.makeBar('Auditing ');
    this.progressBar.start(Math.max(pages, 1), 0, { url: 'Starting...' });
  }

  /**
   * Start crawl progress bar
   */
  startCrawlProgress(totalPages: number): void {
    if (!this.shouldShowProgress()) {
      return;
    }

    this.log('');
    this.log(chalk.bold(`Crawling and auditing up to ${totalPages} pages...`));
    this.log(
      chalk.gray(`(Each page runs ${getRuleCount()} SEO checks across 20 categories)`)
    );
    this.log('');

    // In verbose JSON mode, don't use progress bar (use simple logs)
    if (this.isJsonMode && this.isVerbose) {
      return;
    }

    // The crawl runs to completion before a single page is scored, so this
    // bar covers the fetching. Without it the display sat at 0/N for the
    // whole crawl and then filled in a second.
    this.crawlBar = this.makeBar('Crawling ');
    this.crawlBar.start(totalPages, 0, { url: 'Starting...' });
  }

  /**
   * The external-link check is starting.
   *
   * While a bar or spinner owns the terminal line, the notice goes into it: a
   * line written beside a live bar cuts it in two and leaves a broken copy
   * of the bar on screen. With nothing live, it is a line of its own.
   */
  onExternalLinks(count: number): void {
    const message = `checking ${count} external link${count === 1 ? '' : 's'}`;
    const bar = this.progressBar ?? this.crawlBar;
    if (bar) {
      bar.update({ url: message });
      if (isTerminal()) return;
    }
    if (this.spinner) {
      this.spinner.text = chalk.yellow(message);
      return;
    }
    process.stderr.write(`${chalk.dim(`  ${message}`)}\n`);
  }

  /**
   * The status checks after the page crawl are running: other forms pages
   * linked an audited page in, then sitemap URLs the crawl did not reach.
   *
   * Under a Crawl-delay they can take minutes while no page moves, so the
   * live bar says what it is waiting on, as for external links. With nothing
   * live, a line when they start and one when they end.
   */
  onStatusChecks(progress: StatusCheckProgress): void {
    const what = progress.kind === 'sitemap-urls' ? 'sitemap URLs' : 'link forms';
    const message = `${progress.done ? 'checked' : 'checking'} ${what}: ${progress.checked} of ${progress.total}`;
    const bar = this.progressBar ?? this.crawlBar;
    if (bar) {
      bar.update({ url: message });
      if (isTerminal()) return;
    }
    if (this.spinner) {
      this.spinner.text = chalk.yellow(message);
      return;
    }
    if (progress.checked === 0 || progress.done) process.stderr.write(`${chalk.dim(`  ${message}`)}\n`);
  }

  /**
   * The links and images are being checked: how far they are, and the host
   * most requests wait for. The live bar or the spinner is redrawn each time.
   * Elsewhere a line says when a host is first waited for and when one is
   * given up, and once a minute how far the checks are.
   */
  onLinkChecks(progress: LinkCheckProgress): void {
    const now = Date.now();
    const { timeLeft } = progress;
    const time = timeLeft && `${aboutTime(timeLeft.ms)} left`;
    const counts = checkCounts(progress);
    const checking = `checking ${counts}${time ? `, ${time}` : ''}`;
    const [wait, ...others] = progress.waits;
    const left = wait?.until ? `, ${Math.max(0, Math.ceil((wait.until - now) / 1000))} s left` : '';
    const waiting = wait && `${waitReason(wait)}${left}${others.length > 0 ? ` (and ${others.length} more)` : ''}`;
    const bar = this.progressBar ?? this.crawlBar;
    // The wait first: the end of a long line is cut at the terminal's width
    const live = waiting ? `${waiting} | ${time ? `${time}, ` : ''}${counts}` : checking;
    if (bar) bar.update({ url: live });
    else if (this.spinner) this.spinner.text = chalk.yellow(live);
    if ((bar || this.spinner) && isTerminal()) {
      if (timeLeft && !this.checksSaid.has('time')) this.note(chalk.dim(`  ${timeWords(timeLeft)}`));
      if (timeLeft) this.checksSaid.add('time');
      return;
    }

    const lines: string[] = [];
    const sayOnce = (key: string, line: string) => {
      if (!this.checksSaid.has(key)) lines.push(line);
      this.checksSaid.add(key);
    };
    for (const each of progress.waits) {
      const seconds = each.until ? `, ${Math.max(0, Math.ceil((each.until - now) / 1000))} s` : '';
      sayOnce(`${each.host} ${each.reason}`, `waiting: ${waitReason(each)}${seconds}`);
    }
    if (timeLeft) sayOnce('time', timeWords(timeLeft));
    for (const host of progress.givenUp) sayOnce(`${host.host} given up`, givenUpWords(host));
    this.checkLineAt ||= now;
    if (now - this.checkLineAt >= CHECK_LINE_EVERY_MS && !progress.done) {
      this.checkLineAt = now;
      lines.push(`${checking}${waiting ? `; ${waiting}` : ''}`);
    }
    for (const line of lines) process.stderr.write(`${chalk.dim(`  ${line}`)}\n`);
  }

  /** Build a page bar with the shared format */
  private makeBar(label: string): cliProgress.SingleBar {
    return new cliProgress.SingleBar(
      {
        // The agent's orange, as on the dashboard's progress bar
        format: `${label} ` + chalk.hex('#FE5000')('{bar}') + ' {percentage}% | {value}/{total} pages | {url}',
        barCompleteChar: '\u2588',
        barIncompleteChar: '\u2591',
        hideCursor: true,
      },
      cliProgress.Presets.shades_classic
    );
  }

  /**
   * Report crawl discovery progress, before any page has been scored.
   *
   * The target grows as links are found, so the bar is re-targeted rather
   * than allowed to jump backwards.
   */
  onCrawlProgress(progress: CrawlProgress): void {
    if (!this.shouldShowProgress()) {
      if (this.spinner && !progress.done) this.spinner.text = chalk.yellow(`crawling: ${progress.crawled} of ${progress.total} pages`);
      return;
    }

    if (this.isJsonMode && this.isVerbose) {
      if (progress.done) {
        this.log(chalk.gray(`  crawled ${progress.crawled} pages`));
      }
      return;
    }

    if (!this.crawlBar) return;

    this.crawlBar.setTotal(Math.max(progress.total, 1));
    this.crawlBar.update(progress.crawled, {
      url: this.truncateUrl(progress.currentUrl || '…'),
    });

    if (progress.done) {
      this.crawlBar.stop();
      this.crawlBar = null;
      console.log();
      // Now the page count is known, so the scoring bar has a real target.
      this.progressBar = this.makeBar('Auditing ');
      this.progressBar.start(Math.max(progress.crawled, 1), 0, { url: 'Starting...' });
    }
  }

  /** Shorten a URL to fit on the progress line */
  private truncateUrl(url: string): string {
    const maxUrlLength = 50;
    return url.length > maxUrlLength ? url.substring(0, maxUrlLength - 3) + '...' : url;
  }

  /**
   * Update crawl progress
   */
  onPageComplete(url: string, pageNumber: number, totalPages: number): void {
    if (!this.shouldShowProgress()) {
      if (this.spinner) this.spinner.text = chalk.yellow(`running the rules: ${pageNumber} of ${totalPages} pages`);
      return;
    }

    const displayUrl = this.truncateUrl(url);

    // In verbose JSON mode, log to stderr
    if (this.isJsonMode && this.isVerbose) {
      this.log(chalk.gray(`  [${pageNumber}/${totalPages}] ${displayUrl}`));
      return;
    }

    if (this.progressBar) {
      this.progressBar.update(pageNumber, { url: displayUrl });

      if (pageNumber >= totalPages) {
        this.progressBar.stop();
        this.progressBar = null;
        console.log();
      }
    }
  }

  /**
   * Render the category tree with results
   */
  renderCategoryTree(): void {
    if (!this.shouldShowProgress() || this.categoryResults.size === 0) {
      return;
    }

    this.log('');
    this.log(chalk.bold('Category Results:'));
    this.log('');

    for (const [categoryId, result] of this.categoryResults) {
      const category = getCategoryById(categoryId);
      if (!category) continue;

      const icon = this.getCategoryIcon(result);
      const scored = hasCategoryScore(result);
      const scoreColor = scored ? this.getScoreColor(result.score) : chalk.gray;

      this.log(`${icon} ${chalk.bold(category.name)} - ${scoreColor(scored ? `${result.score}/100` : 'not measured')}`);

      // Show individual rule results
      for (const ruleResult of result.results) {
        const ruleIcon = this.getStatusIcon(ruleResult.status);
        const indent = '    ';
        this.log(`${indent}${ruleIcon} ${ruleResult.message}`);
      }

      this.log('');
    }
  }

  /**
   * Stop any active progress indicators
   */
  stop(): void {
    if (this.crawlBar) {
      this.crawlBar.stop();
      this.crawlBar = null;
    }
    if (this.spinner) {
      this.spinner.stop();
      this.spinner = null;
    }
    if (this.progressBar) {
      this.progressBar.stop();
      this.progressBar = null;
    }
  }
}
