import type {
  AuditContext,
  AuditResult,
  AuditRunOptions,
  CategoryDefinition,
  CategoryResult,
  PageMetrics,
} from '../types.js';
import { createAuditContext, type CrawledPage } from '../crawler/index.js';
import { applyRender, buildSitePageInfo } from '../crawler/crawler.js';
import { fetchSitemap } from '../crawler/sitemap.js';
import { finalUrlOf, stripUserinfo } from '../crawler/url-filter.js';
import type { CustomResults } from '../custom/custom-checks.js';
import type { ReplayManifest } from '../net/replay.js';
import type { UrlService } from '../net/url-service.js';
import { collectMetrics } from '../pages/page-metrics.js';
import { buildPageSnapshot } from '../pages/page-snapshot.js';
import { renderCoverage } from '../render/time-limit.js';
import { loadAllRules } from '../rules/loader.js';
import { applyScoreCaps, pageCaps, readPageFacts, siteCaps, type PageFacts } from '../scoring/score-caps.js';
import { buildAuditResult, withTallies } from '../scoring/scoring.js';
import { refuseCredentialedUrl, throwIfAborted } from '../shared/errors.js';
import { listsPage } from '../site/address-scheme.js';
import type { ExternalLinksExtras } from '../site/external-links.js';
import type { AuditFiles } from '../site/file-records.js';
import type { AuditLinks } from '../site/page-links.js';
import { pageRecord, type PageRecord } from '../site/page-record.js';
import { summarizeResources } from '../site/resources.js';
import type { PageHtml } from './audit-recorder.js';
import { newAuditRun, type AuditRun } from './audit-run.js';
import { resolveAuditorOptions, type AuditorOptions, type ResolvedAuditorOptions, type RunStep } from './auditor-options.js';
import { isUnreadShell, robotsCoverage } from './coverage-counts.js';
import { type FileGaps, crawlCoverage, crawlExtras } from './crawl-result.js';
import type { PhaseReading } from './crawl-phases.js';
import { applyCertificate, applyRobots, applySitemapData, htmlOf, readRobots, type SiteFiles } from './page-context.js';
import { fetchSinglePage, renderSinglePage, type SinglePageRender } from './page-render.js';
import { pagesToCheck, PageScorer, scoreDuringCrawl } from './page-scorer.js';
import { askForPage } from './request-checks.js';
import { RuleRunner } from './rule-runner.js';
import { RuleSelection } from './rule-selection.js';
import { imageDelay } from './run-images.js';
import { createUrlService, datingBadCertificate, openLinkCache, underNetPolicy } from './run-network.js';
import { buildRunProfile } from './run-profile.js';
import { SiteCrawl } from './site-crawl.js';
import { timeSlowPagesAgain } from './slow-pages.js';

export type {
  OnCategoryStartCallback,
  OnCategoryCompleteCallback,
  OnRuleCompleteCallback,
  OnPageCompleteCallback,
  OnCrawlProgressCallback,
  AuditorOptions,
  ExternalLinksOptions,
  RunStep,
} from './auditor-options.js';
export type { PhaseReading, CrawlPhases } from './crawl-phases.js';
export type { LinkCheckProgress } from './check-progress.js';
export { markSitemapDiscoverySources } from './coverage-counts.js';

/** A run while it goes on: its URL service is open */
type LiveRun = AuditRun & { urls: UrlService };

/**
 * Main Auditor class for running SEO audits.
 *
 * It says what an audit does and in which order; each step lives in a file of
 * its own beside this one (`site-crawl.ts`, `page-scorer.ts`, `rule-runner.ts`).
 */
export class Auditor {
  private readonly options: ResolvedAuditorOptions;
  private readonly rules: RuleSelection;
  private readonly runner: RuleRunner;
  private rulesLoaded = false;
  /** The current run, or the last one: what the getters read */
  private run: AuditRun;
  /** The last single-page audit's HTML; see `getPageHtml` */
  private pageHtml: PageHtml | undefined;
  /** The last replayed run's manifest; see `getReplayManifest` */
  private replayManifest: ReplayManifest | undefined;

  constructor(options: AuditorOptions = {}) {
    this.options = resolveAuditorOptions(options);
    this.rules = new RuleSelection(this.options);
    this.runner = new RuleRunner(this.rules, this.options);
    this.run = newAuditRun(this.options, this.rules);
  }

  /**
   * Ensure rules are loaded before running audit
   */
  private async ensureRulesLoaded(): Promise<void> {
    if (!this.rulesLoaded) {
      await loadAllRules();
      this.rulesLoaded = true;
    }
  }

  /**
   * Run a single-page audit
   * @param url - URL to audit
   * @returns AuditResult for the page
   */
  async audit(url: string): Promise<AuditResult> {
    refuseCredentialedUrl(url);
    return this.inRun(url, (run) => datingBadCertificate(url, run.urls, () => this.auditSinglePage(url, run)));
  }

  /**
   * Give `fn` a run of its own, under the network policy of `siteUrl`: one URL
   * service for all of it, with the link cache open when
   * `externalLinks.cacheTtlDays` asks for one, both closed after.
   *
   * @param crawl - A crawl's requests at once to its own site, and where the
   *        start URL's redirect trace is counted
   */
  private inRun<T>(
    siteUrl: string,
    fn: (run: LiveRun) => Promise<T>,
    crawl?: { ownConcurrency: number; trace: PhaseReading }
  ): Promise<T> {
    const inPolicy = async (): Promise<T> => {
      const previous = this.run.urls;
      const opened = openLinkCache(this.options.externalLinks);
      const urls = createUrlService(siteUrl, this.options, this.options.externalLinks.cache ?? opened ?? null, crawl?.ownConcurrency);
      const run: AuditRun = newAuditRun(this.options, this.rules, urls);
      this.run = run;
      try {
        return await fn(run as LiveRun);
      } finally {
        urls.close();
        opened?.close();
        run.urls = previous;
      }
    };
    return underNetPolicy(siteUrl, this.options, (manifest) => (this.replayManifest = manifest), inPolicy, crawl?.trace);
  }

  /**
   * Enrich audit context with robots.txt, sitemap data, both read from the
   * origin that served the page
   */
  private async enrichContext(context: AuditContext, run: AuditRun): Promise<void> {
    const origin = new URL(finalUrlOf(context)).origin;
    // robots.txt first: its Sitemap lines are where sitemaps are found. Given
    // the run's timeout, as a crawl gives it: every robots rule reads this
    // one answer, so a slow file must not read as a missing one
    const robots = await readRobots(origin, this.options);
    applyRobots(context, robots, this.options.staging);
    const sitemapData = await fetchSitemap(origin, context.robotsTxtContent, this.options.signal);
    run.siteFiles = { robots, sitemap: sitemapData };
    applySitemapData(context, sitemapData);
  }

  /**
   * The last replayed run's manifest: every request it had no recording
   * for. Undefined after a live run.
   */
  getReplayManifest(): ReplayManifest | undefined {
    return this.replayManifest;
  }

  private async auditSinglePage(url: string, run: LiveRun): Promise<AuditResult> {
    throwIfAborted(this.options.signal);
    const step = (name: RunStep['step']) => this.options.onStep?.({ step: name, pages: 1 });
    step('fetch');
    await this.ensureRulesLoaded();

    const fetchResult = await fetchSinglePage(url, this.options);
    // Core Web Vitals and the rendered DOM, if enabled
    if (this.options.measureCwv) step('render');
    const rendered: SinglePageRender = this.options.measureCwv ? await renderSinglePage(url, this.options) : {};

    // Create audit context
    const context = createAuditContext(url, fetchResult, rendered.render?.cwv ?? {});
    if (this.options.signal) {
      context.signal = this.options.signal;
    }
    context.urls = run.urls;
    context.now = run.startedAt;

    // Enrich with robots.txt, sitemap, and rendered DOM
    step('site-files');
    await Promise.all([this.enrichContext(context, run), applyCertificate(context, this.rules, run.urls)]);
    const { render, ...browserSaw } = rendered;
    if (render) applyRender(context, render);
    Object.assign(context, browserSaw);

    // Run all categories
    step('checks');
    await askForPage(run, context, this.rules, this.options);
    await timeSlowPagesAgain(run, [context], this.rules, this.options);
    run.urls.tryGivenUpAgain();
    step('rules');
    const everyResult = await this.runAllCategories(context);
    const metrics = collectMetrics(everyResult.flatMap((category) => category.results));
    const categoryResults = everyResult.map((category) => withTallies(category, this.options.includePassed));
    run.custom.runPage(context);
    const facts = readPageFacts(context);
    const crawled: CrawledPage = { url, context };
    this.pageHtml = htmlOf(context);
    run.records.keepOnlyPage(crawled, {
      ...pageRecord(crawled, 0, {
        info: buildSitePageInfo(crawled, facts.robotsDisallowed),
        depth: 0,
        render: this.options.measureCwv,
        ...(context.sitemapUrls && { inSitemap: listsPage(context.sitemapUrls, [url, context.finalUrl ?? url]) }),
      }),
      domNodes: metrics['dom_nodes'] ?? null,
      metrics,
    });
    await run.records.settleLinks(undefined, context.externalLinks, run.urls);
    run.records.settleFiles(context.fileCheck);

    // Build the final result, then hold the score down for any condition the
    // category average cannot express (see score-caps.ts)
    const timestamp = new Date().toISOString();
    const result = buildAuditResult(
      stripUserinfo(url),
      categoryResults,
      this.rules.categories,
      timestamp,
      1,
      buildPageSnapshot(context),
      this.runProfile(false, 1, 1),
      {
        pages: [stripUserinfo(url)],
        detail: 'per-page',
        ...(context.finalUrl !== undefined && { finalUrls: { [stripUserinfo(url)]: stripUserinfo(context.finalUrl) } }),
        ...robotsCoverage(context.robotsTxt),
        ...renderCoverage([context]),
        ...(isUnreadShell(context) && { shellPages: 1 }),
      }
    );
    result.pageMetrics = run.records.metrics();
    if (run.externalLinks) result.extras = { ...result.extras, externalLinks: run.externalLinks };
    if (!run.custom.empty) result.extras = { ...result.extras, custom: run.custom.results() };
    const resources = summarizeResources(
      [{ url: stripUserinfo(url), ledger: context.resourceLedger, assets: context.assets }],
      { now: run.startedAt }
    );
    if (resources) result.extras = { ...result.extras, resources };
    return applyScoreCaps(result, pageCaps(facts, { staging: this.options.staging }));
  }

  /**
   * Run audit with crawling (multiple pages)
   * @param url - Starting URL to crawl from
   * @param maxPages - Maximum number of pages to crawl
   * @param concurrency - Number of concurrent requests
   * @returns AuditResult with aggregated scores
   */
  async auditWithCrawl(
    url: string,
    maxPages = 10,
    concurrency = 3
  ): Promise<AuditResult> {
    refuseCredentialedUrl(url);
    this.pageHtml = undefined;
    // The site's own requests get a pool sized like the crawl's per-host limit
    const ownConcurrency = Math.max(1, Math.min(concurrency, this.options.perHostConcurrency ?? concurrency));
    // The start URL's redirect trace counts in the crawl's first part
    const trace: PhaseReading = { ms: 0, requests: 0 };
    return this.inRun(
      url,
      (run) => datingBadCertificate(url, run.urls, () => this.auditCrawl(run, url, maxPages, concurrency, trace)),
      { ownConcurrency, trace }
    );
  }

  private async auditCrawl(run: LiveRun, url: string, maxPages: number, concurrency: number, trace: PhaseReading): Promise<AuditResult> {
    throwIfAborted(this.options.signal);
    this.options.onStep?.({ step: 'crawl', pages: maxPages });
    await this.ensureRulesLoaded();

    const { urls } = run;
    const deadline = this.options.maxDurationMs !== undefined ? Date.now() + this.options.maxDurationMs : undefined;
    const scorer = new PageScorer(run, this.rules, this.runner, this.options);
    const startFacts = new WeakMap<CrawledPage, PageFacts>();
    const early = scoreDuringCrawl((page, index) => scorer.scoreAlone(crawler, page, index, startFacts));
    const askImages = run.images.askDuringCrawl(urls);
    // The crawl reads robots.txt once its start page has answered, from the
    // origin it settles on; the pages, the sitemap and the score caps read
    // that same reading.
    const request = { url, maxPages, concurrency, ...(deadline !== undefined && { deadline }) };
    const crawl = new SiteCrawl(request, this.options, urls, (page, index) => {
      askImages(page);
      return early.ready(page, index);
    });
    const { crawler, sitemapCap } = crawl;
    // A run that fails leaves no page being scored, and no image asked, behind it
    const stopEarly = async (error: unknown): Promise<never> => {
      crawler.releaseRest();
      await Promise.all([early.stop(), run.images.finishEarly()]);
      throw error;
    };

    const readSite = () =>
      crawl.run((files) => {
        run.siteFiles = files;
      });
    const crawled = await run.phases.time('crawl', readSite, trace).catch(stopEarly);
    crawler.releaseRest();
    const { crawledPages, robots, sitemapData, site, hostSites } = crawled;

    // A URL that redirected off the crawl's host landed on another site's
    // page, and a file is no page: counted in the coverage, never scored
    const onSite = crawledPages.filter((page) => !page.offHost && !page.notHtml);

    // Enrich each crawled page context with shared data
    for (const crawledPage of onSite) {
      if (crawledPage.context) {
        const own = hostSites?.get(crawler.siteOf(crawledPage)?.host ?? '');
        applyRobots(crawledPage.context, own?.robots ?? robots, this.options.staging);
        crawledPage.context.site = own?.site ?? site;
        crawledPage.context.urls = urls;
        crawledPage.context.now = run.startedAt;
        if (this.options.signal) {
          crawledPage.context.signal = this.options.signal;
        }
        applySitemapData(crawledPage.context, own?.sitemap ?? sitemapData);
      }
    }

    // The start page is found by its key. Its facts for the score cap are
    // read while scoring has its document open, not parsed again after
    const start = onSite.find((page) => site.normalize(page.url) === site.entryUrl && !page.error && !page.redirectLoop);

    run.images.limits = {
      ...(deadline !== undefined && { deadline }),
      hostDelayMs: imageDelay(crawler.getReport(), this.options.perHostDelayMs),
    };

    // The rest of the rules, now that the whole site is known
    const position = new Map(crawledPages.map((page, index) => [page, index]));
    const describe = (page: CrawledPage) =>
      pageRecord(page, position.get(page)!, {
        info: crawler.infoOf(page),
        render: this.options.measureCwv,
        site,
        inSitemap: site.discoverySourceByUrl?.get(site.normalize(page.url))?.has('sitemap') === true,
      });
    let fileGaps: FileGaps = {};
    const allCategoryResults = await scorer
      .finish(
        onSite,
        {
          waitForEarly: early.finish,
          position: (page) => position.get(page)!,
          describe,
          settle: async () => {
            for (const page of crawledPages) if (page.offHost || page.notHtml) run.records.recordPage(describe(page), [], page);
            await run.records.settleLinks(site, onSite.find((page) => page.context?.externalLinks)?.context.externalLinks, run.urls);
            const files = onSite.find((page) => page.context?.fileCheck)?.context.fileCheck;
            fileGaps = { ...files?.notAsked, notListed: run.records.settleFiles(files) };
          },
        },
        (page) => {
          if (page === start && !startFacts.has(page)) startFacts.set(page, readPageFacts(page.context));
        }
      )
      .catch(stopEarly);

    // Build the final result, then cap it if search engines cannot index the
    // start page. A site-wide block always reaches it; averaged with the
    // pages behind it, it moved the score by a point (see score-caps.ts).
    const timestamp = new Date().toISOString();
    const report = crawler.getReport();
    const coverage = crawlCoverage(crawled, onSite, report, { maxPages, sitemapCap, shellPages: run.shellPages, fileGaps });
    const built = buildAuditResult(
      stripUserinfo(url),
      allCategoryResults,
      this.rules.categories,
      timestamp,
      onSite.length,
      undefined,
      this.runProfile(true, maxPages, concurrency),
      coverage
    );
    const gaps = coverage.rateLimited + coverage.failed + coverage.notFetched > 0 || report.stoppedByDeadline || report.stoppedByMemory === true;
    built.completionState = gaps ? 'completed-with-gaps' : 'completed';
    built.pageMetrics = run.records.metrics();
    built.extras = crawlExtras(crawled, onSite, report, run);

    // The score cap judges where the start page was served from against the
    // robots.txt of the origin the crawl settled on
    if (!start) return built;
    return applyScoreCaps(
      built,
      siteCaps(startFacts.get(start) ?? readPageFacts(start.context), start.url, { staging: this.options.staging })
    );
  }

  /** The links of a single-page audit, or of a crawl run with `keepLinks`; a recorder gets a crawl's instead */
  getPageLinks(): AuditLinks | undefined {
    return this.run.records.links();
  }

  /** The files of a single-page audit's page, or of a crawl's run with `keepLinks`; a recorder gets a crawl's instead */
  getPageFiles(): AuditFiles | undefined {
    return this.run.records.files();
  }

  /** The HTML of the page the last `audit()` read. A crawl hands its pages' HTML to the recorder instead. */
  getPageHtml(): PageHtml | undefined {
    return this.pageHtml;
  }

  /** The robots.txt and sitemaps the last run read; undefined when it did not get that far */
  getSiteFiles(): SiteFiles | undefined {
    return this.run.siteFiles;
  }

  /** The numbers the last run measured on each page it checked, in crawl order */
  getPageMetrics(): PageMetrics[] {
    return this.run.records.metrics();
  }

  /** What the last run recorded about each page, in crawl order */
  getPageRecords(): PageRecord[] {
    return this.run.records.list();
  }

  /**
   * Run every category across multiple pages and aggregate the rule results.
   *
   * Each category's score is the weighted average over every rule result from
   * every page, so a rule that fails on 3 of 50 pages drags the category down
   * proportionally rather than deciding it outright.
   *
   * `seomator analyze` calls this for the pages of a stored crawl. A live
   * crawl scores its pages as they arrive and ends in `PageScorer.finish`.
   *
   * A parked page (see `crawler/park.ts`) is parsed when its rules start and
   * released when they end, so only the pages being scored hold a document.
   *
   * @param pages - Pages to audit; entries with an `error` are skipped
   * @param afterPage - Called after each scored page's rules, while its
   *        document is still open: the one place to read more from it
   * @returns One CategoryResult per audited category
   */
  async auditPages(pages: CrawledPage[], afterPage?: (page: CrawledPage) => void): Promise<CategoryResult[]> {
    const position = new Map(pages.map((page, index) => [page, index]));
    const finish = (run: AuditRun) =>
      new PageScorer(run, this.rules, this.runner, this.options).finish(
        pages,
        {
          position: (page) => position.get(page)!,
          describe: (page) => pageRecord(page, position.get(page)!, page.context?.site && { site: page.context.site }),
          settle: async () => {
            const read = pages.find((page) => page.context?.site)?.context;
            await run.records.settleLinks(read?.site, read?.externalLinks, run.urls);
            run.records.settleFiles(pages.find((page) => page.context?.fileCheck)?.context.fileCheck);
          },
        },
        afterPage
      );
    // `seomator analyze` calls this outside a run: it gets a service of its
    // own, and the same network policy an audit of that site would have, so a
    // stored page linking to a private address cannot make this machine ask it
    const first = this.run.urls ? undefined : pagesToCheck(pages)[0];
    return first ? this.inRun(first.url, finish) : finish(this.run);
  }

  /** The last run's external link report, for a caller building its own result */
  getExternalLinksReport(): ExternalLinksExtras | undefined {
    return this.run.externalLinks;
  }

  /** The last run's custom check results, when it had any */
  getCustomResults(): CustomResults | undefined {
    const { custom } = this.run;
    return custom.empty ? undefined : custom.results();
  }

  /**
   * Run all categories against an audit context
   * @param context - The audit context to run rules against
   * @returns Array of CategoryResult
   */
  async runAllCategories(context: AuditContext): Promise<CategoryResult[]> {
    return this.runner.runCategories(context, { kind: 'all' });
  }

  /** The `rule_options` values this run used that differ from the defaults */
  getRunRuleOptions(): Record<string, Record<string, unknown>> | undefined {
    return this.rules.changedOptions();
  }

  /**
   * The options this audit ran with, recorded on the result.
   *
   * Public so that a run stored while it runs has its whole profile from the
   * start: one cut short never gets a result to read it from.
   */
  runProfile(crawl: boolean, maxPages: number, concurrency: number): AuditRunOptions {
    return buildRunProfile(this.options, this.rules.changedOptions(), { crawl, maxPages, concurrency });
  }

  /**
   * Get the categories that will be audited
   */
  getCategoriesToAudit(): CategoryDefinition[] {
    return this.rules.categories;
  }
}

/**
 * Create an Auditor instance with options
 * @param options - Auditor configuration options
 * @returns Configured Auditor instance
 */
export function createAuditor(options?: AuditorOptions): Auditor {
  return new Auditor(options);
}

/**
 * How a run with these options is measured: what its result will carry in
 * `run`, known before the run starts. Every surface stores this with the
 * audit's row when it creates it.
 */
export function runProfileOf(
  options: AuditorOptions,
  run: { crawl: boolean; maxPages: number; concurrency: number }
): AuditRunOptions {
  return new Auditor(options).runProfile(run.crawl, run.maxPages, run.concurrency);
}
