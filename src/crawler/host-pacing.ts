/**
 * When a request to a host may start: the delays between requests, the pause
 * a 429 or 503 asks for, the slowing down after repeated ones, and giving a
 * host up. One per crawler; its pages, its robots.txt reads and its status
 * checks wait here, and so does what the run asks after them (see `pace`).
 */
import { throwIfAborted, waitUnlessAborted } from '../shared/errors.js';
import type { RequestPace } from '../net/url-service.js';
import type { CrawlerOptions } from './crawl-types.js';
import { ANSWERS_TO_EASE, MAX_ADAPTIVE_DELAY_MS, HOST_FAILURE_LIMIT, DEFAULT_PER_HOST_DELAY_MS } from './crawl-limits.js';
import { parseRetryAfter } from './rate-limit.js';
import { type CrawlScope, hostOf } from './scope.js';

/** Per-host scheduling state */
export interface HostState {
  /** No request to this host starts before this time */
  pausedUntil: number;
  /** Backoffs in a row, with no success between them, that speak for the host (see `backOff`) */
  consecutiveBackoffs: number;
  /** URLs that answered 503 in that row: each speaks for the host once */
  unavailableUrls: Set<string>;
  /** Extra delay added after repeated backoffs, taken off again as the host answers (see `noteSuccess`) */
  extraDelayMs: number;
  /** Pages answered since the extra delay last changed or a 429 came */
  answersInRow: number;
  /** How many of those halve the extra delay */
  answersToEase: number;
  /** The extra delay was lowered since it was last raised */
  eased: boolean;
  /** Pages in a row that ended rate-limited or 5xx */
  consecutiveFailures: number;
  /** Pages it answered in this run */
  answers: number;
  /** Given up: no further requests */
  abandoned: boolean;
  /** Page slots this host has taken */
  pages: number;
  /** Its robots.txt Crawl-delay, in a crawl of several hosts; the start host's is `HostPacing.crawlDelayMs` */
  crawlDelayMs: number;
  inFlight: number;
  rateLimitedPages: number;
  lastRetryAfterS: number | null;
}

/** What of a crawl's options decides its pace */
export type PacingOptions = Pick<
  CrawlerOptions,
  'delayMs' | 'perHostDelayMs' | 'backoffBaseMs' | 'maxRetryAfterMs' | 'deadline' | 'signal' | 'onWaiting'
>;

export class HostPacing {
  private hosts = new Map<string, HostState>();
  /** Earliest time any next request may start (politeness scheduling) */
  private nextGlobalSlot = 0;
  /** Earliest time the next request to each host may start */
  private nextHostSlot = new Map<string, number>();
  /** Requests made per URL, for the rate-limit retry budget */
  private attempts = new Map<string, number>();
  /** The Crawl-delay applied to the entry host, in milliseconds */
  crawlDelayMs = 0;
  /** When the current crawl started: its time limit's share for checks is measured from here */
  startedAt = 0;
  /** The host the crawl settled on; null until its start page answered */
  private settledHost: string | null = null;
  private endPages!: () => void;
  private readonly pagesOver = new Promise<void>((resolve) => (this.endPages = resolve));

  /**
   * @param options - The crawler's own options object: `deadline` is read when asked, not copied
   * @param isCrawled - Whether a host is one the crawl requested pages of
   */
  constructor(
    private readonly options: PacingOptions,
    private readonly scope: CrawlScope,
    private readonly isCrawled: (host: string) => boolean
  ) {}

  /** A new crawl starts: what the last one learned about its hosts is dropped; reserved turns stand */
  reset(): void {
    this.hosts.clear();
    this.attempts.clear();
    this.crawlDelayMs = 0;
    this.startedAt = Date.now();
    this.settledHost = null;
  }

  /** The start page answered, and this is the host the crawl lives on */
  settle(host: string): void {
    this.settledHost = host;
  }

  /** A host's state, made on first asking */
  state(host: string): HostState {
    let state = this.hosts.get(host);
    if (!state) {
      state = {
        pausedUntil: 0,
        consecutiveBackoffs: 0,
        unavailableUrls: new Set(),
        extraDelayMs: 0,
        answersInRow: 0,
        answersToEase: ANSWERS_TO_EASE,
        eased: false,
        consecutiveFailures: 0,
        answers: 0,
        abandoned: false,
        pages: 0,
        crawlDelayMs: 0,
        inFlight: 0,
        rateLimitedPages: 0,
        lastRetryAfterS: null,
      };
      this.hosts.set(host, state);
    }
    return state;
  }

  /** A host's state when it has one */
  known(host: string): HostState | undefined {
    return this.hosts.get(host);
  }

  /** Every host with a state, in the order first asked */
  states(): IterableIterator<[string, HostState]> {
    return this.hosts.entries();
  }

  /** The Crawl-delay applied to a host */
  crawlDelayOf(host: string): number {
    return host === this.settledHost ? this.crawlDelayMs : (this.hosts.get(host)?.crawlDelayMs ?? 0);
  }

  /** The soonest a request to this URL's host could start: the delays' slots and any pause */
  earliestStart(url: string): number {
    const host = hostOf(url);
    return Math.max(Date.now(), this.nextGlobalSlot, this.nextHostSlot.get(host) ?? 0, this.state(host).pausedUntil);
  }

  /** The host's next request starts no sooner than `gap` from now */
  keepDistance(host: string, gap: number): void {
    if (gap > 0) this.nextHostSlot.set(host, Math.max(this.nextHostSlot.get(host) ?? 0, Date.now() + gap));
  }

  /** How many times this URL has now been requested */
  countAttempt(url: string): number {
    const attempt = (this.attempts.get(url) ?? 0) + 1;
    this.attempts.set(url, attempt);
    return attempt;
  }

  /**
   * Back off a host that answered 429 or 503.
   *
   * Waits for its `Retry-After` (capped), or 5 s doubling to 60 s with 20%
   * jitter when it sent none. Every second backoff in a row also doubles
   * the host's delay, so a crawl that keeps tripping a rate limit slows down
   * instead of hammering it; `noteSuccess` lowers it again. A 429 always
   * counts toward that, and one that comes after the delay was lowered raises
   * it at once. A 503 counts once per URL: one page that is down answers 503
   * to each of its retries, which says nothing about the host's other pages.
   */
  backOff(url: string, status: number, retryAfter: string | undefined, attempt: number): number {
    const host = hostOf(url);
    const state = this.state(host);
    const requested = parseRetryAfter(retryAfter);
    if (requested !== null) state.lastRetryAfterS = Math.round(requested / 1000);
    const base = this.options.backoffBaseMs ?? 5_000;
    const fallback = Math.min(base * 2 ** (attempt - 1), MAX_ADAPTIVE_DELAY_MS) * (0.8 + Math.random() * 0.4);
    const waitMs = Math.round(requested !== null ? Math.min(requested, this.options.maxRetryAfterMs ?? 120_000) : fallback);

    state.pausedUntil = Math.max(state.pausedUntil, Date.now() + waitMs);
    const samePageAgain = status === 503 && state.unavailableUrls.has(url);
    if (status === 503) state.unavailableUrls.add(url);
    if (status === 429) state.answersInRow = 0;
    const tooSoon = status === 429 && state.eased;
    if (tooSoon) state.answersToEase *= 2;
    if ((!samePageAgain && ++state.consecutiveBackoffs % 2 === 0) || tooSoon) {
      state.extraDelayMs = Math.min(MAX_ADAPTIVE_DELAY_MS, Math.max(base, state.extraDelayMs * 2));
      state.answersInRow = 0;
      state.eased = false;
    }
    this.options.onWaiting?.({ host, waitMs, reason: 'rate-limited', status });
    return waitMs;
  }

  /**
   * Whether a page that gave no answer is worth a second request: its first,
   * and to a host whose last page answered. One that is down fails them all,
   * and each may take the whole timeout.
   */
  mayAskAgain(url: string): boolean {
    return this.state(hostOf(url)).consecutiveFailures === 0 && this.countAttempt(url) === 1;
  }

  /** Whether this URL had a second request, or a rate limit that asked for one */
  wasAskedAgain(url: string): boolean {
    return this.attempts.has(url);
  }

  /** Count a page that ended badly against its host, and give the host up past the limit */
  noteFailure(host: string): void {
    const state = this.state(host);
    state.consecutiveFailures++;
    if (state.consecutiveFailures >= HOST_FAILURE_LIMIT) state.abandoned = true;
  }

  /**
   * Count a page its host answered. Enough of them in a row halve the delay
   * its rate limits added, down to none: what is left is the configured delay
   * and the Crawl-delay, which are not touched.
   *
   * @param asked - false for an answer an earlier run recorded, which says nothing of the host now
   */
  noteSuccess(host: string, asked: boolean): void {
    const state = this.state(host);
    state.consecutiveFailures = 0;
    state.consecutiveBackoffs = 0;
    state.unavailableUrls.clear();
    if (!asked) return;
    state.answers++;
    this.ease(state);
  }

  /** Count an answer toward taking the added delay off again */
  private ease(state: HostState): void {
    if (state.extraDelayMs === 0 || ++state.answersInRow < state.answersToEase) return;
    const base = this.options.backoffBaseMs ?? 5_000;
    // 5 s goes to 2.5, 1.25 and 0.6 s, then to none
    state.extraDelayMs = state.extraDelayMs / 2 < base / 8 ? 0 : state.extraDelayMs / 2;
    state.answersInRow = 0;
    state.eased = true;
  }

  /** Wait `ms`, unless the run is cancelled or `stop` fires first */
  sleep(ms: number, stop?: AbortSignal): Promise<void> {
    return waitUnlessAborted(ms, this.options.signal, stop);
  }

  /**
   * Hold a worker until this request is allowed to start.
   *
   * The slot is reserved synchronously before the await, so concurrent workers
   * queue behind each other instead of all reading the same "last request"
   * timestamp and starting together — which is how a delay silently becomes
   * no delay at concurrency > 1. `stop` ends the wait early (a status check
   * at the time limit); the caller checks it after.
   */
  async waitForTurn(url: string, stop?: AbortSignal): Promise<void> {
    const host = hostOf(url);
    const state = this.state(host);
    const delay = this.options.delayMs ?? 0;
    const crawlDelay = host === this.settledHost ? this.crawlDelayMs : state.crawlDelayMs;
    const hostDelay = Math.max(this.options.perHostDelayMs ?? 0, crawlDelay) + state.extraDelayMs;

    if (delay > 0 || hostDelay > 0) await this.reserveSlot(host, delay, hostDelay, stop);

    // A pause set while this request waited for its slot (another page got a
    // 429) still applies: a reserved slot is not permission to ignore it.
    while (state.pausedUntil > Date.now() && !stop?.aborted) {
      throwIfAborted(this.options.signal);
      await this.sleep(state.pausedUntil - Date.now(), stop);
    }
  }

  /** Reserve this request's start time, synchronously, then wait for it */
  private async reserveSlot(host: string, delay: number, hostDelay: number, stop?: AbortSignal): Promise<void> {
    const now = Date.now();
    const nextAllowed = Math.max(
      now,
      this.nextGlobalSlot,
      this.nextHostSlot.get(host) ?? 0
    );

    this.nextGlobalSlot = nextAllowed + delay;
    this.nextHostSlot.set(host, nextAllowed + hostDelay);

    const wait = nextAllowed - now;
    if (wait > 0) await this.sleep(wait, stop);
    throwIfAborted(this.options.signal);
  }

  /**
   * The turns of the requests that are not pages: link checks, what rules
   * ask, sitemaps. They share each host's queue with its pages. A host that
   * asks for no gap has them limited by the requests in flight alone.
   */
  readonly pace: RequestPace = {
    gapMs: (url) => this.restGapMs(this.paceHost(url)),
    endsAt: () => this.restEndsAt(),
    pause: (url, until, status) => {
      const host = this.paceHost(url);
      const state = this.state(host);
      const isNewPause = state.pausedUntil <= Date.now();
      state.pausedUntil = Math.max(state.pausedUntil, until);
      // Checks are short and many: without a gap after the pause they meet the
      // same limit at once. The gap starts at the last step `ease` leaves
      if (status !== 429 || !isNewPause || !this.isPaced(host)) return;
      if (state.eased) state.answersToEase *= 2;
      const base = this.options.backoffBaseMs ?? 5_000;
      state.extraDelayMs = Math.min(MAX_ADAPTIVE_DELAY_MS, Math.max(base / 8, state.extraDelayMs * 2));
      state.answersInRow = 0;
      state.eased = false;
    },
    answered: (url) => {
      const host = this.paceHost(url);
      const state = this.hosts.get(host);
      if (state && this.isPaced(host)) this.ease(state);
    },
    ready: async (url, stop) => {
      const { deadline } = this.options;
      if (deadline === undefined || this.restGapMs(this.paceHost(url)) === 0) return;
      const wait = new AbortController();
      const over = stop ? AbortSignal.any([wait.signal, stop]) : wait.signal;
      void this.pagesOver.then(() => wait.abort());
      if (Date.now() < deadline) await this.sleep(deadline - Date.now(), over);
    },
    turn: async (url, stop) => {
      const host = this.paceHost(url);
      const state = this.state(host);
      const gap = this.restGapMs(host);
      if (gap > 0) {
        const start = Math.max(Date.now(), this.nextHostSlot.get(host) ?? 0);
        const limit = this.restEndsAt();
        if (limit !== undefined && start >= limit) return false;
        this.nextHostSlot.set(host, start + gap);
        await this.sleep(start - Date.now(), stop);
      }
      // The pause may be minutes: the time limit ends it as it ends a gap
      const endsAt = this.restEndsAt();
      if (endsAt !== undefined && state.pausedUntil > Date.now() && state.pausedUntil >= endsAt) return false;
      // A cancelled run no longer sleeps: without the check this would spin until the pause is over
      while (state.pausedUntil > Date.now() && !stop?.aborted) {
        throwIfAborted(this.options.signal);
        await this.sleep(state.pausedUntil - Date.now(), stop);
      }
      throwIfAborted(this.options.signal);
      return true;
    },
  };

  /**
   * The pages and the status checks that follow them are over, or the crawl
   * failed. Under a time limit, requests to a host that asks for a gap start
   * only now: each would take a page's turn.
   */
  releaseRest(): void {
    this.endPages();
  }

  /** The time limit is the pages'. What follows them may take as long again */
  private restEndsAt(): number | undefined {
    const { deadline } = this.options;
    return deadline === undefined ? undefined : deadline + (deadline - this.startedAt);
  }

  /** Whose queue a URL waits in: the site's own for its `www.` form, bare name and other scheme */
  private paceHost(url: string): string {
    return this.settledHost !== null && this.scope.isSameSite(url) ? this.settledHost : hostOf(url);
  }

  /** A host the crawl requested pages of; the others are left alone by `HostPatience` */
  private isPaced(host: string): boolean {
    return host === this.settledHost || this.isCrawled(host);
  }

  /** The host's Crawl-delay, what its rate limits added, and `per_host_delay_ms` when it was raised */
  private restGapMs(host: string): number {
    const state = this.hosts.get(host);
    const isOwn = host === this.settledHost;
    if (!isOwn && !this.isCrawled(host)) return state?.extraDelayMs ?? 0;
    const raised = (this.options.perHostDelayMs ?? 0) > DEFAULT_PER_HOST_DELAY_MS ? this.options.perHostDelayMs! : 0;
    return Math.max(raised, isOwn ? this.crawlDelayMs : (state?.crawlDelayMs ?? 0)) + (state?.extraDelayMs ?? 0);
  }
}
