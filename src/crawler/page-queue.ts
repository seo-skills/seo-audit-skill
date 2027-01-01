/**
 * Which page a crawl fetches next, and how many it may still take.
 *
 * Holds what was found and is not fetched yet: the linked forms of new page
 * keys, the other forms of a key whose fetch failed, and the hreflang and
 * pagination targets that wait behind the links. Counts what is in flight
 * against `maxPages`, each host's share and its room for one more request.
 */
import type { AuditContext } from '../types.js';
import type { CrawlerOptions, CrawledPage, CrawlReport } from './crawl-types.js';
import { LOOK_AGAIN_AFTER_MS } from './crawl-limits.js';
import { Frontier } from './frontier.js';
import { KeyOutcomes } from './key-outcomes.js';
import { type CrawlScope, hostOf } from './scope.js';
import type { HostPacing } from './host-pacing.js';

/** A form taken from the queue, and whether its page key is new (and so takes a page slot) */
export interface TakenPage {
  url: string;
  isNew: boolean;
}

/** What of a crawl's options decides its page budget and the order of its pages */
export type QueueOptions = Pick<
  CrawlerOptions,
  'maxPages' | 'perHostConcurrency' | 'maxPagesPerHost' | 'isAnswered' | 'nextAnswered'
>;

export class PageQueue {
  /** Page keys known to the crawl: queued, fetched, or the start page's landing */
  private visited: Set<string> = new Set();
  /** Forms to fetch for content, one per new page key, in the order found */
  private queue: Frontier = PageQueue.newQueue();
  /**
   * Another linked form of a key whose result was an error page or no page.
   * Taken before the queue, and without a page slot: the key already has one.
   */
  private retryQueue: string[] = [];
  /** Per page key: its linked forms, which were fetched, where its result stands */
  readonly outcomes = new KeyOutcomes();
  /** Fetches in flight for keys with no result yet: each will take a page slot */
  private newInFlight = 0;
  /** Requests taken from the queue and not finished or given back */
  private activeCount = 0;
  /**
   * Same-host targets of hreflang and rel=next/prev annotations, waiting
   * until no URL found by a link at their depth or above is left to fetch
   * (see {@link releaseAnnotated})
   */
  private annotated: Array<{ form: string; key: string; depth: number }> = [];
  /** Keys waiting in `annotated` */
  private annotatedKeys = new Set<string>();
  /** Depth of each form queued because something linked it (not released from `annotated`) */
  private linkDepth = new Map<string, number>();
  /** Depth of each such form being fetched */
  private linkInFlight = new Map<string, number>();
  /** Steps from the entry URL, set when a URL is first discovered; the site graph replaces them with clicks once the crawl is over */
  readonly depthByUrl: Map<string, number> = new Map();
  /** Page keys no link from the start page leads to: found in the sitemap, or on such a page */
  readonly unreached = new Set<string>();
  /** Forms queued from the sitemap: left unfetched, they are its status checks' again */
  private fromSitemap = new Set<string>();
  private report!: CrawlReport;

  /**
   * @param options - The crawler's own options object: `maxPages` is read when asked, not copied
   * @param pagesFetched - How many results the crawl holds
   */
  constructor(
    private readonly options: QueueOptions,
    private readonly scope: CrawlScope,
    private readonly pacing: HostPacing,
    private readonly normalizeUrl: (url: string) => string,
    private readonly pagesFetched: () => number
  ) {}

  private static newQueue(): Frontier {
    return new Frontier(hostOf);
  }

  /** A new crawl starts; `report` is where it names what it had to leave */
  reset(report: CrawlReport): void {
    this.visited.clear();
    this.queue = PageQueue.newQueue();
    this.unreached.clear();
    this.fromSitemap.clear();
    this.depthByUrl.clear();
    this.retryQueue = [];
    this.outcomes.clear();
    this.newInFlight = 0;
    this.activeCount = 0;
    this.annotated = [];
    this.annotatedKeys.clear();
    this.linkDepth.clear();
    this.linkInFlight.clear();
    this.report = report;
  }

  /** Requests in flight */
  get active(): number {
    return this.activeCount;
  }

  /** Forms waiting for a page slot */
  get waiting(): number {
    return this.queue.length;
  }

  /** Distinct page keys found so far */
  get discovered(): number {
    return this.visited.size;
  }

  /** Whether a page key is queued, fetched or the start page's landing */
  has(key: string): boolean {
    return this.visited.has(key);
  }

  /** Whether a page key is known, or waits as an annotation target */
  isKnown(key: string): boolean {
    return this.visited.has(key) || this.annotatedKeys.has(key);
  }

  /** Queue the start URL: its key roots the depth measure */
  start(form: string, key: string): void {
    this.depthByUrl.set(key, 0);
    this.visited.add(key);
    this.queue.push(form);
    this.linkDepth.set(form, 0);
    this.outcomes.queue(key, form);
  }

  /**
   * The page the start URL landed on is the start page: a link to it is
   * not a new page to fetch, and it is where the crawl entered the site
   */
  adoptLanding(key: string): void {
    if (!this.visited.has(key)) {
      this.visited.add(key);
      this.depthByUrl.set(key, 0);
    }
  }

  /**
   * Note a linked form the crawl may fetch. A new page key is queued with
   * this form; a key already known keeps the form for its status check, and
   * a key whose result was an error page fetches it next. No `depth` means
   * no link leads there from the start page.
   */
  queueForm(form: string, key: string, depth: number | undefined): void {
    const isNewForm = this.outcomes.addForm(key, form);
    if (!this.visited.has(key)) {
      this.visited.add(key);
      // Depth is recorded on first discovery only: the queue is FIFO and a
      // key is queued at most once, so this is its shortest path
      if (depth !== undefined) {
        this.depthByUrl.set(key, depth);
        this.linkDepth.set(form, depth);
      } else {
        this.unreached.add(key);
      }
      this.queue.push(form);
      this.outcomes.queue(key, form);
      return;
    }
    if (isNewForm && this.outcomes.get(key)?.state === 'failed') {
      this.retryQueue.push(form);
      this.outcomes.requeue(key);
    }
  }

  /** Queue a sitemap URL nothing links to: without a page slot it is the sitemap's status check again */
  queueFromSitemap(form: string, key: string): void {
    this.fromSitemap.add(form);
    this.queueForm(form, key, undefined);
  }

  /** Set an annotation target aside until the links at its depth have had their turn */
  holdAnnotated(form: string, key: string, depth: number): void {
    this.annotatedKeys.add(key);
    this.annotated.push({ form, key, depth });
  }

  /** The depth links on this page count from; undefined on a page no link leads to */
  depthOfPage(context: AuditContext): number | undefined {
    const key = this.normalizeUrl(context.url);
    return this.unreached.has(key) ? undefined : (this.depthByUrl.get(key) ?? 0);
  }

  /** Whether a URL's host has used the pages one host may take */
  atHostLimit(url: string): boolean {
    const limit = this.options.maxPagesPerHost;
    return this.scope.wide && !!limit && this.pacing.state(hostOf(url)).pages >= limit;
  }

  /**
   * The next form to fetch, and whether it is a new page key (which takes a
   * page slot) or another form of a key that already has a result.
   */
  next(): TakenPage | null {
    const retry = this.takeRetry();
    if (retry) return { url: retry, isNew: false };

    // Check max pages
    if (this.pagesFetched() + this.newInFlight >= this.options.maxPages) {
      return null;
    }

    this.releaseAnnotated();
    const url = this.takePage();
    if (!url) return null;
    this.newInFlight++;
    this.pacing.state(hostOf(url)).pages++;
    const depth = this.linkDepth.get(url);
    if (depth !== undefined) this.linkInFlight.set(url, depth);
    return { url, isNew: true };
  }

  /**
   * Take the next page off the queue: the first in line whose host has room,
   * or, with a wider scope, the front of the host that is next (see
   * {@link nextHost}).
   */
  private takePage(): string | null {
    if (!this.scope.wide) {
      const limit = this.options.perHostConcurrency ?? Infinity;
      for (;;) {
        const url = this.queue.takeFirst((host) => {
          const state = this.pacing.state(host);
          return state.abandoned || state.inFlight < limit;
        });
        if (url === undefined) return null;
        if (!this.pacing.state(hostOf(url)).abandoned) return this.claim(url);
        if (!this.fromSitemap.has(url)) this.report.notFetched.push(url);
      }
    }
    const next = this.nextHost();
    if (!next || next.startsAt - Date.now() > LOOK_AGAIN_AFTER_MS) return null;
    return this.claim(this.queue.take(next.host)!);
  }

  private claim(url: string): string {
    this.pacing.state(hostOf(url)).inFlight++;
    this.activeCount++;
    return url;
  }

  /**
   * Which host of a wider scope the next page comes from: the one whose
   * delays let it start soonest, so no host waits behind another's; then the
   * page fewest clicks from the start, then the host with fewest pages so
   * far, then the page found first. Null when none has a page to start.
   */
  private nextHost(): { host: string; startsAt: number } | null {
    const limit = this.options.perHostConcurrency ?? Infinity;
    const expected = this.options.nextAnswered?.();
    let best: { host: string; rank: number[] } | null = null;
    for (const { lane: host, next } of this.queue.fronts()) {
      const state = this.pacing.state(host);
      if (state.abandoned) {
        this.report.notFetched.push(...this.queue.drop(host).filter((url) => !this.fromSitemap.has(url)));
        continue;
      }
      if (state.inFlight >= limit || this.atHostLimit(next.url)) continue;
      if (next.url === expected) return { host, startsAt: 0 };
      const rank = [
        this.options.isAnswered?.(next.url) ? 0 : this.pacing.earliestStart(next.url),
        this.linkDepth.get(next.url) ?? Infinity,
        state.pages,
        next.order,
      ];
      const at = best ? rank.findIndex((value, index) => value !== best!.rank[index]) : 0;
      if (!best || (at !== -1 && rank[at]! < best.rank[at]!)) best = { host, rank };
    }
    return best && { host: best.host, startsAt: best.rank[0]! };
  }

  /** How long until some host of a wider scope can start a page; null when nothing waits on a delay alone */
  soonestPageMs(): number | null {
    if (!this.scope.wide || this.pagesFetched() + this.newInFlight >= this.options.maxPages) return null;
    const next = this.nextHost();
    return next && Math.max(1, next.startsAt - Date.now());
  }

  /**
   * Move annotation targets into the queue once nothing found by a link at
   * their depth or above is queued or being fetched. A page's hreflang
   * alternates and rel=next/prev targets then take the page slots its links
   * left, whichever page answered first: a site with 30 locales does not
   * spend a 10-page crawl on translations of its home page. Each goes in
   * ahead of any deeper URL, so the queue stays in depth order.
   */
  private releaseAnnotated(): void {
    if (this.annotated.length === 0) return;
    const shallowest = this.annotated.reduce((min, entry) => Math.min(min, entry.depth), Infinity);
    let floor = Infinity;
    for (const depth of this.linkInFlight.values()) floor = Math.min(floor, depth);
    for (const form of this.queue) {
      if (this.options.maxPagesPerHost && this.atHostLimit(form)) continue;
      if (floor <= shallowest) return;
      const depth = this.linkDepth.get(form);
      if (depth !== undefined && depth < floor) floor = depth;
    }
    if (floor <= shallowest) return;

    const waiting: typeof this.annotated = [];
    for (const entry of this.annotated) {
      // Found by a link meanwhile: queued with that link
      if (this.visited.has(entry.key)) {
        this.annotatedKeys.delete(entry.key);
        continue;
      }
      if (entry.depth >= floor) {
        waiting.push(entry);
        continue;
      }
      this.annotatedKeys.delete(entry.key);
      this.visited.add(entry.key);
      this.depthByUrl.set(entry.key, entry.depth);
      this.outcomes.addForm(entry.key, entry.form);
      this.outcomes.queue(entry.key, entry.form);
      this.queue.insertBefore(entry.form, (form) => (this.depthByUrl.get(this.normalizeUrl(form)) ?? 0) > entry.depth);
    }
    this.annotated = waiting;
  }

  /**
   * The first URL of the retry queue whose host is not given up and has room
   * under the per-host limit, taken off it. URLs of a given-up host are dropped.
   */
  private takeRetry(): string | null {
    const limit = this.options.perHostConcurrency ?? Infinity;
    for (let index = 0; index < this.retryQueue.length; index++) {
      const candidate = this.retryQueue[index]!;
      const state = this.pacing.state(hostOf(candidate));
      if (!state.abandoned && state.inFlight >= limit) continue;
      this.retryQueue.splice(index, 1);
      if (!state.abandoned) return this.claim(candidate);
      index--;
    }
    return null;
  }

  /** Give back what taking a page from the queue took */
  release(taken: TakenPage): void {
    const state = this.pacing.state(hostOf(taken.url));
    this.activeCount--;
    if (taken.isNew) {
      this.newInFlight--;
      state.pages--;
    }
    this.linkInFlight.delete(taken.url);
    state.inFlight--;
  }

  /** Return a page taken from the queue unfetched, to the front of the line it came from */
  putBack(taken: TakenPage): void {
    this.release(taken);
    (taken.isNew ? this.queue : this.retryQueue).unshift(taken.url);
  }

  /** Return a new page whose host cannot start it soon: another host's goes first */
  defer(taken: TakenPage): void {
    this.release(taken);
    this.queue.unshift(taken.url);
  }

  /** Drop a new page its host's robots.txt keeps out: it was never a page of the crawl */
  turnAway(taken: TakenPage): void {
    this.release(taken);
    const key = this.normalizeUrl(taken.url);
    this.depthByUrl.delete(key);
    this.unreached.delete(key);
  }

  /** A fetch that was rate-limited waits at the front again; the request itself is over (see {@link finished}) */
  requeue(taken: TakenPage, key: string): void {
    (taken.isNew ? this.queue : this.retryQueue).unshift(taken.url);
    // Its slot is taken again with it
    if (taken.isNew) this.pacing.state(hostOf(taken.url)).pages--;
    this.outcomes.requeue(key);
  }

  /** Ask a page that has a result again: what comes takes that result's place, whatever it is */
  askAgain(form: string, key: string): void {
    this.retryQueue.push(form);
    this.outcomes.askAgain(key);
  }

  /** A request taken from the queue is over, whatever it ended in */
  finished(taken: TakenPage): void {
    this.activeCount--;
    if (taken.isNew) this.newInFlight--;
    this.linkInFlight.delete(taken.url);
    this.pacing.state(hostOf(taken.url)).inFlight--;
  }

  /**
   * Put a content fetch's result under its page key (see {@link KeyOutcomes})
   * and queue the key's next linked form when it should move on.
   */
  settle(key: string, page: CrawledPage, results: CrawledPage[], ok: boolean, moveOn: boolean): void {
    const next = this.outcomes.finish(key, ok, moveOn, {
      push: () => results.push(page) - 1,
      replace: (index) => {
        results[index] = page;
      },
    });
    if (next) {
      this.retryQueue.push(next);
      this.outcomes.requeue(key);
    }
  }

  /**
   * End the crawl's queue: the forms left unfetched, and how many each host
   * at its page limit held back. A sitemap URL without a page slot is still
   * status-checked, so it is not among them.
   */
  close(): { left: string[]; heldBack: Map<string, number> } {
    const waiting = [...this.queue].filter((form) => !this.fromSitemap.has(form));
    const heldBack = new Map<string, number>();
    const left = [...waiting, ...this.annotated.filter((entry) => !this.visited.has(entry.key)).map((entry) => entry.form)].filter((form) => {
      if (!this.atHostLimit(form)) return true;
      const host = hostOf(form);
      heldBack.set(host, (heldBack.get(host) ?? 0) + 1);
      return false;
    });
    this.queue = PageQueue.newQueue();
    this.annotated = [];
    return { left, heldBack };
  }
}
