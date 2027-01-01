import {
  type FetchResult,
  redirectFailureError,
  createAuditContext,
  startPageProblem,
} from './fetcher.js';
import { throwIfAborted, rethrowIfAborted, AuditError } from '../shared/errors.js';
import type { SitePageInfo, SiteContext } from '../types.js';
import { CrawlUrlFilter, type UrlFilter } from './url-filter.js';
import type { RobotsSnapshot } from './robots.js';
import { isHeadersOverflow, requestFailureWords } from '../net/failure-words.js';
import { failureOf, type RequestPace } from '../net/url-service.js';
import { parkPage } from './park.js';
import { OldGenerationWatch, processOldGenerationLimit } from './heap.js';
import { isHtmlAnswer } from './html-answer.js';
import { CrawlScope, hostOf } from './scope.js';
import {
  crawlerOptions,
  type CrawlerOptions,
  type CrawledPage,
  type CrawlReport,
  type CrawledHost,
  type PageRenderResult,
  type StatusCheckProgress,
  type StatusCounts,
} from './crawl-types.js';
import { type CrawlLanding, crawlLanding } from './landing.js';
import {
  HEAP_STOP_RATIO,
  MAX_CRAWL_DELAY_MS,
  LOOK_AGAIN_AFTER_MS,
  scoringReserve,
  MAX_RATE_LIMIT_RETRIES,
  NO_ANSWER,
  NO_ANSWER_WAIT_MS,
} from './crawl-limits.js';
import type { CrawlDelayNotice } from './preflight.js';
import { fileContext, applyRender, emptyContext, buildSitePageInfo } from './site-page-info.js';
import { rateLimitedMessage } from './rate-limit.js';
import { HostPacing } from './host-pacing.js';
import { CrawledHosts } from './crawled-hosts.js';
import { PageQueue, type TakenPage } from './page-queue.js';
import { LinkDiscovery, isNonHtmlResource } from './link-discovery.js';
import { atOrigin } from '../site/address-scheme.js';
import { FirstAnswers } from './first-answers.js';
import { fetchStartPage } from './start-page.js';
import { IdleWorkers } from './idle-workers.js';
import { checkStatuses, checksReserveMs, type StatusCheckResult } from './status-checks.js';
import { buildSiteGraph } from './site-graph.js';
import { emptyReport, closeReport } from './crawl-report.js';

// What other folders import from here; inside this folder, import from the file that defines it
export type {
  CrawlProgress,
  PageRenderResult,
  CrawlerOptions,
  CrawledHost,
  CrawlWaiting,
  StatusCheckProgress,
  CrawlReport,
  CrawledPage,
} from './crawl-types.js';
export { MAX_RATE_LIMIT_RETRIES, NOT_HTML_SAMPLE } from './crawl-limits.js';
export { rateLimitedMessage, parseRetryAfter } from './rate-limit.js';
export { type CrawlDelayNotice, countedChecks, type CrawlPreflight, preflightCrawl } from './preflight.js';
export { applyRender, notHtmlAnswers, buildSitePageInfo } from './site-page-info.js';

/**
 * Queue-based crawler with concurrency control.
 *
 * The class runs the crawl: its workers, each page's fetch and what follows
 * from its answer. What it works with is kept by subject beside it:
 * `host-pacing.ts` (when a request may start, back-off, giving a host up),
 * `crawled-hosts.ts` (each host's robots.txt), `page-queue.ts` (which page is
 * next, the page budget), `link-discovery.ts` (what a page's links and tags
 * add), `first-answers.ts`, `status-checks.ts`, `site-graph.ts` and
 * `crawl-report.ts`.
 */
export class Crawler {
  /** Normalised entry URL, the root of the depth measurement */
  private entryUrl = '';
  private options: CrawlerOptions;
  private results: CrawledPage[] = [];
  /** Each fetched page's record for the site graph, taken before it was parked */
  private pageInfo = new WeakMap<CrawledPage, SitePageInfo>();
  /** Links on the pages fetched so far; the site graph will hold them all */
  private linksSeen = 0;
  /** Workers waiting for a running page to finish */
  private readonly idle: IdleWorkers;
  /** The memory guard's reading of the heap, while the queue runs */
  private heapWatch: OldGenerationWatch | undefined;
  private urlFilter: UrlFilter;
  /** Where the start URL landed; set once its fetch answered */
  private landing: CrawlLanding | null = null;
  private readonly scope: CrawlScope;
  private report: CrawlReport = emptyReport();
  /** When each host may be asked next, and which were given up */
  private readonly pacing: HostPacing;
  /** The hosts requested, each with its robots.txt */
  private readonly hosts: CrawledHosts;
  /** The class of each result's first answer, by index, and how many have each */
  private statusOf: Array<keyof StatusCounts> = [];
  private byStatus = noStatuses();
  /** What is left to fetch, and the page budget */
  private readonly queue: PageQueue;
  /** What each page's links and tags add to the queue */
  private readonly discovery: LinkDiscovery;
  /** Pages whose one request got no answer, each with how many answers its host had given by then */
  private unanswered: Array<{ url: string; key: string; answersThen: number }> = [];
  /** Those asked once more after the crawl (see `askUnansweredAgain`) */
  private readonly askedLate = new Set<string>();
  /** What each exact URL requested or checked answered first; see `SiteContext.formStatus` */
  private readonly answers: FirstAnswers;

  /**
   * The turns of the requests that are not pages: link checks, what rules
   * ask, sitemaps. They share each host's queue with its pages. A host that
   * asks for no gap has them limited by the requests in flight alone.
   */
  readonly pace: RequestPace;

  /** What the last crawl could not do */
  getReport(): CrawlReport {
    return this.report;
  }

  /** The last crawl's robots.txt reading; null before its start page answered */
  getRobotsSnapshot(): RobotsSnapshot | null {
    return this.hosts.startRobots;
  }

  /** Where the last crawl's start URL landed; null before it answered */
  getLanding(): CrawlLanding | null {
    return this.landing;
  }

  constructor(options: Partial<CrawlerOptions> = {}) {
    this.options = crawlerOptions(options);
    this.scope = options.scope ?? new CrawlScope();

    // Initialize URL filter with provided options
    this.urlFilter = new CrawlUrlFilter(options.urlFilter);

    this.pacing = new HostPacing(this.options, this.scope, (host) => this.hosts.has(host));
    this.pace = this.pacing.pace;
    this.hosts = new CrawledHosts(this.options, this.scope, this.pacing);
    this.queue = new PageQueue(this.options, this.scope, this.pacing, (url) => this.normalizeUrl(url), () => this.results.length);
    this.discovery = new LinkDiscovery(this.scope, this.urlFilter, this.queue, (url) => this.hosts.matcherFor(url));
    this.answers = new FirstAnswers(this.options.urlService);
    this.idle = new IdleWorkers(this.options.signal);
    this.queue.reset(this.report);
    this.discovery.reset(this.report);
  }

  /**
   * Settle where the crawl lives, once the start URL has answered: the
   * landing origin when the redirect stayed within the site (see
   * {@link adoptsLanding}), else the start URL's. Then read that origin's
   * robots.txt, once, and apply its Crawl-delay.
   *
   * A robots.txt that is missing (4xx) or could not be read (5xx, timeout)
   * permits everything here, the same posture every other crawler takes;
   * the rules that judge robots.txt targets tell the two apart.
   */
  private async settleOrigin(startUrl: string, landed: string): Promise<void> {
    this.landing = crawlLanding(startUrl, landed);
    const { origin, adopted } = this.landing;
    const host = new URL(origin).host;
    this.scope.settle(host);
    this.pacing.settle(host);
    // The page the start URL landed on is the start page: a link to it is
    // not a new page to fetch, and it is where the crawl entered the site
    if (adopted) {
      const landedKey = this.normalizeUrl(landed);
      this.queue.adoptLanding(landedKey);
      this.discovery.recordSource(landedKey, 'entry');
    }

    if (!this.hosts.reads()) {
      this.hosts.addStartUnread(origin);
      return;
    }
    const robots = await this.hosts.read(origin);
    this.hosts.addStart(origin, robots);
    this.applyCrawlDelay(origin);
    // The start page was requested before the delay was known: the next
    // request to this host still waits the delay out after it
    this.pacing.keepDistance(host, Math.max(this.options.perHostDelayMs ?? 0, this.pacing.crawlDelayMs));
  }

  /**
   * The host a page belongs to, with the robots.txt that governs it. Null
   * for a crawl of one host, whose pages all read {@link getRobotsSnapshot}.
   */
  siteOf(page: Pick<CrawledPage, 'url' | 'context'>): CrawledHost | null {
    return this.hosts.siteOf(page);
  }

  /** The hosts requested so far, the start host first */
  crawledHosts(): CrawledHost[] {
    return this.hosts.list();
  }

  /**
   * Crawl starting from a URL
   * @param startUrl - URL to start crawling from
   * @param maxPages - Override max pages (optional)
   * @param concurrency - Override concurrency (optional)
   * @returns Array of CrawledPage results
   */
  async crawl(
    startUrl: string,
    maxPages?: number,
    concurrency?: number
  ): Promise<CrawledPage[]> {
    // Reset state
    this.report = emptyReport();
    this.queue.reset(this.report);
    this.discovery.reset(this.report);
    this.hosts.reset();
    this.pacing.reset();
    this.answers.reset();
    this.unanswered = [];
    this.askedLate.clear();
    this.results = [];
    this.statusOf = [];
    this.byStatus = noStatuses();
    this.pageInfo = new WeakMap();
    this.linksSeen = 0;
    this.idle.reset();
    this.landing = null;

    // Apply overrides
    if (maxPages !== undefined) {
      this.options.maxPages = maxPages;
    }
    if (concurrency !== undefined) {
      this.options.concurrency = concurrency;
    }

    // The start URL's host, until the start page answers and the crawl
    // settles on where it landed (see settleOrigin)
    try {
      const url = new URL(startUrl);
      this.scope.settle(url.host);
    } catch {
      throw new Error(`Invalid start URL: ${startUrl}`);
    }

    throwIfAborted(this.options.signal);

    // The start URL is requested as given (without its fragment and the
    // query parameters the page key drops); its key roots the depth measure
    const startForm = this.urlFilter.requestForm(startUrl);
    const normalizedStart = this.normalizeUrl(startForm);
    this.entryUrl = normalizedStart;
    this.queue.start(startForm, normalizedStart);
    this.discovery.recordSource(normalizedStart, 'entry');

    // Process queue with concurrency control
    await this.processQueue();
    await this.crawlSitemapPages();
    await this.askUnansweredAgain();

    // The other forms audited pages were linked in, asked what they answer
    await this.checkOtherForms();

    this.finishReport();
    this.reportProgress('', true);
    return this.results;
  }

  /**
   * Spend the page slots the links left on sitemap URLs nothing links to.
   *
   * Such a page keeps no depth, and is noted as unreached: the rules that ask
   * whether links lead to a page still answer that none does. A URL that gets
   * no slot, or whose turn the time limit takes, is left for the status check
   * the sitemap's URLs get anyway.
   */
  private async crawlSitemapPages(): Promise<void> {
    const list = this.options.sitemapPages;
    if (!list) return;
    while (this.results.length < this.options.maxPages && !this.report.stoppedByDeadline && !this.report.stoppedByMemory) {
      let queued = 0;
      for (const url of await list(this.crawledHosts())) {
        if (this.hasObserved(url) || !this.mayRequest(url) || isNonHtmlResource(url)) continue;
        const form = this.urlFilter.requestForm(url);
        const key = this.normalizeUrl(form);
        if (this.queue.has(key)) continue;
        this.queue.queueFromSitemap(form, key);
        queued++;
      }
      if (queued === 0) return;
      await this.processQueue();
    }
  }

  /**
   * Ask the pages that gave no answer once more, when the rest of the crawl
   * is over: a short break in the connection fails several pages in a row,
   * and only the first of them had its second request (see `mayAskAgain`).
   *
   * Only a host that has answered since is asked, and no page a third time.
   * The new answer takes the place of the old result, so it takes no page
   * slot; the links it shows are crawled as any page's are.
   */
  private async askUnansweredAgain(): Promise<void> {
    while (!this.report.stoppedByDeadline && !this.report.stoppedByMemory) {
      const { deadline } = this.options;
      if (deadline !== undefined && Date.now() >= deadline - this.checksReserveMs()) return;
      const waiting = this.unanswered;
      this.unanswered = [];
      let queued = 0;
      for (const page of waiting) {
        const state = this.pacing.state(hostOf(page.url));
        const index = this.queue.outcomes.get(page.key)?.result;
        // Another linked form of the page may have answered meanwhile
        if (state.abandoned || state.answers <= page.answersThen || index === undefined || this.results[index]?.url !== page.url) continue;
        this.pacing.countAttempt(page.url);
        this.askedLate.add(page.url);
        this.queue.askAgain(page.url, page.key);
        queued++;
      }
      if (queued === 0) return;
      await this.processQueue();
    }
  }

  /**
   * Honour the site's Crawl-delay, capped, and say what it will cost.
   *
   * Applied to the crawl's host only: the crawl stays on that host, and the
   * delay is the site's request about its own server.
   */
  private applyCrawlDelay(startUrl: string): void {
    const seconds = this.hosts.startMatcher?.crawlDelaySeconds;
    if (!this.options.respectCrawlDelay || seconds === undefined || seconds <= 0) return;
    const requestedMs = Math.round(seconds * 1000);
    const delayMs = Math.min(requestedMs, MAX_CRAWL_DELAY_MS);
    this.pacing.crawlDelayMs = delayMs;
    const spacing = Math.max(delayMs, this.options.perHostDelayMs ?? 0);
    const notice: CrawlDelayNotice = {
      host: hostOf(startUrl),
      delayMs,
      requestedMs,
      capped: requestedMs > delayMs,
      projectedMs: spacing * Math.max(0, this.options.maxPages - 1 + this.statusCheckAllowance()),
      ...(this.options.urlService && this.options.maxPages > 0 && { formChecks: this.options.maxPages }),
      ...(this.options.reservedChecks && { sitemapChecks: this.options.reservedChecks }),
    };
    this.report.crawlDelay = notice;
    this.options.onCrawlDelay?.(notice);
  }

  /** Close the report (see `closeReport`); what was still queued is dropped */
  private finishReport(): void {
    const { left, heldBack } = this.queue.close();
    closeReport(this.report, {
      results: this.results,
      maxPages: this.options.maxPages,
      left,
      heldBack,
      outOfScope: this.discovery.outOfScope,
      isUnreached: (page) => this.queue.unreached.has(this.normalizeUrl(page.url)),
      scope: this.scope,
      pacing: this.pacing,
      hosts: this.hosts,
    });
  }

  /**
   * Process the queue with concurrency control
   */
  private async processQueue(): Promise<void> {
    const workers: Promise<void>[] = [];
    // The memory guard reads the heap after each full collection, from here on
    this.heapWatch = new OldGenerationWatch();

    try {
      // Create worker promises
      for (let i = 0; i < this.options.concurrency; i++) {
        workers.push(this.worker());
      }

      // Wait for all workers to complete
      await Promise.all(workers);
    } finally {
      this.heapWatch.close();
      this.heapWatch = undefined;
    }
  }

  /**
   * Worker that processes URLs from the queue
   *
   * An empty queue only means the crawl is over when no request is still in
   * flight: a page being fetched can add links. So an idle worker waits for
   * a running page to finish and looks again, rather than leaving. Leaving
   * after a fixed pause made every crawl whose start page took longer than
   * that pause run one request at a time, whatever `concurrency` said.
   */
  private async worker(): Promise<void> {
    while (true) {
      throwIfAborted(this.options.signal);

      // Out of time: stop starting requests; what was fetched is kept. The
      // status checks after the page crawl keep their share of the limit
      if (this.options.deadline !== undefined && Date.now() >= this.options.deadline - this.checksReserveMs()) {
        this.report.stoppedByDeadline = true;
        break;
      }

      // Near the heap limit: stop starting pages; what was fetched is scored.
      // The start page is always fetched, so there is something to score.
      // Once one worker has seen it, none starts another page: a collection
      // can bring the next reading back under the line, and a crawl that went
      // on to its page limit would report a stop that never happened
      if (this.report.stoppedByMemory || (this.results.length > 0 && this.nearHeapLimit())) {
        this.report.stoppedByMemory = true;
        break;
      }

      // Nothing to start: at the page limit, or waiting on pages in flight
      // that may queue links (or another form of a page that failed)
      const next = this.queue.next();
      if (next) {
        if (this.scope.wide && this.landing && !(await this.admit(next))) continue;
        // A Crawl-delay or per-host delay can carry the wait into the share
        // kept for the status checks: the page goes back and the crawl stops
        // A page answered without a request takes no turn
        if (!this.options.isAnswered?.(next.url) && !(await this.pageTurn(next.url))) {
          this.queue.putBack(next);
          this.idle.wakeAll();
          this.report.stoppedByDeadline = true;
          break;
        }
        await this.processUrl(next);
        continue;
      }

      // Every host with a page left is waiting out a delay
      const waitMs = this.queue.soonestPageMs();
      if (waitMs !== null) {
        const deadline = this.options.deadline;
        if (this.queue.active === 0 && deadline !== undefined && Date.now() + waitMs >= deadline - this.checksReserveMs()) {
          this.report.stoppedByDeadline = true;
          break;
        }
        await this.idle.wait(waitMs);
        continue;
      }

      if (this.queue.active === 0) break;
      await this.idle.wait();
    }
  }

  /**
   * Whether a page taken from the queue may be requested, once its host's
   * robots.txt is known. A link found before that file was read is judged
   * here, and gives its page slot back when the file keeps it out, or puts
   * the host's next request too far off to reserve.
   */
  private async admit(next: TakenPage): Promise<boolean> {
    await this.hosts.prepare(next.url);
    const matcher = this.hosts.matcherFor(next.url);
    if (!next.isNew) return true;
    if (!matcher || matcher.isAllowed(next.url)) {
      // The robots.txt just read may ask for a long delay: reserving that turn
      // now would hold every other host behind it (see `PageQueue.takePage`)
      if (this.options.isAnswered?.(next.url) || this.pacing.earliestStart(next.url) - Date.now() <= LOOK_AGAIN_AFTER_MS) return true;
      this.queue.defer(next);
      return false;
    }
    this.discovery.noteRobotsBlocked(next.url);
    this.queue.turnAway(next);
    this.idle.wakeAll();
    return false;
  }

  /**
   * Wait for a page's turn. False when it would start inside the share of
   * the time limit kept for the status checks: a turn that late is not
   * taken, so its slot stays theirs, and a pause that runs into the share
   * ends the wait there.
   */
  private async pageTurn(url: string): Promise<boolean> {
    const deadline = this.options.deadline;
    if (deadline === undefined) {
      await this.pacing.waitForTurn(url);
      return true;
    }
    const stopAt = deadline - this.checksReserveMs();
    if (this.pacing.earliestStart(url) >= stopAt) return false;
    // A timer takes whole milliseconds, and the checks' share (half of the
    // limit, or a part of a check's time) need not be a whole number of them
    await this.pacing.waitForTurn(url, AbortSignal.timeout(Math.max(0, Math.ceil(stopAt - Date.now()))));
    return Date.now() < stopAt;
  }

  /**
   * Whether the old generation, as the last full collection left it, with
   * what scoring will keep for every page fetched or in flight, has passed
   * `heapStopRatio` of its limit (see `heap.ts`). What the end of a run holds
   * grows with the pages, not with the time left. Garbage does not count: V8 collects it
   * before the heap runs out. The last collection's reading may hold some,
   * so one over the line is confirmed by collecting before the crawl stops.
   */
  private nearHeapLimit(): boolean {
    const ratio = this.options.heapStopRatio ?? HEAP_STOP_RATIO;
    if (ratio >= 1 || !this.heapWatch) return false;
    const pages = this.results.length + this.queue.active;
    const room = processOldGenerationLimit() * ratio - scoringReserve(pages, this.linksSeen);
    return this.heapWatch.read() >= room && this.heapWatch.live() >= room;
  }

  /**
   * Fetch one linked form for content and place its result under its page key.
   * A new key (`taken.isNew`) had no result yet, so this fetch takes a page slot.
   */
  private async processUrl(taken: TakenPage): Promise<void> {
    const { url, isNew } = taken;
    const host = hostOf(url);
    const key = this.normalizeUrl(url);
    // Only the start page's first fetch can end the run
    const isEntry = key === this.entryUrl && isNew;
    const asked = this.options.isAnswered?.(url) !== true;
    const late = this.askedLate.has(url);
    this.queue.outcomes.startFetch(key, url);
    try {
      // Report progress
      this.reportProgress(url);
      this.options.onPageStart?.(url);

      // Fetch the page
      let fetchResult: FetchResult;
      try {
        const ask = () =>
          this.options.fetchPage!(url, this.options.timeout, {
            trackRedirects: true,
            keepRedirectFailure: true,
            ...(this.options.signal && { signal: this.options.signal }),
          });
        // One that was rate limited had its further requests already
        fetchResult = isEntry && !this.pacing.wasAskedAgain(url) ? await fetchStartPage(ask, this.startPageLimits()) : await ask();
      } catch (error) {
        // A page that failed to load is a finding; a cancelled run is not.
        rethrowIfAborted(error, this.options.signal);
        // A start page that cannot be loaded means the run could not happen,
        // as it does for a single page: scoring the failure read as a site
        // that got worse, not a job that is broken
        if (isEntry) throw error;
        const failure = failureOf(error, error instanceof AuditError && error.code === 'timeout');
        // One broken connection says nothing about the page, and a page left
        // out makes the pages it links to look unlinked: it is asked for again
        if (NO_ANSWER.has(failure) && this.pacing.mayAskAgain(url)) {
          this.pacing.keepDistance(host, NO_ANSWER_WAIT_MS);
          this.queue.requeue(taken, key);
          return;
        }
        if (NO_ANSWER.has(failure) && !this.pacing.wasAskedAgain(url)) {
          this.unanswered.push({ url, key, answersThen: this.pacing.state(host).answers });
        }
        if (late) this.answers.forget(url);
        this.answers.observe(url, { status: 0, failure, finalStatus: 0 });
        this.settle(key, { url, context: emptyContext(url), error: requestFailureWords(error) }, false, true);
        // An answer larger than is read still is one: the host works
        if (failure === 'too-large' || isHeadersOverflow(error)) this.pacing.noteSuccess(host, asked);
        else this.pacing.noteFailure(host);
        return;
      }

      if (late) this.answers.forget(url);

      // Redirects that never reach a page. At the start URL there is nothing
      // to crawl from, so the run stops naming the loop; anywhere else the
      // loop is a finding about that URL, and the crawl goes on.
      if (fetchResult.redirectFailure) {
        if (isEntry) throw redirectFailureError(url, fetchResult.redirectFailure);
        this.answers.observeFetch(url, fetchResult, 0);
        if (fetchResult.redirectFailure.kind === 'too-many') {
          this.settle(key, { url, context: emptyContext(url), error: `${url} exceeded the redirect limit` }, false, true);
          this.pacing.noteFailure(host);
          return;
        }
        this.settle(key, { url, context: createAuditContext(url, fetchResult, {}), redirectLoop: true }, false, true);
        this.pacing.noteSuccess(host, asked);
        return;
      }

      // A rate limit is the site asking us to slow down, not a client
      // error: wait and try again, and if it persists record the page as
      // rate-limited rather than score a 4xx we caused.
      if (fetchResult.statusCode === 429 || fetchResult.statusCode === 503) {
        const attempt = this.pacing.countAttempt(url);
        if (late || attempt <= MAX_RATE_LIMIT_RETRIES) this.pacing.backOff(url, fetchResult.statusCode, fetchResult.headers['retry-after'], attempt);
        // A page asked again after the crawl had its last request with that
        if (!late && attempt <= MAX_RATE_LIMIT_RETRIES) {
          this.queue.requeue(taken, key);
          return;
        }
        const state = this.pacing.state(host);
        state.rateLimitedPages++;
        this.report.rateLimitedPages.push(url);
        this.answers.observe(url, { status: fetchResult.statusCode, rateLimited: true, finalStatus: fetchResult.statusCode });
        // Says nothing about the page, so no other form is tried for it
        this.settle(
          key,
          {
            url,
            context: createAuditContext(url, fetchResult, {}),
            error: `rate-limited (HTTP ${fetchResult.statusCode})${late ? '' : ` after ${MAX_RATE_LIMIT_RETRIES} retries`}`,
            rateLimited: true,
          },
          false,
          false
        );
        this.pacing.noteFailure(host);
        if (isEntry) {
          throw new AuditError('rate-limited', rateLimitedMessage(host, fetchResult.statusCode, state.lastRetryAfterS), {
            details: { status: fetchResult.statusCode, ...(state.lastRetryAfterS !== null && { retryAfterS: state.lastRetryAfterS }) },
          });
        }
        return;
      }

      // A crawl that starts at an error page, or at something that is not a
      // page, has no site to judge: it ends as a single-page audit does
      if (isEntry) {
        const problem = startPageProblem(url, fetchResult);
        if (problem) throw problem;
      }

      if (fetchResult.statusCode >= 500) this.pacing.noteFailure(host);
      else this.pacing.noteSuccess(host, asked);

      // The start page answered: settle the crawl's origin, robots.txt and
      // Crawl-delay before any of its links is queued
      const landed = fetchResult.finalUrl ?? fetchResult.redirectChain?.at(-1)?.url ?? url;
      if (isEntry && !this.landing) {
        await this.settleOrigin(url, landed);
      }

      // A URL whose redirects left the crawl's site lands on another site's
      // page: the redirect is recorded, the page is not rendered, scored or
      // read for links. The host's `www.` form and bare name are the same
      // site, as for the start URL. The start page decides the crawl's host
      // instead (see crawlLanding), so it is never one.
      if (!isEntry && !this.scope.isSameSite(landed) && !(this.scope.wide && this.scope.covers(landed))) {
        this.answers.observeFetch(url, fetchResult, fetchResult.statusCode);
        const context = emptyContext(url);
        context.statusCode = fetchResult.statusCode;
        context.headers = fetchResult.headers;
        context.finalUrl = landed;
        if (fetchResult.redirectChain) context.redirectChain = fetchResult.redirectChain;
        const ok = fetchResult.statusCode >= 200 && fetchResult.statusCode < 300;
        this.settle(key, { url, context, offHost: true }, ok, fetchResult.statusCode >= 400);
        this.discovery.fromRedirects(context);
        return;
      }

      // The page is the host's that served it, which a redirect may have
      // reached first: that host's robots.txt is read before anything uses it
      if (this.scope.wide && this.scope.covers(landed)) {
        await this.hosts.prepare(landed);
        this.hosts.settleOrigin(landed);
      }

      // A file is not a page: a JSON answer has no title to miss. The start
      // page was turned away above when it is one, and an error answer is
      // judged as an error whatever it holds
      const answered2xx = fetchResult.statusCode >= 200 && fetchResult.statusCode < 300;
      if (!isEntry && answered2xx && !isHtmlAnswer(fetchResult.headers['content-type'], fetchResult.html)) {
        this.answers.observeFetch(url, fetchResult, fetchResult.statusCode);
        const file: CrawledPage = { url, context: fileContext(emptyContext(url), fetchResult), notHtml: true };
        this.settle(key, file, true, false);
        this.discovery.fromRedirects(file.context);
        this.pageInfo.set(file, this.infoOf(file));
        parkPage(file.context);
        return;
      }

      // Render in a browser if a renderer was provided: the form fetched,
      // not the page key, which may be a URL nobody linked
      let render: PageRenderResult | undefined;
      if (this.options.renderPage) {
        try {
          render = await this.options.renderPage(url);
        } catch (error) {
          rethrowIfAborted(error, this.options.signal);
          // Rendering failed, continue with the HTTP response alone
        }
      }

      // Create audit context. Internal means the crawl's host, which is not
      // the page's own when the start URL redirected off the site.
      const context = createAuditContext(url, fetchResult, render?.cwv ?? {}, {
        originHost: this.scope.start,
        ...(this.scope.wide && { isInternalHost: this.isInternalHost }),
      });
      if (this.options.signal) {
        context.signal = this.options.signal;
      }
      if (render) applyRender(context, render);

      // Place the result under its key: an error page lets another linked
      // form of the same page be tried
      this.answers.observeFetch(url, fetchResult, fetchResult.statusCode);
      const ok = fetchResult.statusCode >= 200 && fetchResult.statusCode < 300;
      const page: CrawledPage = { url, context };
      this.linksSeen += context.links.length;
      this.settle(key, page, ok, fetchResult.statusCode >= 400);

      // Discover new URLs from links
      this.discovery.fromLinks(context);

      // Record canonical/redirect discovery (canonical targets also get queued)
      this.discovery.fromPageSignals(context);

      // hreflang and rel=next/prev targets wait their turn
      this.discovery.fromAnnotations(context);

      // The crawl has read what it needs from the document. Its record for
      // the site graph is taken now, and the page is parked until scoring
      // reads it again (see park.ts)
      this.pageInfo.set(page, this.infoOf(page));
      const index = this.queue.outcomes.get(key)?.result;
      const keepOpen = ok && index !== undefined && this.results[index] === page && this.options.onPageReady?.(page, index) === true;
      parkPage(context, { keepOpen });
    } finally {
      this.queue.finished(taken);
      this.idle.wakeAll();
    }
  }

  /** When the start page may be asked a second time: as far from the first as any two requests, and within the time limit */
  private startPageLimits(): Parameters<typeof fetchStartPage>[1] {
    const { signal, delayMs, perHostDelayMs, deadline } = this.options;
    return {
      waitMs: Math.max(delayMs ?? 0, perHostDelayMs ?? 0),
      ...(signal && { signal }),
      ...(deadline !== undefined && { stopAt: deadline - this.checksReserveMs() }),
    };
  }

  /** Put a content fetch's result under its page key (see `PageQueue.settle`) */
  private settle(key: string, page: CrawledPage, ok: boolean, moveOn: boolean): void {
    this.queue.settle(key, page, this.results, ok, moveOn);
    const index = this.queue.outcomes.get(key)?.result;
    if (index === undefined || this.results[index] !== page) return;
    // Another form of the page, or a second request for it, replaces its answer
    const before = this.statusOf[index];
    if (before) this.byStatus[before]--;
    this.byStatus[(this.statusOf[index] = statusClassOf(page))]++;
  }

  /**
   * How many status checks may follow the page crawl: the other linked forms
   * (at most `maxPages`, made only with a request service) and the run's
   * reserved checks.
   */
  private statusCheckAllowance(): number {
    return (this.options.urlService ? this.options.maxPages : 0) + (this.options.reservedChecks ?? 0);
  }

  /** The share of the time limit kept for the status checks after the page crawl (see `checksReserveMs`) */
  private checksReserveMs(): number {
    const { deadline, urlService, maxPages } = this.options;
    if (deadline === undefined) return 0;
    return checksReserveMs({
      deadline,
      startedAt: this.pacing.startedAt,
      parallel: Math.max(1, Math.min(this.options.concurrency, this.options.perHostConcurrency ?? this.options.concurrency)),
      gapMs: Math.max(this.options.delayMs ?? 0, this.options.perHostDelayMs ?? 0, this.pacing.crawlDelayMs),
      allowance: this.statusCheckAllowance(),
      reserved: this.options.reservedChecks ?? 0,
      formsLeft: () =>
        urlService ? Math.min(maxPages, this.queue.outcomes.otherForms().filter((form) => !this.answers.has(form)).length) : 0,
    });
  }

  /**
   * Whether the crawl would request this URL: on the origin it settled on,
   * allowed by the include and exclude patterns, and by robots.txt when it
   * obeys robots.txt. Asks nothing and counts nothing.
   */
  mayRequest(url: string): boolean {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (this.originOf(parsed.host) !== parsed.origin) return false;
    if (this.scope.wide && !this.scope.includes(parsed.host)) return false;
    // A listed URL carrying credentials is not sent them
    if (parsed.username || parsed.password) return false;
    if (!this.urlFilter.shouldCrawl(this.normalizeUrl(url))) return false;
    return this.hosts.matcherFor(url)?.isAllowed(url) ?? true;
  }

  /** The origin pages of a host are requested on: with one host, the crawl's own, whatever the host asked about */
  private originOf(host: string): string | undefined {
    if (this.scope.wide) return this.hosts.originOf(host);
    return this.landing?.origin ?? (this.entryUrl ? new URL(this.entryUrl).origin : undefined);
  }

  /**
   * A sitemap URL as the crawl asks for it. A sitemap often still lists
   * `http://` addresses of a host read on https: the page is asked for once,
   * under the crawl's scheme, and crawl-sitemap-domain reports the listing.
   */
  asRequested(url: string): string {
    return URL.canParse(url) ? atOrigin(url, this.originOf(new URL(url).host)) : url;
  }

  /** Whether the crawl already knows what this exact URL answered first */
  hasObserved(url: string): boolean {
    return this.answers.has(url);
  }

  /**
   * Ask each URL what it answers first, without following redirects, each
   * request waiting its turn like a page fetch (see `checkStatuses` in
   * `status-checks.ts`). Stops at `deadline` (default: the crawl's time
   * limit). With a `kind`, `onStatusChecks` is told when the checks start,
   * after each answer, and when they end.
   *
   * @returns the observations, how many URLs the time limit left unasked,
   *          and how many were skipped because their host was given up
   */
  checkStatuses(
    urls: string[],
    options: { deadline?: number; kind?: StatusCheckProgress['kind'] } = {}
  ): Promise<StatusCheckResult> {
    return checkStatuses(urls, {
      urlService: this.options.urlService,
      pacing: this.pacing,
      concurrency: this.options.concurrency,
      wide: this.scope.wide,
      deadline: options.deadline ?? this.options.deadline,
      kind: options.kind,
      signal: this.options.signal,
      onStatusChecks: this.options.onStatusChecks,
    });
  }

  /**
   * Check the other forms audited pages were linked in (`/a` beside the
   * `/a/` that was fetched), at most `maxPages` requests a crawl, in the order
   * the pages were found. Their first responses join the observations, so a
   * rule judges the form a page linked whichever form the crawl fetched. A
   * form a content fetch already passed through (`/a/` reached from `/a`)
   * counts as checked without a request of its own.
   */
  private async checkOtherForms(): Promise<void> {
    const eligible = this.queue.outcomes.otherForms();
    if (eligible.length === 0 || !this.options.urlService) return;
    const unobserved = eligible.filter((form) => !this.answers.has(form));
    const { observed } = await this.checkStatuses(unobserved.slice(0, this.options.maxPages), { kind: 'link-forms' });
    for (const [url, observation] of observed) this.answers.byUrl.set(url, observation);
    this.report.formChecks = eligible.filter((form) => this.answers.has(form)).length;
    this.report.formChecksEligible = eligible.length;
  }

  /**
   * Build the site-wide link graph from the pages just crawled (see
   * `buildSiteGraph`). Call after `crawl()`.
   *
   * @returns The graph, shared by reference across every page's context
   */
  buildSiteContext(): SiteContext {
    return buildSiteGraph({
      results: this.results,
      entryUrl: this.entryUrl,
      landing: this.landing,
      scope: this.scope,
      normalizeUrl: (url) => this.normalizeUrl(url),
      infoOf: (page) => this.infoOf(page),
      depthByUrl: this.queue.depthByUrl,
      discoverySourceByUrl: this.discovery.sourceByUrl,
      formStatus: this.answers.byUrl,
      unreached: this.queue.unreached,
    });
  }

  /**
   * What the crawl recorded about a page it returned (`SiteContext.pages`
   * holds the same), with this crawl's robots.txt answer. Taken when the
   * page was fetched, before it was parked; built here for a page that has
   * none.
   */
  infoOf(page: CrawledPage): SitePageInfo {
    const taken = this.pageInfo.get(page);
    if (taken) return taken;
    // Best-effort: the matcher exists only when respectRobots is on, so
    // "unknown" is reported as false.
    const matcher = this.hosts.matcherFor(page.url);
    return buildSitePageInfo(page, matcher ? !matcher.isAllowed(page.url) : false);
  }

  /**
   * The page was reached through a redirect to another page of the site, not
   * to another form of its own address. The start page of a crawl that moved
   * to where it landed is that page.
   */
  wasRedirected({ url, context }: Pick<CrawledPage, 'url' | 'context'>): boolean {
    const chain = context?.redirectChain;
    if (!chain || chain.length < 2) return false;
    const key = this.normalizeUrl(url);
    if (key === this.entryUrl && this.landing?.adopted) return false;
    return this.normalizeUrl(chain[chain.length - 1]!.url) !== key;
  }

  /** Clicks from the start page to a URL, when the crawl found one */
  depthOf(url: string): number | undefined {
    return this.queue.depthByUrl.get(this.normalizeUrl(url));
  }

  /** Links to this host are internal: the scope as a page's context carries it */
  private readonly isInternalHost = (host: string): boolean => this.scope.includes(host);

  /**
   * Normalize URL using the URL filter (removes tracking params, fragments, etc.)
   */
  private normalizeUrl(url: string): string {
    return this.urlFilter.normalizeUrl(url);
  }

  /**
   * Report progress via callback
   */
  private reportProgress(currentUrl: string, done = false): void {
    if (!this.options.onProgress) return;

    const crawled = this.results.length;
    // Never advertise more pages than the crawl will actually audit, and never
    // let the target shrink below what has already been done.
    const total = Math.max(
      crawled,
      Math.min(crawled + this.queue.waiting + this.queue.active, this.options.maxPages)
    );

    this.options.onProgress({
      crawled,
      total,
      currentUrl,
      discovered: this.queue.discovered,
      maxPages: this.options.maxPages,
      done,
      byStatus: { ...this.byStatus },
    });
  }

  /**
   * The pages and the status checks that follow them are over, or the crawl
   * failed. Under a time limit, requests to a host that asks for a gap start
   * only now: each would take a page's turn.
   */
  releaseRest(): void {
    this.pacing.releaseRest();
  }
}

const noStatuses = (): StatusCounts => ({ '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, none: 0, other: 0 });

/** By the first answer, as a page's record has it (`firstStatus` in `site/page-record.ts`) */
function statusClassOf({ context }: CrawledPage): keyof StatusCounts {
  const status = context?.redirectChain?.[0]?.statusCode ?? context?.statusCode ?? 0;
  if (status === 0) return 'none';
  const name = `${Math.floor(status / 100)}xx`;
  return name === '2xx' || name === '3xx' || name === '4xx' || name === '5xx' ? name : 'other';
}

/**
 * Create a crawler instance with options
 */
export function createCrawler(options?: Partial<CrawlerOptions>): Crawler {
  return new Crawler(options);
}
