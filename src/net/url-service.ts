/**
 * One place per audit run that requests URLs other than the pages themselves:
 * links, images, PDFs, probes, redirect targets.
 *
 * Pages share most of these URLs (a footer link sits on every page), and
 * rules share some (two rules ask for the same canonical target). Each
 * distinct request is made once per run: concurrent askers wait on the same
 * promise, later ones get the answer from memory. External link statuses that
 * are settled facts also persist across runs in the link cache.
 */
import { isIP } from 'node:net';
import { countBodyBytes, lookupUnder, netFetch, readBodyCapped, readBytesPrefix, refusePrivateLiteral, MAX_PAGE_BYTES } from './fetch.js';
import { currentNetPolicy } from './policy.js';
import { findPrivateAddressError } from './address.js';
import { requestSignal } from './request-signal.js';
import { ACCEPT_LANGUAGE, getUserAgent } from '../crawler/user-agent.js';
import { MAX_RATE_LIMIT_RETRIES } from '../crawler/crawl-limits.js';
import { parseRetryAfter } from '../crawler/rate-limit.js';
import { throwIfAborted, waitUnlessAborted } from '../shared/errors.js';
import { currentReplay, markReplayMiss } from './replay.js';
import { findReplayMiss } from './replay-miss.js';
import { readCertificate, tlsHostOf } from './tls.js';
import { endsAtErrorPage } from './error-destination.js';
import { isMissingName, nameNotFound } from './missing-name.js';
import { HostPatience, type GivenUpHost, type GivenUpReason } from './host-patience.js';
import { proxyFailure, proxyFor, proxySettings } from './proxy.js';
import type { HostWait, PacedTime, RequestPace, TlsReading, UrlFailure, UrlInfo, UrlRequest, UrlRequester, UrlVerdict } from '../types.js';

export type { RequestPace, UrlFailure, UrlInfo } from '../types.js';

/**
 * The persisted half: `LinkCache` satisfies it. An entry without `finalUrl`
 * does not say whether the URL redirects, so it is asked again.
 */
export interface StatusCache {
  get(url: string): { statusCode: number; isValid: boolean; finalUrl?: string; redirectStatus?: number } | null;
  set(url: string, statusCode: number, error?: string, finalUrl?: string, redirectStatus?: number): void;
}

export interface UrlServiceOptions {
  /** The audited site; any other host is external */
  siteUrl?: string;
  /** Per request, in milliseconds (default 10000) */
  timeoutMs?: number;
  /** Requests in flight across all hosts (default 5) */
  concurrency?: number;
  /** Requests in flight to one host (default 2) */
  perHostConcurrency?: number;
  /**
   * Requests in flight to the audited site's own host, which has a pool of
   * its own (default: `perHostConcurrency`). Its `www.` form and bare name
   * count as one site, as a crawl's landing does.
   */
  ownConcurrency?: number;
  /** Where settled external statuses persist between runs */
  cache?: StatusCache | null;
  /** Ignore what the cache holds; still write fresh answers to it */
  refresh?: boolean;
  signal?: AbortSignal;
  /** Longest single wait on a Retry-After (default 120000) */
  maxRetryAfterMs?: number;
  /** First backoff when a 429 or 503 has no Retry-After (default 5000) */
  backoffBaseMs?: number;
  /** The most response bodies kept in memory at once, in bytes (default {@link MEMO_BODY_BYTES}) */
  memoBodyBytes?: number;
}

/**
 * The response bodies one run keeps for a later asker: 64 MB. A body is up to
 * the page cap, and a crawl of a site whose pages each name another form of
 * themselves kept every one of them until it ended. Past this the oldest body
 * is forgotten, with its answer, so whoever asks for that URL again requests
 * it again. Answers without a body are a few hundred bytes and all stay.
 */
export const MEMO_BODY_BYTES = 64 * 1024 * 1024;

/** What browsers send for a page and for an image, in one: a status check is asked once for both */
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8';

/** Headers kept on a `UrlInfo` */
const KEPT_HEADERS = ['x-robots-tag', 'link', 'content-type', 'content-length', 'content-encoding', 'content-range', 'location', 'cf-mitigated', 'x-amzn-waf-action'];

/** The statuses `fetch` follows */
export const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Server errors that are often gone on a second try */
export const PASSING_ERRORS: ReadonlySet<number> = new Set([500, 502, 504]);

/** Statuses that say a link's target is gone, as opposed to refused or slow */
const GONE_STATUSES = new Set([404, 410]);

/** Classify a finished request. Exported for the tests. */
export function verdictFor(status: number, failure?: UrlFailure): UrlVerdict {
  if (status === 0) {
    if (failure === 'dns' || failure === 'refused') return 'broken';
    if (failure === 'private-address') return 'blocked';
    return 'unknown';
  }
  if (status < 400) return 'ok';
  if (GONE_STATUSES.has(status)) return 'broken';
  if (status >= 500 && status <= 599 && status !== 503) return 'broken';
  // 401, 403, 429, 503 after retries, 999 and the other 4xx: the server
  // refused this client, which says nothing about a visitor
  return 'blocked';
}

/** A request's failure reason, from the error fetch threw */
export function failureOf(error: unknown, timedOut: boolean): UrlFailure {
  if (findReplayMiss(error)) return 'replay-miss';
  if (timedOut) return 'timeout';
  if (findPrivateAddressError(error)) return 'private-address';
  const code = (error as { cause?: { code?: string } })?.cause?.code;
  // Through a proxy these are about the proxy, and say nothing about the link
  if (proxyFailure((error as Error).cause)) return 'network';
  if (code === 'ENOTFOUND') return 'dns';
  if (code === 'ECONNREFUSED') return 'refused';
  if ((error as Error)?.name === 'BodyTooLargeError') return 'too-large';
  // It answered, each time with another redirect. A browser that keeps cookies may get through
  if ((error as { cause?: { message?: string } })?.cause?.message === 'redirect count exceeded') return 'redirect-loop';
  return 'network';
}

/**
 * Whether the run's policy lets a request reach a URL's host: false only for
 * an address it refuses. A name that does not resolve is not refused, and
 * behind a proxy, which resolves names itself, only an IP literal can be.
 */
async function policyAllows(url: URL): Promise<boolean> {
  const policy = currentNetPolicy();
  if (!policy.blockPrivate || policy.replay) return true;
  try {
    const proxies = proxySettings();
    if (proxies && proxyFor(url, proxies, policy)) {
      refusePrivateLiteral(policy, url);
      return true;
    }
    const lookup = lookupUnder(policy, url.hostname, url.port || (url.protocol === 'https:' ? '443' : '80'));
    if (isIP(url.hostname.replace(/^\[|\]$/g, ''))) return true;
    const refusal = await new Promise<unknown>((resolve) => lookup(url.hostname, { all: true }, (error) => resolve(error)));
    return findPrivateAddressError(refusal) === undefined;
  } catch (error) {
    if (findPrivateAddressError(error)) return false;
    throw error;
  }
}

/** A FIFO counting semaphore */
class Slots {
  private waiting: Array<() => void> = [];
  constructor(private free: number) {}

  /** @throws {RequestAbandonedError} When `signal` fires first: a budget holds for the wait too */
  async take(signal?: AbortSignal): Promise<void> {
    throwIfAbandoned(signal);
    if (this.free > 0) {
      this.free--;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const quit = () => {
        this.waiting.splice(this.waiting.indexOf(go), 1);
        reject(new RequestAbandonedError());
      };
      const go = () => {
        signal?.removeEventListener('abort', quit);
        resolve();
      };
      this.waiting.push(go);
      signal?.addEventListener('abort', quit, { once: true });
    });
  }

  give(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.free++;
  }
}

/**
 * The caller's own signal stopped the request (a budget ran out). Distinct
 * from a cancelled run, which throws `AuditAbortedError`.
 */
export class RequestAbandonedError extends Error {
  constructor() {
    super('Request abandoned by its caller');
    this.name = 'RequestAbandonedError';
  }
}

/** The run's time limit ends before the host may be asked */
class TimeLimitError extends Error {}

/** The host was given up while the request waited for it */
class HostGivenUpError extends Error {
  constructor(readonly reason: GivenUpReason) {
    super();
  }
}

/** No connection, or nothing on it, in the time a request gets */
const SILENT_CODES = new Set(['UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH']);

/** A gap between requests shorter than this is not worth a word */
const SHOWN_GAP_MS = 1_000;

function throwIfAbandoned(signal?: AbortSignal): void {
  if (signal?.aborted) throw new RequestAbandonedError();
}

export class UrlService implements UrlRequester {
  private readonly memo = new Map<string, Promise<UrlInfo>>();
  /** The size of each body the memo holds, by its key, oldest first */
  private readonly bodies = new Map<string, number>();
  private bodyBytes = 0;
  /** Host names the system's lookup did not find, and whether a DNS server says so too */
  private readonly missingNames = new Map<string, Promise<boolean>>();
  /** By host, with its port */
  private readonly certificates = new Map<string, Promise<TlsReading>>();
  /** Every host but the audited site's */
  private readonly global: Slots;
  /** The audited site's own host, apart from the rest */
  private readonly own: Slots;
  private readonly ownLimit: number;
  private readonly hosts = new Map<string, Slots>();
  private readonly pausedUntil = new Map<string, number>();
  /** Whether the run's policy lets a request through, by origin */
  private readonly allowed = new Map<string, Promise<boolean>>();
  private readonly siteHost: string | null;
  private readonly timeoutMs: number;
  private readonly perHost: number;
  private readonly maxRetryAfterMs: number;
  private readonly backoffBaseMs: number;
  /** Answers that say the host took no connection, or sent nothing on it, in time; with the host that was silent */
  private readonly silences = new WeakMap<UrlInfo, string>();
  private readonly patience: HostPatience;
  /** Requests under way or waiting, by host, with one of their URLs */
  private readonly asking = new Map<string, { requests: number; url: string }>();
  /** The status each paused host answered */
  private readonly refusals = new Map<string, number>();
  /** Told when a host asks to slow down, as a crawl's pages tell it */
  onRefused: ((refusal: { host: string; waitMs: number; status: number }) => void) | undefined;
  /**
   * Hosts a crawl covers besides the audited one. Their answers are the
   * site's own: never kept for another run, and never called external.
   */
  internalHost: ((host: string) => boolean) | undefined;
  /** The crawl's turns, once there is a crawl: every request but the ones that took theirs waits for one */
  pace: RequestPace | undefined;
  /** Network requests sent, HEAD and GET counted separately */
  requestCount = 0;
  /**
   * Random per run: lets a probe for a page that cannot exist be asked once
   * per run. A replayed run reuses the recorded one, so its probes match.
   */
  readonly runToken = currentReplay()?.runToken ?? Math.random().toString(36).slice(2, 12);
  private closed = false;

  constructor(private readonly options: UrlServiceOptions = {}) {
    this.siteHost = options.siteUrl ? new URL(options.siteUrl).host : null;
    this.timeoutMs = options.timeoutMs ?? 10000;
    this.global = new Slots(options.concurrency ?? 5);
    this.perHost = options.perHostConcurrency ?? 2;
    this.ownLimit = Math.max(1, options.ownConcurrency ?? this.perHost);
    this.own = new Slots(this.ownLimit);
    this.maxRetryAfterMs = options.maxRetryAfterMs ?? 120000;
    this.backoffBaseMs = options.backoffBaseMs ?? 5000;
    this.patience = new HostPatience(this.maxRetryAfterMs);
  }

  /** The hosts no longer asked in this run, and why */
  givenUpHosts(): GivenUpHost[] {
    return this.patience.givenUp();
  }

  /** Ask the hosts given up again, until one more failure each: later questions about them are few, and time has passed */
  tryGivenUpAgain(): void {
    this.patience.tryAgain();
  }

  /** What the requests under way are waiting for, the hosts with most of them first */
  waits(): HostWait[] {
    const now = Date.now();
    return [...this.asking]
      .sort(([, a], [, b]) => b.requests - a.requests)
      .flatMap(([host, { url }]): HostWait[] => {
        if (this.patience.isOver(host)) return [];
        const until = this.pausedUntil.get(host) ?? 0;
        if (until > now) return [{ host, reason: 'rate-limited', status: this.refusals.get(host)!, until }];
        const unanswered = this.patience.silentUrls(host);
        if (unanswered > 0) return [{ host, reason: 'no-answer', unanswered }];
        const gapMs = this.pace?.gapMs(url) ?? 0;
        return gapMs >= SHOWN_GAP_MS ? [{ host, reason: 'pace', gapMs }] : [];
      });
  }

  /**
   * About how long asking `urls` takes, one request each: the hosts that ask
   * for a gap run side by side, so it is the time of the one that takes
   * longest. Undefined when none of them asks for a gap.
   */
  pacedTime(urls: Iterable<string>): PacedTime | undefined {
    const pace = this.pace;
    if (!pace) return undefined;
    const byHost = new Map<string, { url: string; requests: number }>();
    for (const url of urls) {
      const { host } = new URL(url);
      const seen = byHost.get(host);
      if (seen) seen.requests++;
      else byHost.set(host, { url, requests: 1 });
    }
    // The site's `www.` form and its bare name wait in one queue
    const byQueue = new Map<string, number>();
    for (const [host, { url, requests }] of byHost) {
      if (this.patience.isOver(host)) continue;
      const queue = this.isOwn(url) ? '' : host;
      byQueue.set(queue, (byQueue.get(queue) ?? 0) + requests * pace.gapMs(url));
    }
    const ms = Math.max(0, ...byQueue.values());
    if (ms === 0) return undefined;
    const left = Math.max(0, (pace.endsAt?.() ?? Infinity) - Date.now());
    return { ms: Math.min(ms, left), limited: ms > left };
  }

  /**
   * Stop using the link cache: the run is over and its owner may close it.
   * The service still answers from memory.
   */
  close(): void {
    this.closed = true;
  }

  /** Whether a URL is on a different host (or port) from the audited site, and on none the crawl covers */
  isExternal(url: string): boolean {
    if (this.siteHost === null) return false;
    const { host } = new URL(url);
    return host !== this.siteHost && this.internalHost?.(host) !== true;
  }

  /** Whether a URL is the site's: {@link isOwn}, or on another host the crawl covers */
  isSite(url: string): boolean {
    return this.isOwn(url) || this.internalHost?.(new URL(url).host) === true;
  }

  /** Whether a URL is on the audited site's host, or its `www.` form or bare name */
  isOwn(url: string): boolean {
    if (this.siteHost === null) return false;
    const bare = (host: string) => host.toLowerCase().replace(/^www\./, '');
    return bare(new URL(url).host) === bare(this.siteHost);
  }

  /** Most requests in flight at once to a URL's host */
  requestsAtOnce(url: string): number {
    return this.isOwn(url) ? this.ownLimit : this.perHost;
  }

  /** A status check: HEAD, confirmed with GET when HEAD fails or is sent to an error page */
  status(url: string, signal?: AbortSignal): Promise<UrlInfo> {
    return this.get(url, {}, signal);
  }

  /** Whether a name the system did not find has no address, asked once per name */
  private isMissing(hostname: string): Promise<boolean> {
    let answer = this.missingNames.get(hostname);
    if (!answer) this.missingNames.set(hostname, (answer = isMissingName(hostname)));
    return answer;
  }

  /**
   * A status check of a URL whose first one got no answer, made once more:
   * a connection that timed out says little about a site that answers the
   * rest, and a 500, 502 or 504 is often over a minute later. The new answer
   * replaces the old one for whoever asks after; no answer replaces no status.
   */
  async statusAgain(url: string, signal?: AbortSignal): Promise<UrlInfo> {
    const known = await this.status(url, signal);
    const passing = PASSING_ERRORS.has(known.status);
    if (!passing && known.failure !== 'timeout' && known.failure !== 'network') return known;
    const key = memoKey(url, {});
    const before = this.memo.get(key);
    this.memo.delete(key);
    const keep = () => {
      if (before) this.memo.set(key, before);
      return known;
    };
    try {
      const again = await this.status(url, signal);
      return passing && again.status === 0 ? keep() : again;
    } catch (error) {
      keep();
      throw error;
    }
  }

  /**
   * What one exact URL answers first, without following a redirect: its
   * status, `Location` and headers. A status check (HEAD, confirmed with GET
   * when HEAD fails), asked once per run whoever asks: crawl link-form checks,
   * sitemap checks and redirect walks share it. `beforeFallback` is as in
   * {@link UrlRequest}; a caller that passes it has taken the crawl's turn.
   */
  firstHop(url: string, signal?: AbortSignal, beforeFallback?: () => Promise<void>): Promise<UrlInfo> {
    return this.get(url, { followRedirects: false, ...(beforeFallback && { beforeFallback, hasTurn: true }) }, signal);
  }

  /**
   * What this run already learned about a URL, asking nothing: where a status
   * check ended (`end`) and what it answered first (`first`). Call it when no
   * request is in flight, or it waits for those about this URL.
   */
  async known(url: string): Promise<{ end?: UrlInfo; first?: UrlInfo }> {
    const read = (request: UrlRequest) => this.memo.get(memoKey(url, request))?.catch(() => undefined);
    const [end, first] = await Promise.all([read({}), read({ followRedirects: false })]);
    return { ...(end && { end }), ...(first && { first }) };
  }

  /**
   * Remember what a URL answered first when a request made elsewhere saw it
   * (a crawl's page fetch passing through `/a` on its way to `/a/`), so a
   * later {@link firstHop} reads that answer instead of asking again. An
   * answer already known stands.
   */
  recordFirstHop(
    url: string,
    seen: { status: number; location?: string; failure?: UrlFailure; rateLimited?: boolean; headers?: Record<string, string> }
  ): void {
    const key = memoKey(url, { followRedirects: false });
    if (this.memo.has(key)) return;
    const headers = seen.headers ?? {};
    const info: UrlInfo = {
      url,
      status: seen.status,
      headers,
      contentType: headers['content-type'] ?? null,
      contentLength: fullLength(headers),
      finalUrl: url,
      ...(seen.location !== undefined && { location: seen.location }),
      verdict: seen.rateLimited ? 'blocked' : verdictFor(seen.status, seen.failure),
      ...(seen.rateLimited && { rateLimited: true }),
      ...(seen.failure !== undefined && { failure: seen.failure }),
    };
    this.memo.set(key, Promise.resolve(info));
  }

  /** Forget what a URL answered first: a page that gave no answer was asked again, and its new answer is recorded next */
  forgetFirstHop(url: string): void {
    this.memo.delete(memoKey(url, { followRedirects: false }));
  }

  /**
   * The URL to ask when a question is about the origin and not about one
   * page: does http lead to https, do www. and the bare name lead to one
   * host. On the audited site it is the audited URL's own path under the
   * scheme and host of `url`, so every page of a crawl asks one question and
   * reads one answer, and a single-page audit asks about its page. Another
   * host the crawl covers is asked at its root. A URL of another site is
   * returned as it is.
   */
  originUrl(url: string): string {
    if (!this.options.siteUrl) return url;
    if (!this.isOwn(url)) return this.isSite(url) ? `${new URL(url).origin}/` : url;
    const site = new URL(this.options.siteUrl);
    const asked = new URL(url);
    return `${asked.origin}${site.pathname}${site.search}`;
  }

  /**
   * Keeps the bodies in memory under the limit: the oldest go first, never the
   * one that just arrived. Those already holding an answer keep it.
   */
  private countBody(key: string, pending: Promise<UrlInfo>, info: UrlInfo): void {
    const size = info.bytes?.byteLength ?? 0;
    if (size === 0 || this.memo.get(key) !== pending) return;
    this.bodies.set(key, size);
    this.bodyBytes += size;
    const limit = this.options.memoBodyBytes ?? MEMO_BODY_BYTES;
    for (const [oldest, bytes] of this.bodies) {
      if (this.bodyBytes <= limit || oldest === key) break;
      this.bodies.delete(oldest);
      this.memo.delete(oldest);
      this.bodyBytes -= bytes;
    }
  }

  /**
   * Request a URL once per run, whoever asks.
   *
   * `signal` lets one caller stop waiting (a budget running out) without
   * cancelling the run. A request it aborted is forgotten, so a later caller
   * asks again rather than inheriting the abort. It holds for a request
   * another caller started, too: that one goes on, for its own caller.
   */
  get(url: string, request: UrlRequest = {}, signal?: AbortSignal): Promise<UrlInfo> {
    const key = memoKey(url, request);
    const known = this.memo.get(key);
    const started = known ?? this.load(url, request, signal);
    if (!known) {
      this.memo.set(key, started);
      started.then(
        (info) => {
          this.countBody(key, started, info);
          // The caller asks again itself, and must not read the refusal
          if (request.refusedAtOnce && info.rateLimited && this.memo.get(key) === started) this.memo.delete(key);
        },
        () => {
          if (this.memo.get(key) === started) this.memo.delete(key);
        }
      );
    }
    const pending = known ? this.join(known, () => this.get(url, request, signal), signal) : started;
    if (!currentReplay()) return pending;
    // Every rule that reads an answer the recordings did not have is told,
    // not only the first one to ask
    return pending.then((info) => {
      if (info.failure === 'replay-miss') markReplayMiss(info.url);
      return info;
    });
  }

  /** Wait for a request another caller started, no longer than `signal` lets this one, and ask `again` when that caller gave it up */
  private async join(known: Promise<UrlInfo>, again: () => Promise<UrlInfo>, signal?: AbortSignal): Promise<UrlInfo> {
    let quit = () => {};
    try {
      if (!signal) return await known;
      const over = new Promise<never>((_, reject) => {
        quit = () => reject(new RequestAbandonedError());
        if (signal.aborted) quit();
        else signal.addEventListener('abort', quit, { once: true });
      });
      return await Promise.race([known, over]);
    } catch (error) {
      if (!(error instanceof RequestAbandonedError) || signal?.aborted) throw error;
      return again();
    } finally {
      signal?.removeEventListener('abort', quit);
    }
  }

  /**
   * The certificate and TLS version of an `https:` URL's host, read once per
   * run whatever page asks: one handshake inside the host's request limits,
   * no HTTP request (so not in {@link requestCount}). A reading that failed is
   * remembered like any other: a crawl does not try again on every page.
   */
  certificate(url: string): Promise<TlsReading> {
    const host = tlsHostOf(url);
    const known = this.certificates.get(host);
    if (known) return known;
    const { signal } = this.options;
    const read = () =>
      this.limited(host, this.isOwn(url), async () => {
        const reading = await readCertificate(url, { timeoutMs: this.timeoutMs, ...(signal && { signal }) });
        throwIfAborted(signal);
        return reading;
      });
    const pending = currentReplay()?.certificate(host, read) ?? read();
    this.certificates.set(host, pending);
    pending.catch(() => this.certificates.delete(host));
    return pending;
  }

  /** Whether the persisted cache may answer for, and store, this request */
  private persists(url: string, request: UrlRequest): boolean {
    return (
      !this.closed &&
      !!this.options.cache &&
      request.method === undefined &&
      request.followRedirects !== false &&
      request.headers === undefined &&
      request.needBytes === undefined &&
      this.isExternal(url) &&
      // The site's own `www.` form or bare name: its owner fixes a link and
      // audits again, and must not read last week's answer
      !this.isOwn(url)
    );
  }

  /**
   * The cache saves requests; it never decides an answer. A cache that
   * opened and then fails (locked, disk full, corrupt) reads as a miss and
   * skips the write, so it costs speed, never the audit.
   */
  private readCache(url: string): ReturnType<StatusCache['get']> {
    try {
      return this.options.cache!.get(url);
    } catch {
      return null;
    }
  }

  private writeCache(url: string, { status, finalUrl, redirectStatus }: UrlInfo): void {
    try {
      this.options.cache!.set(url, status, undefined, finalUrl, redirectStatus);
    } catch {
      // Not remembered; the answer itself stands
    }
  }

  private mayAsk(raw: string): Promise<boolean> {
    const url = new URL(raw);
    let answer = this.allowed.get(url.origin);
    if (!answer) this.allowed.set(url.origin, (answer = policyAllows(url)));
    return answer;
  }

  private async load(url: string, request: UrlRequest, signal?: AbortSignal): Promise<UrlInfo> {
    const persists = this.persists(url, request);
    if (persists && !this.options.refresh) {
      const hit = this.readCache(url);
      // A row that does not say where the link ends (written before 9.0.0) is
      // asked again: read as "no redirect", it would pass links that do
      if (hit?.isValid && hit.finalUrl !== undefined) {
        const verdict = verdictFor(hit.statusCode);
        // Only settled answers are stored; anything else is asked again
        // and where this run may not ask, an earlier run's answer is not told:
        // the request below is refused, and says so
        if ((verdict === 'ok' || GONE_STATUSES.has(hit.statusCode)) && (await this.mayAsk(url)) && (await this.mayAsk(hit.finalUrl))) {
          return {
            url,
            status: hit.statusCode,
            headers: {},
            contentType: null,
            contentLength: null,
            finalUrl: hit.finalUrl,
            ...(hit.redirectStatus !== undefined && { redirectStatus: hit.redirectStatus }),
            verdict,
            cached: true,
          };
        }
      }
    }

    const info = await this.withRateLimitRetries(url, request, signal);
    // A 5xx or DNS failure can be a short outage: remembered for this run
    // only, so it does not read as broken for the cache's whole lifetime.
    if (persists && !this.closed && (info.verdict === 'ok' || GONE_STATUSES.has(info.status))) {
      this.writeCache(url, info);
    }
    // The URL a followed status check ended at answered without redirecting:
    // that is its first hop, and a redirect walk need not ask it again. The
    // URLs that redirected on the way are remembered as they answer (see
    // `firstHopsFrom`).
    if (request.method === undefined && request.followRedirects !== false && request.needBytes === undefined && !request.headers && info.status !== 0) {
      const seen = { status: info.status, headers: info.headers, ...(info.rateLimited && { rateLimited: true }) };
      this.recordFirstHop(info.finalUrl, seen);
      if (sameRequest(info.finalUrl, url)) this.recordFirstHop(url, seen);
    }
    return info;
  }

  private async withRateLimitRetries(url: string, request: UrlRequest, signal?: AbortSignal): Promise<UrlInfo> {
    try {
      return await this.whileAsking(url, () => this.askUntilAnswered(url, request, signal));
    } catch (error) {
      const failure = error instanceof HostGivenUpError ? (`host-${error.reason}` as const) : error instanceof TimeLimitError ? 'time-limit' : undefined;
      if (!failure) throw error;
      return { url, status: 0, headers: {}, contentType: null, contentLength: null, finalUrl: url, verdict: 'unknown', failure };
    }
  }

  /** Counts a request as waiting for its host, for {@link waits} */
  private async whileAsking<T>(url: string, fn: () => Promise<T>): Promise<T> {
    const { host } = new URL(url);
    const asking = this.asking.get(host) ?? { requests: 0, url };
    this.asking.set(host, asking);
    asking.requests++;
    try {
      return await fn();
    } finally {
      if (--asking.requests === 0) this.asking.delete(host);
    }
  }

  /**
   * Ask again while the host answers 429 or 503, as a crawl does. The host
   * that refuses is the one waited for and counted: a link that redirects to
   * another site does not hold up the host it is on.
   *
   * @throws {HostGivenUpError} When the host is not asked any more
   * @throws {TimeLimitError}
   */
  private async askUntilAnswered(url: string, request: UrlRequest, signal?: AbortSignal): Promise<UrlInfo> {
    const { host } = new URL(url);
    const own = this.isOwn(url);
    let refusal: UrlInfo | undefined;
    for (let attempt = 1; ; attempt++) {
      // The caller's turn is for its first request; a retry takes its own
      const paced = request.hasTurn && attempt === 1 ? undefined : url;
      if (paced !== undefined) await this.pace?.ready(paced, signal);
      // A URL that was refused itself keeps that answer
      if (refusal && this.patience.isOver(host)) return refusal;
      this.throwIfGivenUp(host);
      let info: UrlInfo;
      try {
        info = await this.limited(host, own, () => this.attempt(url, request, signal), signal, paced, () => {
          this.throwIfGivenUp(host);
          this.throwIfPausedPastEnd(host);
        });
      } catch (error) {
        if (refusal && error instanceof HostGivenUpError) return refusal;
        if (refusal && error instanceof TimeLimitError) return { ...refusal, retryCut: true };
        throw error;
      }
      const silent = this.silences.get(info);
      if (silent !== undefined) {
        this.patience.silent(silent, url, silent === host && this.isSite(url));
        // It redirected to the host that is silent
        if (silent !== host) this.patience.answered(host);
      }
      const by = new URL(info.finalUrl).host;
      const refused = info.status === 429 || info.status === 503;
      if (info.status !== 0 && !(refused && by === host)) this.patience.answered(host);
      if (!refused) {
        if (info.status !== 0) this.pace?.answered(info.finalUrl);
        return info;
      }

      if (request.refusedAtOnce) return { ...info, rateLimited: true, verdict: 'blocked' };

      const now = Date.now();
      const pausedUntil = this.pausedUntil.get(by) ?? 0;
      const requested = parseRetryAfter(info.headers['retry-after']);
      // Requests take turns, so the waits grow with the host's refusals, not only with this URL's
      const asked = requested ?? this.backoffBaseMs * 2 ** Math.max(attempt - 1, this.patience.pausesInRow(by));
      const wait = Math.min(asked, this.maxRetryAfterMs);
      refusal = { ...info, rateLimited: true, verdict: 'blocked' };
      this.patience.refused(by, info.finalUrl, info.status, asked, this.isSite(info.finalUrl));
      if (attempt > MAX_RATE_LIMIT_RETRIES || this.patience.isOver(by)) return refusal;
      // Refusals of requests that were under way together are one pause
      if (pausedUntil <= now) this.patience.paused(by, wait);
      const until = Math.max(pausedUntil, now + wait);
      this.pausedUntil.set(by, until);
      this.refusals.set(by, info.status);
      this.pace?.pause(info.finalUrl, until, info.status);
      this.onRefused?.({ host: by, waitMs: wait, status: info.status });
      if (by !== host) {
        await this.whileAsking(info.finalUrl, () => waitUnlessAborted(until - now, this.options.signal, signal));
        throwIfAborted(this.options.signal);
        throwIfAbandoned(signal);
      }
    }
  }

  /** @throws {HostGivenUpError} */
  private throwIfGivenUp(host: string): void {
    if (this.patience.isOver(host)) throw new HostGivenUpError(this.patience.skip(host));
  }

  /** @throws {TimeLimitError} When the host's pause ends after the run's time limit: a `Retry-After` may be minutes */
  private throwIfPausedPastEnd(host: string): void {
    const endsAt = this.pace?.endsAt?.();
    const until = this.pausedUntil.get(host) ?? 0;
    if (endsAt !== undefined && until > Date.now() && until >= endsAt) throw new TimeLimitError();
  }

  /**
   * Run one request inside its limits: the global and per-host ones, or,
   * for the audited site's own host, its own pool. The site's link checks
   * then never queue behind slow external hosts, nor theirs behind the site.
   * `paced` is the URL to take the crawl's turn for. A host that asks for a
   * gap takes no global slot: it starts one request a gap, and would hold the
   * slot while it waits. `check` may throw once the wait for a slot or a pause
   * is over, before the request takes a turn.
   */
  private async limited<T>(host: string, own: boolean, run: () => Promise<T>, signal?: AbortSignal, paced?: string, check?: () => void): Promise<T> {
    const shared = !own && !(paced !== undefined && this.pace && this.pace.gapMs(paced) > 0);
    let slots = own ? this.own : this.hosts.get(host);
    if (!slots) {
      slots = new Slots(this.perHost);
      this.hosts.set(host, slots);
    }
    await slots.take(signal);
    try {
      // The host's pause is waited out without a shared slot, so a host that
      // asked for minutes does not hold up every other one. It is read again
      // once the slot is taken: a sibling's 429 may have set it meanwhile.
      for (;;) {
        check?.();
        const paused = (this.pausedUntil.get(host) ?? 0) - Date.now();
        if (paused > 0) {
          await waitUnlessAborted(paused, this.options.signal, signal);
          check?.();
        }
        if (paced !== undefined) await this.takeTurn(paced, signal);
        throwIfAborted(this.options.signal);
        throwIfAbandoned(signal);
        if (shared) await this.global.take(signal);
        if ((this.pausedUntil.get(host) ?? 0) <= Date.now()) break;
        if (shared) this.global.give();
      }
      try {
        return await run();
      } finally {
        if (shared) this.global.give();
      }
    } finally {
      slots.give();
    }
  }

  /** @throws {TimeLimitError} When the turn comes after the run's time limit */
  private async takeTurn(url: string, signal?: AbortSignal): Promise<void> {
    if (!this.pace || (await this.pace.turn(url, signal))) return;
    throwIfAborted(this.options.signal);
    throwIfAbandoned(signal);
    throw new TimeLimitError();
  }

  /** One status check or one plain request, without rate-limit retries */
  private async attempt(url: string, request: UrlRequest, signal?: AbortSignal): Promise<UrlInfo> {
    if (request.method === undefined && request.needBytes === undefined) {
      const head = await this.send(url, { ...request, method: 'HEAD' }, signal);
      // Some servers send a HEAD to an error page and give a GET what it asked for
      const misled = request.followRedirects !== false && endsAtErrorPage(url, head.finalUrl);
      if (head.status !== 0 && head.status < 400 && !misled) return head;
      if (request.beforeFallback) {
        await request.beforeFallback();
        throwIfAborted(this.options.signal);
        throwIfAbandoned(signal);
      }
      if (!request.hasTurn) await this.takeTurn(url, signal);
      const get = await this.send(url, { ...request, method: 'GET' }, signal);
      if (get.status !== 0) {
        // The redirect the HEAD met is not what the URL answers
        if (misled && sameRequest(get.finalUrl, url)) this.memo.delete(memoKey(url, { followRedirects: false }));
        return get;
      }
      if (misled && head.status < 400) return head;
      // Silent only when both were
      if (!this.silences.has(get)) this.silences.delete(head);
      if (head.status === 0 || head.status === 429 || head.status === 503) return head;
      // Servers answer HEAD with statuses a visitor never gets: without the
      // GET that confirms it, this one is not verified, whatever stopped the GET
      return { ...get, verdict: 'unknown', failure: get.failure === 'dns' || get.failure === 'refused' ? 'network' : get.failure! };
    }
    return this.send(url, request, signal);
  }

  /** Remembers the first answer of each URL that redirects, from `url` on, as a followed request is told them */
  private firstHopsFrom(url: string): (status: number, headers: Headers) => void {
    let current: string | undefined = url;
    return (status, headers) => {
      const asked = current;
      const target = headers.get('location');
      current = undefined;
      if (asked === undefined || target === null || !REDIRECTS.has(status) || !URL.canParse(target, asked)) return;
      current = new URL(target, asked).href;
      this.recordFirstHop(asked, { status, location: current, headers: keptHeaders(headers) });
    };
  }

  private async send(url: string, request: UrlRequest, signal?: AbortSignal): Promise<UrlInfo> {
    const signals = [this.options.signal, signal].filter((s): s is AbortSignal => !!s);
    const timer = requestSignal(request.timeoutMs ?? this.timeoutMs, signals.length ? AbortSignal.any(signals) : undefined);
    const method = request.needBytes !== undefined ? 'GET' : (request.method ?? 'GET');
    const headers: Record<string, string> = { 'User-Agent': getUserAgent(), 'Accept-Language': ACCEPT_LANGUAGE, ...request.headers };
    // A status check stands for what a browser gets: an image service answers with the PNG when WebP is not asked for
    if (request.needBytes === undefined && !Object.keys(headers).some((name) => name.toLowerCase() === 'accept')) headers['Accept'] = BROWSER_ACCEPT;
    if (typeof request.needBytes === 'number') headers['Range'] = `bytes=0-${request.needBytes - 1}`;
    this.requestCount++;
    const follows = request.followRedirects !== false;
    // What a status check passes through is what `firstHop` would be told
    const learn = follows && method === 'HEAD' && !request.headers ? this.firstHopsFrom(url) : undefined;
    /** The URL an answer is waited for: what the last redirect led to */
    let waitingFor: string | undefined = url;
    let redirectStatus: number | undefined;
    let redirects = 0;
    const sent = performance.now();
    request.heard?.(0);
    try {
      const response = await netFetch(
        url,
        { method, headers, redirect: follows ? 'follow' : 'manual', signal: timer.signal },
        {
          onAnswer: (status, answered) => {
            learn?.(status, answered);
            const target = answered.get('location');
            if (waitingFor === url && follows && REDIRECTS.has(status) && target !== null) redirectStatus ??= status;
            if (follows && REDIRECTS.has(status) && target !== null) redirects++;
            waitingFor = follows && REDIRECTS.has(status) && target !== null && URL.canParse(target, waitingFor) ? new URL(target, waitingFor).href : undefined;
          },
        }
      );
      const responseMs = Math.round(performance.now() - sent);
      request.heard?.(response.status);
      const kept = keptHeaders(response.headers);
      let bytes: Uint8Array | undefined;
      let bodyBytes: number | undefined;
      let bodyCut = false as boolean;
      if (request.needBytes === 'all') bytes = await readBodyCapped(response, request.maxBytes ?? MAX_PAGE_BYTES);
      else if (typeof request.needBytes === 'number') bytes = await readBytesPrefix(response, request.needBytes);
      else if (request.countBody !== undefined) {
        bodyBytes = await countBodyBytes(response, request.countBody).catch((error: unknown) => {
          // The status stands; only the size is not known
          if (this.options.signal?.aborted || signal?.aborted) throw error;
          bodyCut = true;
          return undefined;
        });
      } else await response.body?.cancel().catch(() => {});
      return {
        url,
        status: response.status,
        headers: kept,
        contentType: kept['content-type'] ?? null,
        contentLength: fullLength(kept),
        finalUrl: response.url || url,
        ...(redirectStatus !== undefined && { redirectStatus }),
        ...(redirects > 0 && { redirects }),
        ...(request.timed && { responseMs }),
        ...(kept['location'] && { location: new URL(kept['location'], url).href }),
        ...(bytes && { bytes }),
        ...(bodyBytes !== undefined && { bodyBytes: Math.min(bodyBytes, request.countBody!) }),
        ...(bodyBytes !== undefined && bodyBytes > request.countBody! && { bodyCapped: true as const }),
        ...(bodyCut && { bodyCut: true as const }),
        verdict: verdictFor(response.status),
      };
    } catch (error) {
      throwIfAborted(this.options.signal);
      throwIfAbandoned(signal);
      let failure = failureOf(error, timer.timedOut());
      const missing = failure === 'dns' ? nameNotFound(error) : undefined;
      if (missing !== undefined && !(await this.isMissing(missing))) failure = 'network';
      const info: UrlInfo = { url, status: 0, headers: {}, contentType: null, contentLength: null, finalUrl: url, verdict: verdictFor(0, failure), failure, ...(redirectStatus !== undefined && { redirectStatus }) };
      if (failure === 'dns' && missing !== undefined && missing !== new URL(url).hostname) info.missingHost = missing;
      const code = (error as { cause?: { code?: string } })?.cause?.code;
      if (waitingFor !== undefined && (failure === 'timeout' || (failure === 'network' && SILENT_CODES.has(code ?? '')))) {
        this.silences.set(info, new URL(waitingFor).host);
      }
      return info;
    } finally {
      timer.dispose();
    }
  }
}

function keptHeaders(headers: Headers): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const name of [...KEPT_HEADERS, 'retry-after']) {
    const value = headers.get(name);
    if (value !== null) kept[name] = value;
  }
  return kept;
}

/** Whether two spellings ask a server for the same thing: they differ in the fragment or in what URL parsing normalises */
function sameRequest(a: string, b: string): boolean {
  const plain = (raw: string) => {
    const url = new URL(raw);
    url.hash = '';
    return url.href;
  };
  return plain(a) === plain(b);
}

/** Content-Length, or the total after the slash of a Content-Range */
function fullLength(headers: Record<string, string>): number | null {
  const range = headers['content-range']?.match(/\/(\d+)\s*$/);
  if (range) return Number(range[1]);
  const length = Number(headers['content-length']);
  return headers['content-length'] !== undefined && Number.isFinite(length) ? length : null;
}

function memoKey(url: string, request: UrlRequest): string {
  const headers = request.headers
    ? Object.entries(request.headers)
        .map(([k, v]) => [k.toLowerCase(), v])
        .sort(([a], [b]) => a.localeCompare(b))
    : [];
  return JSON.stringify([url, request.method ?? 'STATUS', request.followRedirects !== false, headers, request.needBytes ?? null, request.maxBytes ?? null, ...(request.countBody !== undefined ? [`counted ${request.countBody}`] : []), ...(request.timed ? [`timed ${Number(request.timed)}`] : [])]);
}

/**
 * A whole body as text, shaped like `fetchPage`'s result, asked once per run.
 *
 * Throws when nothing answered, as `fetchPage` does, so a rule moved onto the
 * service keeps its error handling. 30 s, `fetchPage`'s default: robots.txt
 * and sitemaps can be slow.
 */
export async function getText(
  context: { url: string; urls?: UrlRequester; signal?: AbortSignal },
  url: string,
  options: { maxBytes?: number } = {}
): Promise<{ statusCode: number; html: string; headers: Record<string, string>; finalUrl: string }> {
  const info = await urlServiceFor(context).get(url, {
    method: 'GET',
    needBytes: 'all',
    timeoutMs: 30_000,
    ...(options.maxBytes !== undefined && { maxBytes: options.maxBytes }),
  });
  if (info.status === 0) throw new Error(`${url} did not answer (${info.failure ?? 'network'})`);
  return { statusCode: info.status, html: new TextDecoder('utf-8').decode(info.bytes ?? new Uint8Array(0)), headers: info.headers, finalUrl: info.finalUrl };
}

/**
 * Follow a URL's redirects one hop at a time, each hop the URL's first-hop
 * check asked once per run (see `UrlService.firstHop`), so a hop many links
 * share (`/old` to `/new`) is one request, shared with the crawl's checks.
 *
 * Same result as `fetchUrlWithRedirects`: status 0 for no answer, and for a
 * chain longer than `maxRedirects`. A hop back to a URL already in the chain
 * stops there with `loop: true`: the chain ends with the repeated URL.
 */
export async function redirectChain(
  context: { url: string; urls?: UrlRequester; signal?: AbortSignal },
  url: string,
  maxRedirects = 5
): Promise<{ finalUrl: string; statusCode: number; redirectCount: number; chain: string[]; loop?: true }> {
  const urls = urlServiceFor(context);
  const chain = [url];
  let current = url;
  for (let hops = 0; hops < maxRedirects; hops++) {
    const info = await urls.firstHop(current);
    if (info.status >= 300 && info.status < 400 && info.location) {
      const repeated = chain.includes(info.location);
      chain.push(info.location);
      if (repeated) return { finalUrl: info.location, statusCode: info.status, redirectCount: hops + 1, chain, loop: true };
      current = info.location;
      continue;
    }
    return { finalUrl: current, statusCode: info.status, redirectCount: hops, chain };
  }
  return { finalUrl: current, statusCode: 0, redirectCount: maxRedirects, chain };
}

/**
 * The run's service, or a fresh one for a rule called on its own (tests,
 * library callers), which then behaves as the rule always did: uncached.
 */
export function urlServiceFor(context: { url: string; urls?: UrlRequester; signal?: AbortSignal }): UrlRequester {
  return context.urls ?? new UrlService({ siteUrl: context.url, ...(context.signal && { signal: context.signal }) });
}
