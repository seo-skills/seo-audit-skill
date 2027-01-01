/**
 * How the file checks treat each host: how many files at once, how long to
 * wait after a 429, and when to leave the host alone.
 */
import { RequestAbandonedError } from '../net/url-service.js';
import { throwIfAborted, waitUnlessAborted } from '../shared/errors.js';
import { FAILURES_IN_A_ROW, HOST_REFUSED, HOST_STOPPED, OUT_OF_TIME, PAUSES_IN_A_ROW } from './file-words.js';

/** Wait after a 429 that names no time; twice as long the second time */
export const PAUSE_MS = 2_000;
/** A host that asks for a longer wait is left alone: the other files are waiting */
export const LONGEST_PAUSE_MS = 30_000;
/** The least wait: `Retry-After: 0` is no reason to ask at once */
const SHORTEST_PAUSE_MS = 500;
/** The gap between two files of a host that refuses even one at a time; doubled each time */
const FIRST_GAP_MS = 200;
const LONGEST_GAP_MS = 5_000;
/** Answers in a row that take one step back up; a step that was refused within as many was too soon */
const ANSWERS_TO_RISE = 10;

export interface HostLimits {
  /** Ends with the time limit of all files */
  over: AbortSignal;
  /** The run is cancelled */
  cancelled?: AbortSignal;
  /** When nothing is waited for any more (epoch ms) */
  until: number;
  /** Files at once */
  lanes: number;
  /** Least time between the start of two files, in ms */
  gapMs: number;
}

/**
 * One host. A 429 is an answer: the host is there and asks for fewer
 * requests. So it gets a pause, then one file as a probe. When the probe is
 * answered the others follow, half as many at once. When it is refused, there is
 * one more pause. After that one a second file is tried too, because the first
 * may be refused for itself, and then the host is left alone.
 *
 * Answers in a row bring the pace back step by step, never above the one it
 * started with. A refused file is asked for again with nothing beside it: when
 * it is refused then too, and others were answered in between, it is refused for
 * itself, and the pace goes back to what it was.
 */
export class FileHost {
  private readonly stop = new AbortController();
  /** Ends with the time limit, and when the host is left alone for giving no answer */
  readonly signal: AbortSignal;
  /** Why the rest of its files are not asked for; null while they are */
  stopped: string | null = null;
  /** It answered at least one file */
  hasAnswered = false;
  private lanes: number;
  private gapMs: number;
  private active = 0;
  private nextStart = 0;
  /** Pauses with no answer between them */
  private pauses = 0;
  /** The first file after the last pause was refused */
  private lastProbe = false;
  /** Counts the pauses: a request that started before one says nothing about it */
  private round = 0;
  private answers = 0;
  /** Of each refused file: the answers there were, and the pace it was refused at when that lowered it */
  private readonly refusals = new Map<string, { answers: number; from?: { falls: number; lanes: number; gapMs: number } }>();
  private falls = 0;
  /** Files that run, or wait to run, with nothing beside them */
  private alone = 0;
  /** Answers since the pace last changed */
  private inRow = 0;
  private answersToRise = ANSWERS_TO_RISE;
  /** The last change of pace was a step up */
  private rose = false;
  private readonly failures = new Set<string>();
  private waiting: Array<() => void> = [];

  constructor(private readonly limits: HostLimits) {
    this.lanes = Math.max(1, limits.lanes);
    this.gapMs = limits.gapMs;
    this.signal = AbortSignal.any([limits.over, this.stop.signal]);
    this.signal.addEventListener('abort', () => this.wake(), { once: true });
  }

  /**
   * Run one request when the host may have it.
   *
   * @param alone - With no other request beside it
   * @throws {RequestAbandonedError} When the host is left alone, or time is up, before its turn
   */
  async take<T>(ask: (round: number) => Promise<T>, alone = false): Promise<T> {
    if (!alone) return this.run(ask, () => (this.alone > 0 ? 0 : this.pauses > 0 ? 1 : this.lanes));
    this.alone++;
    try {
      return await this.run(ask, () => 1);
    } finally {
      this.alone--;
      this.wake();
    }
  }

  private async run<T>(ask: (round: number) => Promise<T>, most: () => number): Promise<T> {
    for (;;) {
      throwIfAborted(this.limits.cancelled);
      if (this.signal.aborted || this.stopped) throw new RequestAbandonedError();
      const wait = this.nextStart - Date.now();
      if (wait > 0) await waitUnlessAborted(wait, this.limits.cancelled, this.signal);
      else if (this.active >= most()) await new Promise<void>((resolve) => this.waiting.push(resolve));
      else break;
    }
    this.active++;
    this.nextStart = Date.now() + this.gapMs;
    try {
      return await ask(this.round);
    } finally {
      this.active--;
      this.wake();
    }
  }

  answered(round: number): void {
    this.hasAnswered = true;
    this.answers++;
    this.failures.clear();
    if (round !== this.round) return;
    this.pauses = 0;
    this.lastProbe = false;
    this.rise();
  }

  /** It gave no answer to go by: silence, a server error, a body that does not end */
  failed(file: string): void {
    this.failures.add(file);
    if (this.failures.size >= FAILURES_IN_A_ROW) this.leave(HOST_STOPPED);
  }

  /** It answered 429 to a file, and asked for `retryAfterMs` when it named a time */
  refused(round: number, file: string, retryAfterMs: number | null): void {
    const before = this.refusals.get(file);
    const refusal: NonNullable<typeof before> = { answers: this.answers };
    this.refusals.set(file, refusal);
    if (before && this.answers > before.answers) {
      // Unless another file has lowered the pace since
      if (before.from?.falls === this.falls) {
        this.lanes = Math.max(this.lanes, before.from.lanes);
        this.gapMs = Math.min(this.gapMs, before.from.gapMs);
      }
      return;
    }
    // Refusals of requests that were under way together are one
    if (round !== this.round) return;
    this.round++;
    if (this.pauses === PAUSES_IN_A_ROW && !this.lastProbe) {
      this.lastProbe = true;
      this.nextStart = Date.now() + SHORTEST_PAUSE_MS;
      return;
    }
    this.pauses++;
    const wait = Math.max(retryAfterMs ?? PAUSE_MS * this.pauses, SHORTEST_PAUSE_MS);
    if (this.pauses > PAUSES_IN_A_ROW || wait > LONGEST_PAUSE_MS || Date.now() + wait > this.limits.until) return this.leave(HOST_REFUSED);
    // Once for each time it starts to refuse: a refused probe says nothing about the pace after it
    if (this.pauses === 1) {
      const { lanes, gapMs } = this;
      this.fall();
      refusal.from = { falls: ++this.falls, lanes, gapMs };
    }
    this.nextStart = Date.now() + wait;
  }

  private fall(): void {
    const tooSoon = this.rose && this.inRow < ANSWERS_TO_RISE;
    this.answersToRise = tooSoon ? this.answersToRise * 2 : ANSWERS_TO_RISE;
    // The step below the one that was too much is known to hold
    if (this.lanes > 1) this.lanes = tooSoon ? this.lanes - 1 : Math.floor(this.lanes / 2);
    else this.gapMs = Math.max(this.gapMs, Math.min(LONGEST_GAP_MS, Math.max(FIRST_GAP_MS, this.gapMs * 2)));
    this.inRow = 0;
    this.rose = false;
  }

  private rise(): void {
    const { lanes, gapMs } = this.limits;
    if (++this.inRow < this.answersToRise || (this.gapMs <= gapMs && this.lanes >= lanes)) return;
    if (this.gapMs > gapMs) this.gapMs = this.gapMs / 2 < FIRST_GAP_MS ? gapMs : Math.max(gapMs, this.gapMs / 2);
    else this.lanes++;
    this.inRow = 0;
    this.rose = true;
  }

  leave(reason: string): void {
    this.stopped ??= reason;
    // A host that refuses still answers what it took: those requests may end
    if (reason === HOST_REFUSED) this.wake();
    else this.stop.abort();
  }

  private wake(): void {
    for (const resolve of this.waiting.splice(0)) resolve();
  }
}

/** The hosts of one run's files, those redirects lead to included */
export class FileHosts {
  private readonly hosts = new Map<string, FileHost>();

  constructor(private readonly limitsOf: (url: string) => HostLimits) {}

  of(url: string): FileHost {
    const { host } = new URL(url);
    let known = this.hosts.get(host);
    if (!known) this.hosts.set(host, (known = new FileHost(this.limitsOf(url))));
    return known;
  }

  /** The longer time is for hosts that answer: end the others */
  leaveUnanswered(): void {
    for (const host of this.hosts.values()) if (!host.hasAnswered) host.leave(OUT_OF_TIME);
  }
}
