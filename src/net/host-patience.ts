/**
 * When a run stops asking a host that keeps refusing it or never answers.
 *
 * A refusal pauses the host for up to `max_retry_after_ms`, and a link that
 * gets no answer takes twice the request timeout. Requests take turns, so
 * with hundreds of links to such a host every one of them met its own pause:
 * www.who.int, which had asked to be left alone for an hour, held a run for
 * 33 minutes until it was stopped. What a host did is therefore counted for
 * the host, and in a row: one answer from it starts the count again.
 */
import { MAX_RATE_LIMIT_RETRIES } from '../crawler/crawl-limits.js';

/** Why a host is no longer asked */
export type GivenUpReason = 'refused' | 'silent';

export interface GivenUpHost {
  host: string;
  reason: GivenUpReason;
  /** What it refused with: 429 or 503 */
  status?: number;
  /** Requests not made because of it */
  notAsked: number;
}

/** URLs a host has to refuse in a row before it is given up. A 429 is about whoever asks */
const RATE_LIMITED_URLS = 3;
/** A 503 may be about the one page that is down */
const UNAVAILABLE_URLS = 5;
/** URLs without an answer in time, from a host that never gave one */
const SILENT_URLS = 3;
/**
 * The same, and 503s, for a host that answered before. www.facebook.com,
 * recorded 2026-12-28, left 14 links in a row unanswered and then went on.
 */
const URLS_ONCE_ANSWERED = 20;

interface HostRecord {
  answered: boolean;
  /** URLs refused since the last answer */
  refused: Set<string>;
  /** Pauses since the last answer, and their length together in ms */
  pauses: number;
  pausedMs: number;
  /** URLs without an answer in time since the last answer */
  silent: Set<string>;
  over: boolean;
  /** Given up before, and asked again since: the next failure ends it */
  onTrial: boolean;
  givenUp?: Pick<GivenUpHost, 'reason' | 'status'>;
  notAsked: number;
}

export class HostPatience {
  private readonly hosts = new Map<string, HostRecord>();

  /** @param maxPauseMs - The longest single pause a refusal gets */
  constructor(private readonly maxPauseMs: number) {}

  private record(host: string): HostRecord {
    let record = this.hosts.get(host);
    if (!record) {
      record = { answered: false, refused: new Set(), pauses: 0, pausedMs: 0, silent: new Set(), over: false, onTrial: false, notAsked: 0 };
      this.hosts.set(host, record);
    }
    return record;
  }

  /** The host is not asked any more */
  isOver(host: string): boolean {
    return this.hosts.get(host)?.over === true;
  }

  /** Counts a request that is not made, and says why */
  skip(host: string): GivenUpReason {
    const record = this.hosts.get(host)!;
    record.notAsked++;
    return record.givenUp!.reason;
  }

  answered(host: string): void {
    const record = this.record(host);
    record.answered = true;
    record.onTrial = false;
    record.pauses = record.pausedMs = 0;
    record.refused.clear();
    record.silent.clear();
  }

  /** Pauses in a row that ended in another refusal */
  pausesInRow(host: string): number {
    return this.hosts.get(host)?.pauses ?? 0;
  }

  /**
   * The host answered 429 or 503 while no pause was on. It is given up when
   * enough URLs were refused and either as many pauses passed as one URL gets
   * retries, or it wants more time than two of the longest pauses make: asking
   * it again is known to be too early. A host that asks for no pause at all
   * costs no time, and is asked everything.
   *
   * @param askedMs - The wait it asks for
   * @param isKnown - It answered requests made elsewhere: the site's own pages
   */
  refused(host: string, url: string, status: number, askedMs: number, isKnown: boolean): void {
    const record = this.record(host);
    record.refused.add(url);
    const urls = status === 429 ? RATE_LIMITED_URLS : record.answered || isKnown ? URLS_ONCE_ANSWERED : UNAVAILABLE_URLS;
    const inVain = record.pauses >= MAX_RATE_LIMIT_RETRIES || (record.pauses > 0 && record.pausedMs + askedMs > 2 * this.maxPauseMs);
    if (record.onTrial || (inVain && record.pausedMs > 0 && record.refused.size >= urls)) this.giveUp(record, 'refused', status);
  }

  /** The host is left alone for `ms` */
  paused(host: string, ms: number): void {
    const record = this.record(host);
    record.pauses++;
    record.pausedMs += ms;
  }

  /** Nothing came back in time: no connection, or no answer on it */
  silent(host: string, url: string, isKnown: boolean): void {
    const record = this.record(host);
    record.silent.add(url);
    if (record.onTrial || record.silent.size >= (record.answered || isKnown ? URLS_ONCE_ANSWERED : SILENT_URLS)) this.giveUp(record, 'silent');
  }

  private giveUp(record: HostRecord, reason: GivenUpReason, status?: number): void {
    record.over = true;
    record.givenUp = { reason, ...(status !== undefined && { status }) };
  }

  /** Ask the hosts given up again, until one more failure each */
  tryAgain(): void {
    for (const record of this.hosts.values()) {
      if (!record.over) continue;
      record.over = false;
      record.onTrial = true;
    }
  }

  /** URLs in a row that got no answer from a host still asked */
  silentUrls(host: string): number {
    return this.hosts.get(host)?.silent.size ?? 0;
  }

  /** Every host given up at some point of the run */
  givenUp(): GivenUpHost[] {
    return [...this.hosts].flatMap(([host, { givenUp, notAsked }]) => (givenUp ? [{ host, ...givenUp, notAsked }] : []));
  }
}
