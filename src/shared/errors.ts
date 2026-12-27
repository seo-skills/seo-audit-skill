/**
 * Typed failures for an audit run.
 *
 * Every surface that runs an audit (CLI, desktop app, dashboard) needs to
 * tell the user what went wrong in a way they can act on: "the browser is not
 * installed" calls for a different next step than "the site did not answer".
 * The code carries that distinction across process and transport boundaries;
 * the hint says what to do about it.
 */

import { isBrowserLaunchError } from '../render/time-limit.js';
import { findPrivateAddressError } from '../net/fetch.js';
import { proxyFailure } from '../net/proxy.js';
import { findBodyReadError, requestFailureWords, type BodyProblem } from '../net/failure-words.js';
import { hasUserinfo, redactUserinfo } from '../crawler/url-filter.js';

export type AuditErrorCode =
  | 'dns'
  | 'unreachable'
  | 'tls'
  | 'timeout'
  | 'non-html'
  | 'http-error'
  | 'playwright-missing'
  | 'no-pages'
  | 'config'
  | 'config-syntax'
  | 'write-failed'
  | 'storage'
  | 'private-address'
  | 'rate-limited'
  | 'redirect-loop'
  | 'too-many-redirects'
  | 'crawl-too-slow'
  | 'credentials-in-url'
  | 'busy'
  | 'run-not-found'
  | 'aborted'
  | 'unknown';

/** A start URL whose redirects never reach a page: the fix is on the server */
const REDIRECT_HINT = 'Fix the redirect on the server, then rerun, or audit the URL the page should land on.';

const HINTS: Partial<Record<AuditErrorCode, string>> = {
  dns: 'Check the hostname for typos and that you are online.',
  unreachable: 'Nothing answered at that address. Check the URL and port, that the site is running, and any firewall or proxy in between.',
  tls: 'The HTTPS certificate was rejected. Check it is valid for this hostname and not expired, or audit the http:// URL if the site has no certificate.',
  timeout: 'Try again, raise --timeout, or audit without --crawl.',
  'non-html': 'Point the audit at an HTML page rather than a file, API or feed.',
  'http-error': 'Make sure the URL is publicly reachable and returns 200.',
  'config-syntax': 'Fix that line, then run `seomator config validate`.',
  config: 'Check the --config path, or drop the flag to search for seomator.toml.',
  'rate-limited':
    'Try again later, lower --concurrency to 1, or set crawler.per_host_delay_ms (for example 2000) to space requests out.',
  'redirect-loop': REDIRECT_HINT,
  'too-many-redirects': REDIRECT_HINT,
  'crawl-too-slow':
    "The site's Crawl-delay makes this crawl longer than allowed. Crawl fewer pages, raise the duration limit, or skip the Crawl-delay.",
  'credentials-in-url': 'Remove `user:password@` from the URL and run again.',
  'private-address':
    'The address is loopback, private or link-local. From the CLI, dashboard or desktop app, a local or intranet site and the private hosts its start page redirects to are audited; other private hosts its pages point to are refused. Over MCP, every private host the run needs must be allowed: `seomator mcp --allow-private`, or one `--allow-host <host:port>` per host.',
  'playwright-missing': 'Run `npx playwright install chromium`, or audit without --cwv to skip the browser render.',
  'no-pages': 'The crawl found nothing to audit. Check robots.txt, the include/exclude patterns and that the start URL links to other pages.',
};

/** What to do about an answer that broke off: the site did answer, so "nothing answered" would send the reader the wrong way */
const BODY_HINTS: Record<BodyProblem, string> = {
  'cut-short': "The server, or a proxy in front of it, ended the answer early. Try again; if it stays, look at the server's log for this URL.",
  stalled: "The server, or a proxy in front of it, ended the answer early. Try again; if it stays, look at the server's log for this URL.",
  'not-unpacked': 'Check that the server compresses the page as its Content-Encoding header says, and does not send the header for a page it left uncompressed.',
  malformed: 'Check the server, or the proxy in front of it: browsers may refuse this answer too.',
};

export class AuditError extends Error {
  readonly code: AuditErrorCode;
  /** What the user can do about it, when there is something */
  readonly hint: string | undefined;
  /** What a program can read instead of the message, such as a bad certificate's dates */
  readonly details: Record<string, unknown> | undefined;

  constructor(code: AuditErrorCode, message: string, options: { cause?: unknown; hint?: string; details?: Record<string, unknown> } = {}) {
    // Every surface prints this message (stderr, JSON, MCP, the dashboard),
    // and the URL it names may carry `user:password@`: never echo it
    super(redactUserinfo(message), options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AuditError';
    this.code = code;
    const hint = options.hint ?? HINTS[code];
    this.hint = hint === undefined ? undefined : redactUserinfo(hint);
    this.details = options.details;
  }
}

/**
 * Refuse a start URL that carries `user:password@`, before anything is
 * requested. The message is fixed: a password can hold characters (a space,
 * `"`, `<`) that end a URL in prose, so redacting a message that quotes the
 * URL could leave part of it behind.
 */
export function refuseCredentialedUrl(url: string): void {
  if (hasUserinfo(url)) {
    throw new AuditError('credentials-in-url', 'The URL has a user name or password in it. SEOmator does not send credentials from a URL, so nothing was requested.');
  }
}

/** A file the user named that could not be written, naming it */
export function writeFailure(path: string, error: unknown): AuditError {
  return new AuditError('write-failed', `Could not write ${path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
}

/** The run was cancelled on purpose; nothing is wrong. */
export class AuditAbortedError extends AuditError {
  constructor(message = 'Audit cancelled') {
    super('aborted', message);
    this.name = 'AuditAbortedError';
  }
}

/**
 * Whether an error came from an AbortSignal, ours or the platform's.
 *
 * `fetch` rejects with a DOMException named AbortError; `AbortSignal.timeout`
 * with one named TimeoutError, which is not a cancellation. Node's own APIs
 * use the ABORT_ERR code.
 */
export function isAbortError(error: unknown): boolean {
  if (error instanceof AuditAbortedError) return true;
  if (typeof error !== 'object' || error === null) return false;
  const { name, code } = error as { name?: unknown; code?: unknown };
  return name === 'AbortError' || code === 'ABORT_ERR';
}

/**
 * Throw the cancellation error when the signal has fired.
 *
 * Used at the top of every step that would otherwise start new work, so a
 * cancelled run stops at the next boundary instead of the next network error.
 */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AuditAbortedError();
}

/**
 * Wait `ms`, or until any of `signals` fires, whichever comes first.
 *
 * Resolves either way; the caller checks its signals after. A plain timer
 * cannot be cancelled, and a Retry-After wait can last minutes, so a run
 * cancelled during one would otherwise hold its slot until the wait ended.
 */
export function waitUnlessAborted(ms: number, ...signals: Array<AbortSignal | undefined>): Promise<void> {
  const live = signals.filter((signal): signal is AbortSignal => signal !== undefined);
  if (ms <= 0 || live.some((signal) => signal.aborted)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      for (const signal of live) signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    for (const signal of live) signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Re-raise a caught error as a cancellation when the run was cancelled.
 *
 * Catch blocks that turn network failures into "unmeasured" results call this
 * first: a cancelled fetch looks like a network failure, and swallowing it
 * would let the run carry on to the next page as if nothing had happened.
 *
 * Only the caller's own signal counts. A bare `AbortError` also comes from
 * every per-request timeout, and treating those as cancellations would turn a
 * slow link check into an aborted audit.
 */
export function rethrowIfAborted(error: unknown, signal?: AbortSignal): void {
  if (error instanceof AuditAbortedError) throw error;
  if (signal?.aborted) throw new AuditAbortedError();
}

/**
 * Classify any thrown value as an `AuditError` for display.
 *
 * Already-typed errors pass through. Everything else is matched on the shapes
 * Node, undici and Playwright actually produce.
 */
export function classifyError(error: unknown): AuditError {
  if (error instanceof AuditError) return error;

  const message = error instanceof Error ? error.message : String(error);
  const cause = error instanceof Error ? (error.cause as { code?: string; message?: string } | undefined) : undefined;
  const causeCode = cause?.code ?? '';
  const text = `${message} ${causeCode}`;
  const words = requestFailureWords(error);
  /** Said before a message that is somebody else's; a sentence of our own needs no introduction */
  const introduced = (by: string) => (words === message ? `${by}: ${message}` : words);

  if (isAbortError(error)) return new AuditAbortedError();

  // A refusal by the network policy rides inside fetch's "fetch failed" as a
  // cause; name it, or it reads as an unreachable site.
  const refused = findPrivateAddressError(error);
  if (refused) {
    return new AuditError('private-address', refused.message, { cause: error });
  }

  const proxy = proxyFailure(error instanceof Error ? error.cause : undefined);
  if (proxy) {
    return new AuditError('unreachable', proxy, {
      cause: error,
      hint: 'HTTPS_PROXY or HTTP_PROXY sends requests through that proxy. Check its address and that it allows this site, or name the host in NO_PROXY to ask it directly.',
    });
  }

  // The answer started and broke off: the codes are those such errors always had
  const body = findBodyReadError(error);
  if (body) {
    const code = body.problem === 'cut-short' ? 'unreachable' : body.problem === 'stalled' ? 'timeout' : 'unknown';
    return new AuditError(code, words, { cause: error, hint: BODY_HINTS[body.problem] });
  }

  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(text)) {
    return new AuditError('dns', introduced('Could not resolve the hostname'), { cause: error });
  }
  if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_SOCKET/.test(causeCode)) {
    return new AuditError('unreachable', words, { cause: error });
  }
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|ERR_SSL/.test(causeCode)) {
    return new AuditError('tls', words, { cause: error });
  }
  if (/TimeoutError|timed out|timeout|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT/i.test(text)) {
    return new AuditError('timeout', introduced('The site did not respond in time'), { cause: error });
  }
  if (isBrowserLaunchError(text)) {
    return new AuditError('playwright-missing', `The browser could not be started: ${message}`, { cause: error });
  }
  return new AuditError('unknown', words, { cause: error });
}
