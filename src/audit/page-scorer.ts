/**
 * Scoring the pages of a crawl: one at a time while it runs, with the rules
 * that read one page alone, and the rest once the whole site is known.
 */
import type { AuditContext, CategoryResult } from '../types.js';
import type { CrawledPage, Crawler } from '../crawler/index.js';
import { openPage, releasePage } from '../crawler/park.js';
import { stripUserinfo } from '../crawler/url-filter.js';
import { onlyRedirects, REDIRECT_RULES } from '../pages/redirect-pages.js';
import { readPageFacts, type PageFacts } from '../scoring/score-caps.js';
import { throwIfAborted } from '../shared/errors.js';
import { pageRecord, type PageRecord } from '../site/page-record.js';
import type { AuditRun } from './audit-run.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import { isUnreadShell } from './coverage-counts.js';
import { applyCertificate, applyRobots } from './page-context.js';
import { askForCrawl } from './request-checks.js';
import { ResultLedger } from './result-ledger.js';
import { nextTurn, type RuleRunner } from './rule-runner.js';
import type { RuleSelection } from './rule-selection.js';
import { timeSlowPagesAgain } from './slow-pages.js';

/**
 * Pages scored at the same time once a crawl is over, when rules wait on the
 * network. During the crawl pages are scored one at a time: those rules only
 * compute, so a second page would gain nothing and hold another document.
 */
const PAGE_SCORING_CONCURRENCY = 4;

/** Fetched pages waiting to be scored whose documents stay parsed; the rest are parsed again */
const OPEN_PAGES_WAITING = 3;

/** All there is to judge on a URL that never stops redirecting */
const LOOP_RULE: ReadonlySet<string> = new Set(['redirect-loop']);

/**
 * Run `score` on each page the crawl hands over, one page at a time, in the
 * order they came, while the crawl goes on. `ready` answers whether the
 * page's document should stay parsed until then; `finish` waits for the
 * page being scored and rethrows what stopped the scoring. Pages still
 * waiting then are left to `PageScorer.finish`, which runs all their rules on
 * one parse: a crawl faster than the scoring would otherwise parse them twice.
 * `stop` drops what waits and never throws.
 */
export function scoreDuringCrawl(score: (page: CrawledPage, index: number) => Promise<void>): {
  ready: (page: CrawledPage, index: number) => boolean;
  finish: () => Promise<void>;
  stop: () => Promise<void>;
} {
  const waiting: Array<{ page: CrawledPage; index: number }> = [];
  let running: Promise<void> | undefined;
  let failure: { error: unknown } | undefined;
  const drop = () => {
    for (const left of waiting.splice(0)) releasePage(left.page.context);
  };
  const run = async () => {
    // The crawl parks the page right after handing it over
    await nextTurn();
    while (waiting.length > 0) {
      const { page, index } = waiting.shift()!;
      await score(page, index);
    }
  };
  return {
    ready: (page, index) => {
      if (failure) return false;
      waiting.push({ page, index });
      running ??= run()
        .catch((error: unknown) => {
          failure = { error };
          drop();
        })
        .finally(() => {
          running = undefined;
        });
      return waiting.length <= OPEN_PAGES_WAITING;
    },
    finish: async () => {
      drop();
      while (running) await running;
      if (failure) throw failure.error;
    },
    stop: async () => {
      drop();
      while (running) await running;
    },
  };
}

/** What scoring has to know about a finished crawl */
export interface FinishedCrawl {
  /** Resolves when no page is being scored any more by the crawl's own scoring */
  waitForEarly?: () => Promise<void>;
  position: (page: CrawledPage) => number;
  describe: (page: CrawledPage) => PageRecord;
  /** Runs last, while the run can still say what its requests answered */
  settle: () => Promise<void>;
}

/** The pages with a document of their own to check */
export function pagesToCheck(pages: CrawledPage[]): AuditContext[] {
  const fetched = pages.filter((page) => !page.error && !page.redirectLoop && !page.offHost && !page.notHtml && page.context).map((page) => page.context);
  // The page a URL redirects to is checked under its own address
  return fetched.filter((context) => !onlyRedirects(context));
}

/**
 * Scores one run's pages into its ledger. It remembers pages by weak
 * reference only: a page scored during the crawl can go when the crawl drops it.
 */
export class PageScorer {
  private readonly ledger: ResultLedger;
  /** Rules left to run at the end, for each page scored during the crawl */
  private readonly scoredEarly = new WeakMap<AuditContext, ReadonlySet<string>>();
  /** URLs that redirect, met while the crawl ran: their HTML is recorded, their rules wait for its end */
  private readonly awaitsVerdict = new WeakSet<AuditContext>();

  constructor(
    private readonly run: AuditRun,
    private readonly rules: RuleSelection,
    private readonly runner: RuleRunner,
    private readonly options: ResolvedAuditorOptions
  ) {
    this.ledger = new ResultLedger(rules.categories.map((category) => category.id), options.includePassed);
  }

  /**
   * Run the rules that read one page alone, while the crawl goes on, and note
   * which are left for the end (see `site-rules.ts`)
   */
  async scoreAlone(
    crawler: Crawler,
    page: CrawledPage,
    index: number,
    facts: WeakMap<CrawledPage, PageFacts>
  ): Promise<void> {
    throwIfAborted(this.options.signal);
    const { context } = page;
    const robots = crawler.siteOf(page)?.robots ?? crawler.getRobotsSnapshot();
    // Every robots rule reads the run's one reading: without it the page waits
    if (!robots) {
      releasePage(context);
      return;
    }
    applyRobots(context, robots, this.options.staging);
    context.now = this.run.startedAt;
    if (this.options.signal) context.signal = this.options.signal;
    await applyCertificate(context, this.rules, this.run.urls);

    if (crawler.wasRedirected(page)) {
      // Whether this URL has to speak for the page it leads to is known when
      // the crawl is over: `finish` judges it. Its row is kept now, so an
      // interrupted crawl has it
      openPage(context);
      try {
        this.run.records.recordPage(pageRecord(page, index, { redirect: true, depth: crawler.depthOf(page.url), render: this.options.measureCwv }), []);
        this.run.records.recordHtml(page);
        this.awaitsVerdict.add(context);
      } finally {
        releasePage(context);
      }
      return;
    }

    const left = new Set<string>();
    openPage(context);
    try {
      const results = await this.runner.runCategories(context, {
        kind: 'page',
        left,
        onComputed: (ms) => this.run.phases.addPageRules(ms),
      });
      this.run.custom.runPage(context, index);
      if (isUnreadShell(context)) this.run.shellPages++;
      // The start page is the first result; its cap reads the open document
      if (index === 0) facts.set(page, readPageFacts(context));
      this.run.records.keepResults(this.ledger, index, results, () =>
        pageRecord(page, index, { info: crawler.infoOf(page), depth: crawler.depthOf(page.url), render: this.options.measureCwv }),
        page
      );
      this.run.records.recordHtml(page);
      this.scoredEarly.set(context, left);
    } finally {
      releasePage(context);
    }
  }

  /**
   * Run what is left to run on each page of a finished crawl: every rule, or,
   * on a page scored while the crawl ran, the rules that waited for it to end
   */
  async finish(pages: CrawledPage[], site: FinishedCrawl, afterPage?: (page: CrawledPage) => void): Promise<CategoryResult[]> {
    const audited = pagesToCheck(pages);
    for (const context of audited) {
      context.urls ??= this.run.urls;
      context.now ??= this.run.startedAt;
    }
    this.options.onStep?.({ step: 'checks', pages: audited.length });
    await askForCrawl(this.run, audited, this.rules, this.options);
    this.run.urls?.tryGivenUpAgain();
    this.options.onStep?.({ step: 'rules', pages: audited.length });

    // Pages are scored a few at a time, so one page's slow requests do not
    // hold up the rest; the run's URL service still bounds the requests.
    // The ledger puts results in page order, so the outcome does not depend
    // on which page finished first. `pageNumber` counts completions, so
    // progress only moves forward.
    let next = 0;
    let completed = 0;
    const worker = async () => {
      while (next < pages.length) {
        const page = pages[next++];
        throwIfAborted(this.options.signal);
        // Skip pages with errors; a URL that redirects in a loop has no page,
        // only the loop, so only the loop rule reads it. Nor has one that
        // redirects to a page judged under its own address
        const onRedirect = page.redirectLoop ? LOOP_RULE : !page.error && !page.offHost && !page.notHtml && onlyRedirects(page.context) ? REDIRECT_RULES : undefined;
        if (onRedirect) {
          this.run.records.keepResults(this.ledger, site.position(page), await this.runner.runRedirectRules(page.context, onRedirect), () => site.describe(page), page);
          // Its document, when the crawl's own scoring did not get to it
          if (!page.redirectLoop && !this.awaitsVerdict.has(page.context)) this.run.records.recordHtml(page);
        } else if (!page.error && !page.offHost && !page.notHtml) {
          const left = this.scoredEarly.get(page.context);
          if (!left) await applyCertificate(page.context, this.rules, this.run.urls);
          openPage(page.context);
          try {
            const results = await this.runner.runCategories(page.context, left ? { kind: 'site', left } : { kind: 'all' });
            if (!left) {
              this.run.custom.runPage(page.context, site.position(page));
              if (isUnreadShell(page.context)) this.run.shellPages++;
            }
            afterPage?.(page);
            this.run.records.keepResults(this.ledger, site.position(page), results, () => site.describe(page), left ? undefined : page);
            if (!left && !this.awaitsVerdict.has(page.context)) this.run.records.recordHtml(page);
          } finally {
            releasePage(page.context);
          }
        } else {
          this.run.records.recordPage(site.describe(page), [], page);
        }
        completed++;
        this.options.onPageComplete(stripUserinfo(page.url), completed, pages.length);
      }
    };
    await this.run.phases.time('scoring', async () => {
      if (site.waitForEarly) {
        await site.waitForEarly();
        // Not for a stored crawl: its readings are of another day
        await timeSlowPagesAgain(this.run, audited, this.rules, this.options);
      }
      await Promise.all(Array.from({ length: Math.min(PAGE_SCORING_CONCURRENCY, pages.length) }, worker));
    });

    await site.settle();
    return this.ledger.categoryResults();
  }
}
