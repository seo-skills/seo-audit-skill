/**
 * Record a run's HTTP requests once, then repeat the run from the recording
 * with no network at all. Developer tooling for comparing two builds on the
 * same responses (`scripts/verdict-diff.mjs`); not a user feature.
 *
 * Turned on by the environment, so every entry point gets it:
 *
 *   SEOMATOR_REPLAY=record|playback  SEOMATOR_REPLAY_DIR=<folder>
 *
 * or by the Auditor's `replay` option. One folder holds one site:
 *
 *   http.json      responses, in undici's SnapshotAgent format
 *   failures.json  requests that got no response (DNS, refused, reset,
 *                  refused by the network guard), replayed as the same error
 *   tls.json       the certificate and TLS version each host showed
 *   run.json       the run token, the run clock and each page's response time
 *   render/        one HAR per browser render, without the requests that
 *                  got no response (see `dropUnansweredHarEntries`)
 *
 * - `record` (tee): a request already in the folder is answered from it; any
 *   other goes to the network through the run's network guard and is added.
 *   Run it again to fill what an earlier run missed: requests that ended
 *   before a response (time limits) are in its manifest, and requests that
 *   failed (DNS, reset), were rate limited (429, 503) or were cut short by
 *   their caller are asked again. One response is kept per request, the
 *   best one seen (see `ReplaySession.store`).
 * - `playback`: nothing reaches the network and no DNS lookup is made. A
 *   request with no recording fails with {@link ReplayMissError} (code
 *   `replay-miss`), never with an HTTP status. A page fetch that misses is a
 *   failed page; a rule whose request misses is not measured
 *   (`could-not-verify`). The run carries on either way.
 *
 * Replay covers what the Auditor runs (`audit`, `analyze`, the dashboard, the
 * desktop app, MCP audits). Under SEOMATOR_REPLAY=playback any other request
 * (`seomator crawl`, say) fails as a miss rather than reach the network. The
 * desktop app's renders are not replayed: they load in an Electron window,
 * whose requests never pass through this layer, so they reach the network in
 * either mode. Its HTTP fetches and checks are replayed.
 *
 * Each run's misses are listed in its manifest. Only `seomator audit` writes
 * it, beside `-o <name>.json` as `<name>.replay-manifest.json`; `analyze`, the
 * dashboard, the desktop app and MCP replay without keeping one, so their
 * misses show only as failed pages and unmeasured rules. In playback the probe
 * token, the clock (`context.now`) and page response times come from
 * `run.json`, and the persisted link cache is never opened, so no answer
 * comes from an earlier run.
 *
 * Matching is on method, URL and the Range header only: the User-Agent and
 * the other headers fetch adds do not change which recording answers.
 *
 * SnapshotAgent only loads, matches and saves here; three of its behaviours
 * are worked around. Its own record mode crashes the process when a caller
 * cancels a response body mid-stream (every status check does), so recording
 * goes through {@link recordingHandler}. Its recorder joins a repeated
 * response header into one value, which breaks `Set-Cookie`, so the stored
 * headers keep every value. Its playback hands Node 20 and 22's fetch such a
 * header as an array, which they join again, so {@link deliverResponse}
 * answers instead.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Dispatcher, SnapshotAgent } from 'undici';
import { currentNetPolicy, type NetPolicy } from './policy.js';
import { PrivateAddressError, findPrivateAddressError, networkDispatcher } from './fetch.js';
import { isTlsUnreadable, type TlsReading } from './tls.js';

export type ReplayMode = 'record' | 'playback';

export interface ReplayOptions {
  mode: ReplayMode;
  /** The folder holding one site's recordings */
  dir: string;
}

/** `SEOMATOR_REPLAY` and `SEOMATOR_REPLAY_DIR`, or undefined when replay is off */
export function replayOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): ReplayOptions | undefined {
  const mode = env.SEOMATOR_REPLAY?.trim();
  if (!mode) return undefined;
  if (mode !== 'record' && mode !== 'playback') {
    throw new Error(`SEOMATOR_REPLAY must be "record" or "playback", not "${mode}"`);
  }
  const dir = env.SEOMATOR_REPLAY_DIR?.trim();
  if (!dir) throw new Error('SEOMATOR_REPLAY needs SEOMATOR_REPLAY_DIR, the folder that holds the recordings');
  return { mode, dir: path.resolve(dir) };
}

/** A request the recordings have no answer for, in playback */
export class ReplayMissError extends Error {
  readonly code = 'replay-miss';
  constructor(
    readonly method: string,
    readonly url: string,
    readonly recordings: string
  ) {
    super(`replay-miss: no recording of ${method} ${url} in ${recordings}`);
    this.name = 'ReplayMissError';
  }
}

/** The miss in an error's cause chain, if any */
export function findReplayMiss(error: unknown): ReplayMissError | undefined {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    if (current instanceof ReplayMissError) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** What a request with no recording was for */
export type ReplayPurpose = 'page' | 'rule' | 'run' | 'render';

export interface ReplayManifest {
  version: 1;
  mode: ReplayMode;
  recordings: string;
  /** Pages were rendered under replay, so their timing is not real */
  render: boolean;
  /**
   * Requests with no recording, sorted by URL then method. In record mode,
   * the requests that ended before a response arrived (time limits, and a
   * render's requests still open or failed when it closed).
   */
  misses: Array<{ method: string; url: string; purposes: ReplayPurpose[] }>;
}

/** The manifest file the CLI writes beside a report file */
export function replayManifestPath(reportPath: string): string {
  return /\.json$/i.test(reportPath) ? reportPath.replace(/\.json$/i, '.replay-manifest.json') : `${reportPath}.replay-manifest.json`;
}

/**
 * A page fetch or a rule run under replay. A miss inside it is remembered,
 * so the rule can be reported as not measured instead of judged on a
 * request that never happened.
 */
export class ReplayScope {
  /** The first URL this scope (or one inside it) had no recording for */
  missed: string | undefined;

  constructor(
    readonly purpose: 'page' | 'rule',
    private readonly parent?: ReplayScope
  ) {}

  run<T>(fn: () => T): T {
    return scopes.run(this, fn);
  }

  label(): ReplayPurpose {
    return this.purpose === 'rule' || this.parent?.label() === 'rule' ? 'rule' : this.purpose;
  }

  markMissed(url: string): void {
    this.missed ??= url;
    this.parent?.markMissed(url);
  }
}

const scopes = new AsyncLocalStorage<ReplayScope>();

/** The current run's replay session; undefined when the run is live */
export function currentReplay(): ReplaySession | undefined {
  return currentNetPolicy().replay;
}

/** A scope for a page fetch or a rule, or undefined when the run is live */
export function replayScope(purpose: 'page' | 'rule'): ReplayScope | undefined {
  return currentReplay() ? new ReplayScope(purpose, scopes.getStore()) : undefined;
}

/** A page fetch's response time: the recorded one under replay, else `measured` */
export function replayedResponseTime(url: string, measured: number): number {
  return currentReplay()?.responseTime(url, measured) ?? measured;
}

/** Tell the enclosing rule that an answer it read was a miss */
export function markReplayMiss(url: string): void {
  scopes.getStore()?.markMissed(url);
}

interface RecordedFailure {
  name: string;
  message: string;
  code?: string;
  /** For a refusal by the network guard */
  host?: string;
  address?: string;
}

interface RunRecord {
  version: 1;
  /** The URL service's probe token, so probe URLs match the recording */
  runToken: string;
  /** The run clock, `context.now` */
  startedAt: number;
  /** Page fetch time in ms, by requested URL */
  responseTimes: Record<string, number>;
  /** Requests whose recorded body was cut short by the caller */
  partial: string[];
}

type Headers = Record<string, string | string[]>;

interface Captured {
  statusCode: number;
  headers: Headers;
  body: Buffer;
  complete: boolean;
}

const HTTP_FILE = 'http.json';
const FAILURES_FILE = 'failures.json';
const TLS_FILE = 'tls.json';
const RUN_FILE = 'run.json';

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(`replay: cannot read ${file}: ${(error as Error).message}`);
  }
}

function writeJson(file: string, value: unknown): void {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
}

/** One header's value from any of the shapes undici passes request headers in */
function requestHeader(headers: unknown, name: string): string | undefined {
  if (!headers) return undefined;
  const entries: Array<[unknown, unknown]> = [];
  if (Array.isArray(headers)) {
    if (headers.length > 0 && Array.isArray(headers[0])) entries.push(...(headers as Array<[unknown, unknown]>));
    else for (let i = 0; i + 1 < headers.length; i += 2) entries.push([headers[i], headers[i + 1]]);
  } else if (typeof headers === 'object') {
    entries.push(...Object.entries(headers as Record<string, unknown>));
  }
  for (const [key, value] of entries) {
    if (String(key).toLowerCase() === name) return Array.isArray(value) ? value.join(', ') : String(value);
  }
  return undefined;
}

function requestKey(method: string, url: string, headers: unknown): string {
  const range = requestHeader(headers, 'range');
  return `${method} ${url}${range ? ` range=${range}` : ''}`;
}

/** Response headers as an object, every value of a repeated header kept */
function headersOf(raw: Array<Buffer | string>): Headers {
  const out: Headers = {};
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const name = raw[i].toString('latin1').toLowerCase();
    const value = raw[i + 1].toString('latin1');
    const previous = out[name];
    out[name] = previous === undefined ? value : Array.isArray(previous) ? [...previous, value] : [previous, value];
  }
  return out;
}

function isAbort(error: Error): boolean {
  const code = (error as { code?: string }).code;
  return error.name === 'AbortError' || error.name === 'TimeoutError' || code === 'UND_ERR_ABORTED' || code === 'ABORT_ERR';
}

function describeFailure(error: Error): RecordedFailure {
  const refused = findPrivateAddressError(error);
  if (refused) return { name: refused.name, message: refused.message, code: refused.code, host: refused.host, address: refused.address };
  const code = (error as { code?: string }).code ?? (error.cause as { code?: string } | undefined)?.code;
  return { name: error.name, message: error.message, ...(code && { code }) };
}

function rebuildFailure(failure: RecordedFailure): Error {
  if (failure.code === 'private-address') return new PrivateAddressError(failure.host ?? '', failure.address ?? '');
  const error = new Error(failure.message) as Error & { code?: string };
  error.name = failure.name;
  if (failure.code) error.code = failure.code;
  return error;
}

/** Hand an error to a fetch handler as the network would */
export function deliverError(handler: Dispatcher.DispatchHandler, error: Error): boolean {
  if (typeof handler.onError === 'function') {
    handler.onError(error);
    return true;
  }
  if (typeof handler.onResponseError === 'function') {
    const controller = { abort() {}, pause() {}, resume() {}, aborted: false, paused: false, reason: null };
    handler.onResponseError(controller as unknown as Dispatcher.DispatchController, error);
    return true;
  }
  throw error;
}

/**
 * A copy of one live response, filled in as it passes through to fetch.
 *
 * A response whose body the caller cancelled is kept as far as it arrived:
 * the caller read no further, so a replay needs no more. A request that
 * failed before any response is kept as its error; one the caller abandoned
 * before a response (a time limit) is not kept at all.
 */
class ResponseCopy {
  private statusCode: number | undefined;
  private headers: Headers = {};
  private readonly chunks: Buffer[] = [];

  constructor(private readonly done: (captured: Captured | null, error?: Error) => void) {}

  start(statusCode: number, headers: Headers): void {
    // An informational response (103 Early Hints) comes before the real one
    if (statusCode < 200) return;
    this.statusCode = statusCode;
    this.headers = headers;
  }

  data(chunk: Buffer): void {
    this.chunks.push(Buffer.from(chunk));
  }

  end(): void {
    this.done(this.captured(true));
  }

  fail(error: Error): void {
    this.done(this.statusCode === undefined ? null : this.captured(false), error);
  }

  private captured(complete: boolean): Captured {
    return { statusCode: this.statusCode ?? 0, headers: this.headers, body: Buffer.concat(this.chunks), complete };
  }
}

/**
 * The platform fetch hands a dispatcher one of two kinds of handler, by the
 * undici inside Node: `onConnect`, `onHeaders`, ... up to Node 24, and
 * `onRequestStart`, `onResponseStart`, ... alone in Node 26, which never
 * calls or has the older ones. A handler of the wrong kind is not an error:
 * its callbacks are missing, and the fetch waits for ever.
 */
function takesController(handler: Dispatcher.DispatchHandler): boolean {
  return typeof handler.onRequestStart === 'function';
}

/** Passes a live response through to fetch, in the calls fetch's own handler takes, with a copy to `copy` */
function recordingHandler(inner: Dispatcher.DispatchHandler, copy: ResponseCopy): Dispatcher.DispatchHandler {
  if (takesController(inner)) {
    return {
      onRequestStart: (controller, context) => inner.onRequestStart?.(controller, context),
      onRequestUpgrade: (controller, statusCode, headers, socket) => inner.onRequestUpgrade?.(controller, statusCode, headers, socket),
      onResponseStarted: () => inner.onResponseStarted?.(),
      onResponseStart(controller, statusCode, headers, statusText) {
        copy.start(statusCode, { ...headers } as Headers);
        inner.onResponseStart?.(controller, statusCode, headers, statusText);
      },
      onResponseData(controller, chunk) {
        copy.data(chunk);
        inner.onResponseData?.(controller, chunk);
      },
      onResponseEnd(controller, trailers) {
        copy.end();
        inner.onResponseEnd?.(controller, trailers);
      },
      onResponseError(controller, error) {
        copy.fail(error);
        inner.onResponseError?.(controller, error);
      },
    };
  }
  return {
    // undici passes a context its types leave out
    onConnect: (...args) => inner.onConnect?.(...args),
    onUpgrade: (statusCode, headers, socket) => inner.onUpgrade?.(statusCode, headers, socket),
    onResponseStarted: () => inner.onResponseStarted?.(),
    onBodySent: (chunkSize, totalBytesSent) => inner.onBodySent?.(chunkSize, totalBytesSent),
    onHeaders(statusCode, headers, resume, statusText) {
      copy.start(statusCode, headersOf(headers));
      return inner.onHeaders?.(statusCode, headers, resume, statusText) ?? true;
    },
    onData(chunk) {
      copy.data(chunk);
      return inner.onData?.(chunk) ?? true;
    },
    onComplete(trailers) {
      copy.end();
      inner.onComplete?.(trailers);
    },
    onError(error) {
      copy.fail(error);
      inner.onError?.(error);
    },
  };
}

/**
 * Answer a request with a recorded response, as the network would: every
 * value of a repeated header on its own, in the calls the handler takes.
 */
function deliverResponse(handler: Dispatcher.DispatchHandler, response: SnapshotRecord['responses'][number]): boolean {
  const rawHeaders = Object.entries(response.headers).flatMap(([name, value]) =>
    [value].flat().flatMap((one) => [Buffer.from(name, 'latin1'), Buffer.from(one, 'latin1')])
  );
  const body = Buffer.from(response.body, 'base64');
  let aborted: Error | undefined;
  const abort = (reason?: Error): void => {
    aborted ??= reason ?? Object.assign(new Error('Request aborted'), { name: 'AbortError', code: 'UND_ERR_ABORTED' });
  };
  // Everything is delivered at once, so there is nothing to pause; the
  // caller can still abort from inside any of the calls
  let steps: Array<() => unknown>;
  if (takesController(handler)) {
    const controller: Dispatcher.DispatchController = {
      get aborted() {
        return aborted !== undefined;
      },
      get reason() {
        return aborted ?? null;
      },
      paused: false,
      rawHeaders,
      abort,
      pause() {},
      resume() {},
    };
    steps = [
      () => handler.onRequestStart?.(controller, {}),
      () => handler.onResponseStart?.(controller, response.statusCode, response.headers, ''),
      () => handler.onResponseData?.(controller, body),
      () => handler.onResponseEnd?.(controller, {}),
    ];
  } else {
    steps = [
      () => handler.onConnect?.(abort),
      () => handler.onHeaders?.(response.statusCode, rawHeaders, () => {}, ''),
      () => handler.onData?.(body),
      () => handler.onComplete?.([]),
    ];
  }
  for (const step of steps) {
    step();
    if (aborted && step !== steps[steps.length - 1]) return deliverError(handler, aborted);
  }
  return true;
}

/** Statuses a live run asks again for, after a wait */
const RATE_LIMITED = new Set([429, 503]);

/** What a stored response is like, to decide whether a new one replaces it */
interface Kept {
  /** False when the caller stopped reading before the end */
  complete: boolean;
  rateLimited: boolean;
  bytes: number;
}

function betterThan(candidate: Kept, kept: Kept | undefined): boolean {
  if (!kept) return true;
  if (candidate.rateLimited !== kept.rateLimited) return !candidate.rateLimited;
  if (candidate.complete !== kept.complete) return candidate.complete;
  return !candidate.complete && candidate.bytes > kept.bytes;
}

/** Store `captured` as the one response to the request in `options` */
function putSnapshot(snapshots: SnapshotAgent, options: Dispatcher.DispatchOptions, captured: Captured): void {
  const recorder = snapshots.getRecorder();
  // Synchronous up to the store; the promise only wraps that
  void recorder.record(options, { statusCode: captured.statusCode, headers: captured.headers, body: captured.body, trailers: {} });
  const stored = recorder.findSnapshot(options) as SnapshotRecord | undefined;
  if (!stored) return;
  const response = stored.responses[stored.responses.length - 1];
  // The recorder joins a repeated header into one value; keep every value
  response.headers = captured.headers;
  stored.responses.splice(0, stored.responses.length, response);
}

interface HarEntry {
  request: { method: string; url: string };
  response?: { status?: number };
}

/**
 * Drop the entries of a recorded HAR that never got a response.
 *
 * The browser writes a request that was still open when its context closed,
 * or that failed before any response (blocked, reset), with status -1 or 0.
 * Playwright's HAR playback answers such an entry by never answering, so a
 * page whose blocking script had one waited out its navigation time limit on
 * every playback. Without the entry, playback aborts the request as it does
 * any request the HAR lacks.
 *
 * @returns The requests dropped
 */
export function dropUnansweredHarEntries(file: string): Array<{ method: string; url: string }> {
  let har: { log?: { entries?: HarEntry[] } };
  try {
    har = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error(`replay: cannot read ${file}: ${(error as Error).message}`);
  }
  const entries = har.log?.entries ?? [];
  const unanswered = new Set(entries.filter((entry) => !((entry.response?.status ?? -1) >= 100)));
  if (unanswered.size === 0) return [];
  har.log!.entries = entries.filter((entry) => !unanswered.has(entry));
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(har));
  fs.renameSync(temp, file);
  return [...unanswered].map((entry) => ({ method: entry.request.method, url: entry.request.url }));
}

/** Sends fetch's requests to the session instead of the network */
class ReplayDispatcher extends Dispatcher {
  constructor(private readonly session: ReplaySession) {
    super();
  }

  dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean {
    return this.session.dispatch(options, handler);
  }
}

type SnapshotRecord = {
  request: { method: string; url: string; headers?: Record<string, string> };
  responses: Array<{ statusCode: number; headers: Headers; body: string; trailers: Record<string, string> }>;
  callCount: number;
};

/** One run's recordings, opened by the Auditor for the length of the run */
export class ReplaySession {
  private readonly dispatcher: ReplayDispatcher;
  private readonly misses = new Map<string, { method: string; url: string; purposes: Set<ReplayPurpose> }>();
  /** What each request's one stored response is like, from the file and this run */
  private readonly kept = new Map<string, Kept>();
  /** What this run recorded, the best response per request; written on save */
  private readonly captures = new Map<string, { options: Dispatcher.DispatchOptions; captured: Captured }>();
  private rendered = false;

  private constructor(
    readonly mode: ReplayMode,
    readonly dir: string,
    private readonly snapshots: SnapshotAgent,
    private readonly runRecord: RunRecord,
    private readonly failures: Record<string, RecordedFailure>,
    private readonly certificates: Record<string, TlsReading>,
    private readonly network: Dispatcher | undefined
  ) {
    this.dispatcher = new ReplayDispatcher(this);
    const partial = new Set(runRecord.partial);
    for (const snapshot of snapshots.getRecorder().getSnapshots() as SnapshotRecord[]) {
      const key = requestKey(snapshot.request.method, snapshot.request.url, snapshot.request.headers);
      const response = snapshot.responses[0];
      if (!response) continue;
      this.kept.set(key, {
        complete: !partial.has(key),
        rateLimited: RATE_LIMITED.has(response.statusCode),
        bytes: Buffer.byteLength(response.body, 'base64'),
      });
    }
  }

  /**
   * Open the recordings in `options.dir`. Playback needs them to exist;
   * record creates the folder. `policy` guards what record sends out.
   */
  static async open(options: ReplayOptions, policy: NetPolicy): Promise<ReplaySession> {
    const dir = path.resolve(options.dir);
    const httpFile = path.join(dir, HTTP_FILE);
    if (options.mode === 'playback' && !fs.existsSync(httpFile)) {
      throw new Error(`replay: no recordings in ${dir} (make them first with SEOMATOR_REPLAY=record)`);
    }
    if (options.mode === 'record') {
      fs.mkdirSync(dir, { recursive: true });
      // The agent loads the file as it is built; it must exist for that
      if (!fs.existsSync(httpFile)) fs.writeFileSync(httpFile, '[]\n');
    }
    // Playback mode either way: SnapshotAgent holds what is recorded, and
    // this session answers from it and decides about everything else
    const snapshots = new SnapshotAgent({ mode: 'playback', snapshotPath: httpFile, matchHeaders: ['range'] });
    await snapshots.loadSnapshots();
    const runRecord = readJson<RunRecord>(path.join(dir, RUN_FILE)) ?? {
      version: 1,
      runToken: randomBytes(5).toString('hex'),
      startedAt: Date.now(),
      responseTimes: {},
      partial: [],
    };
    runRecord.partial ??= [];
    runRecord.responseTimes ??= {};
    const failures = readJson<Record<string, RecordedFailure>>(path.join(dir, FAILURES_FILE)) ?? {};
    const certificates = readJson<Record<string, TlsReading>>(path.join(dir, TLS_FILE)) ?? {};
    return new ReplaySession(options.mode, dir, snapshots, runRecord, failures, certificates, options.mode === 'record' ? networkDispatcher(policy) : undefined);
  }

  /** The probe token the recorded run used */
  get runToken(): string {
    return this.runRecord.runToken;
  }

  /** The recorded run's clock */
  get startedAt(): number {
    return this.runRecord.startedAt;
  }

  /**
   * A page fetch's response time: the recorded one when there is one. A new
   * recording keeps the time it measured; playback of a page that was only
   * ever fetched by a check (no time recorded) reads 0.
   */
  responseTime(url: string, measured: number): number {
    const recorded = this.runRecord.responseTimes[url];
    if (recorded !== undefined) return recorded;
    if (this.mode === 'playback') return 0;
    this.runRecord.responseTimes[url] = measured;
    return measured;
  }

  /**
   * A host's certificate from the recordings; recording reads what is not
   * there, and tries again what could not be read. Recordings made before
   * certificates were read have none: a miss, like any request without one.
   */
  async certificate(host: string, read: () => Promise<TlsReading>): Promise<TlsReading> {
    const recorded = this.certificates[host];
    if (recorded && (this.mode === 'playback' || !isTlsUnreadable(recorded))) return recorded;
    if (this.mode === 'record') return (this.certificates[host] = await read());
    this.addMiss('TLS', `https://${host}`, 'rule');
    return { host, checkedAt: this.startedAt, failure: 'replay-miss', message: `no recording of the certificate of ${host} in ${this.dir}` };
  }

  /** `fetch` through the recordings */
  async fetch(input: string | URL, init?: RequestInit): Promise<Response> {
    try {
      return await globalThis.fetch(input, { ...init, dispatcher: this.dispatcher } as RequestInit);
    } catch (error) {
      const miss = findReplayMiss(error);
      if (!miss) throw error;
      const scope = scopes.getStore();
      this.addMiss(miss.method, miss.url, scope?.label() ?? 'run');
      scope?.markMissed(miss.url);
      throw miss;
    }
  }

  /** @internal Called by the session's dispatcher for every request and redirect hop */
  dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean {
    const method = String(options.method ?? 'GET').toUpperCase();
    const url = new URL(String(options.path), String(options.origin)).href;
    const key = requestKey(method, url, options.headers);
    const recorded = this.snapshots.getRecorder().findSnapshot(options) as (SnapshotRecord & { response: SnapshotRecord['responses'][number] }) | undefined;
    // Recording asks again for a response cut short (this caller may read
    // further) or rate limited (a retry may get through), as a live run
    // would; playback has nothing better to give
    const kept = this.kept.get(key);
    const weak = kept !== undefined && (!kept.complete || kept.rateLimited);
    if (recorded && (this.mode === 'playback' || !weak)) return deliverResponse(handler, recorded.response);
    if (this.mode === 'playback' || !this.network) {
      const failure = this.failures[key];
      return deliverError(handler, failure ? rebuildFailure(failure) : new ReplayMissError(method, url, this.dir));
    }

    // Recording: a request that failed last time is tried again
    const scope = scopes.getStore();
    return this.network.dispatch(
      options,
      recordingHandler(
        handler,
        new ResponseCopy((captured, error) => {
          if (captured) {
            delete this.failures[key];
            this.store(options, key, captured);
          } else if (error && !isAbort(error)) {
            this.failures[key] = describeFailure(error);
          } else {
            this.addMiss(method, url, scope?.label() ?? 'run');
          }
        })
      )
    );
  }

  /**
   * Keep one response per request, so a replay never depends on which of
   * two askers came first: one that is not rate limited over one that is,
   * then a whole one over a cut one, then the longer of two cut ones, else
   * the one already kept.
   */
  private store(options: Dispatcher.DispatchOptions, key: string, captured: Captured): void {
    const candidate: Kept = {
      complete: captured.complete,
      rateLimited: RATE_LIMITED.has(captured.statusCode),
      bytes: captured.body.length,
    };
    if (!betterThan(candidate, this.kept.get(key))) return;
    this.kept.set(key, candidate);
    this.captures.set(key, { options, captured });
    putSnapshot(this.snapshots, options, captured);
  }

  private addMiss(method: string, url: string, purpose: ReplayPurpose): void {
    const key = `${method} ${url}`;
    const entry = this.misses.get(key) ?? { method, url, purposes: new Set<ReplayPurpose>() };
    entry.purposes.add(purpose);
    this.misses.set(key, entry);
  }

  /**
   * Where one render's HAR lives. Recording writes it when the browser
   * context closes; playback serves the page and its subresources from it.
   */
  harFor(url: string, mobile: boolean): { mode: ReplayMode; path: string } {
    this.rendered = true;
    const name = createHash('sha256').update(`${mobile ? 'mobile ' : ''}${url}`).digest('hex').slice(0, 32);
    const file = path.join(this.dir, 'render', `${name}.har`);
    if (this.mode === 'record') fs.mkdirSync(path.dirname(file), { recursive: true });
    return { mode: this.mode, path: file };
  }

  /** A render's request the HAR had no answer for */
  noteRenderMiss(method: string, url: string): void {
    this.addMiss(method.toUpperCase(), url, 'render');
  }

  /**
   * A recorded render's HAR, once the browser has written it: the requests
   * that got no response are dropped from it and listed as misses.
   */
  settleRecordedHar(file: string): void {
    for (const request of dropUnansweredHarEntries(file)) this.noteRenderMiss(request.method, request.url);
  }

  /** Save what was recorded and return the run's manifest */
  async finish(): Promise<ReplayManifest> {
    if (this.mode === 'record') await this.save();
    return {
      version: 1,
      mode: this.mode,
      recordings: this.dir,
      render: this.rendered,
      misses: [...this.misses.values()]
        .map((miss) => ({ method: miss.method, url: miss.url, purposes: [...miss.purposes].sort() }))
        .sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : a.method < b.method ? -1 : a.method > b.method ? 1 : 0)),
    };
  }

  private async save(): Promise<void> {
    // Start again from the file and add this run's captures to it, so a load
    // that finished late (the agent also loads as it is built) loses nothing
    await this.snapshots.loadSnapshots();
    for (const { options, captured } of this.captures.values()) putSnapshot(this.snapshots, options, captured);
    for (const snapshot of this.snapshots.getRecorder().getSnapshots() as SnapshotRecord[]) snapshot.callCount = 0;
    await this.snapshots.saveSnapshots();
    this.runRecord.partial = [...this.kept].filter(([, kept]) => !kept.complete).map(([key]) => key).sort();
    writeJson(path.join(this.dir, RUN_FILE), this.runRecord);
    writeJson(path.join(this.dir, FAILURES_FILE), this.failures);
    writeJson(path.join(this.dir, TLS_FILE), this.certificates);
  }
}
