/**
 * What a render observed while the page loaded: script errors, failed
 * requests, and a row per subresource.
 *
 * The CLI's render hears of these through Playwright's events and the desktop
 * app's through its window's DevTools protocol. What is kept, how one broken
 * file seen twice is counted, and how a redirect chain is read are decided
 * here, so one page gets the same record, and so the same verdicts, in both.
 */
import type { AssetInfo, FailedRequestInfo, RenderDiagnostics } from '../types.js';
import type { GuardRefusal } from '../net/render-guard.js';

/**
 * Caps on collected diagnostics.
 *
 * A page stuck in an error loop can emit thousands of identical console
 * messages; the rules only need enough to characterise the problem, and the
 * arrays travel into stored audits and reports.
 */
const MAX_PAGE_ERRORS = 25;
const MAX_CONSOLE_MESSAGES = 50;
const MAX_FAILED_REQUESTS = 50;
const MAX_BLOCKED_REQUESTS = 50;
/**
 * Cap on recorded subresources, on the same reasoning as the diagnostic caps:
 * asset-heavy pages can fire thousands of responses and the array travels into
 * stored audits and reports.
 */
export const MAX_ASSETS = 500;

/**
 * Response headers worth keeping per asset. Bounded to the cache, encoding,
 * length and content-type facts rules actually score on, so an asset-heavy
 * page does not drag its full header set into stored audits.
 */
const KEPT_ASSET_HEADERS = new Set([
  'cache-control',
  'content-encoding',
  'content-length',
  'content-type',
  'expires',
  // Expires is a date: its lifetime is Expires minus the response's Date
  'date',
  'age',
  'etag',
]);

/** One request, as a failure names it */
type RequestFacts = Pick<FailedRequestInfo, 'url' | 'resourceType' | 'method'>;

/**
 * What a browser says of a request whose connection the render's guard
 * (`net/render-guard.ts`) did not open: a tunnel that failed, or no answer.
 */
const NOT_CONNECTED = /net::ERR_(TUNNEL_CONNECTION_FAILED|EMPTY_RESPONSE|PROXY_CONNECTION_FAILED)/;

/** The browser's own console line for a request that failed; its URL is the message's location */
const FAILED_TO_LOAD = /^Failed to load resource: net::ERR_/;

/**
 * Its lines for a WebSocket and a WebTransport session that did not open,
 * which are no request to Playwright: the URL is in the text.
 */
const SOCKET_FAILED = /^WebSocket connection to '([^']+)' failed: /;
const TRANSPORT_FAILED = /^Failed to establish a connection to (\S+): net::ERR_/;

/** Why the render's guard opened no connection for a URL; see `RenderGuard.refusalOf` */
export type RefusalOf = (url: string) => GuardRefusal | undefined;

/** Why a WebTransport session was not opened under the guard */
const NO_WEBTRANSPORT = "Not requested: WebTransport runs over HTTP/3, which the render's network guard does not carry";

/** A request the network policy refused, in words */
export function refusedRequestMessage(refusal: Extract<GuardRefusal, { kind: 'private-address' }>): string {
  return `Not requested: ${refusal.host} is at a private, loopback or link-local address (${refusal.address})`;
}

/**
 * Collects script errors, console messages and failed requests, within the caps.
 *
 * Under the render's guard, a request the network policy refused is kept apart
 * (`blockedRequests`): it says nothing of the page's own files. One whose host
 * could not be reached is named as a browser connecting by itself names it,
 * so a render says the same of a broken file with the guard as without.
 */
export class DiagnosticsLog {
  readonly diagnostics: RenderDiagnostics = { pageErrors: [], consoleMessages: [], failedRequests: [] };

  private readonly guarded: boolean;
  private readonly refusalOf: RefusalOf;

  /** @param refusalOf - Given when the render's browser connects through the guard */
  constructor(refusalOf?: RefusalOf) {
    this.guarded = refusalOf !== undefined;
    this.refusalOf = refusalOf ?? (() => undefined);
  }

  /**
   * One broken resource surfaces twice: a 404 script arrives as a response
   * with status 404 and then as a failed request with `net::ERR_ABORTED`.
   * Keyed by URL so it is reported once, and the HTTP status wins because it
   * says what actually happened.
   */
  private readonly failuresByUrl = new Map<string, FailedRequestInfo>();

  /** An uncaught exception's message */
  pageError(message: string): void {
    if (this.diagnostics.pageErrors.length < MAX_PAGE_ERRORS) this.diagnostics.pageErrors.push(message);
  }

  /** A console message; only errors and warnings are kept */
  consoleMessage(type: string, text: string, location: { url?: string; lineNumber?: number }): void {
    if (type !== 'error' && type !== 'warning') return;
    const said = this.underGuard(text, location.url);
    if (said === null) return;
    if (this.diagnostics.consoleMessages.length >= MAX_CONSOLE_MESSAGES) return;
    this.diagnostics.consoleMessages.push({
      level: type,
      text: said.slice(0, 500),
      ...(location.url && { sourceUrl: location.url }),
      ...(location.lineNumber !== undefined && { line: location.lineNumber }),
    });
  }

  /**
   * A console line about a connection the render's guard did not open: null
   * when the policy refused it or the guard cannot carry it, which is
   * reported as a blocked request and not as the page's error; otherwise the
   * line as a browser connecting by itself words it.
   */
  private underGuard(text: string, sourceUrl: string | undefined): string | null {
    const socket = SOCKET_FAILED.exec(text);
    const transport = socket ? null : TRANSPORT_FAILED.exec(text);
    const url = socket?.[1] ?? transport?.[1] ?? (sourceUrl && FAILED_TO_LOAD.test(text) ? sourceUrl : undefined);
    if (!url) return text;
    const refusal = this.refusalOf(url);
    if (transport && this.guarded && NOT_CONNECTED.test(text)) {
      // HTTP/3 passes no proxy: the browser gave up before asking the guard
      this.blocked({ url, resourceType: 'webtransport', method: 'CONNECT' }, refusal?.kind === 'private-address' ? refusedRequestMessage(refusal) : NO_WEBTRANSPORT);
      return null;
    }
    if (!refusal) return text;
    if (refusal.kind === 'private-address') {
      // Playwright reports no failed request for a WebSocket
      if (socket) this.blocked({ url, resourceType: 'websocket', method: 'GET' }, refusedRequestMessage(refusal));
      return null;
    }
    return socket ? `${socket[0]}Error in connection establishment: ${refusal.error}` : text.replace(NOT_CONNECTED, refusal.error);
  }

  private blocked({ url, resourceType, method }: RequestFacts, failure: string): void {
    const blocked = (this.diagnostics.blockedRequests ??= []);
    if (blocked.length >= MAX_BLOCKED_REQUESTS || blocked.some((one) => one.url === url)) return;
    blocked.push({ url, resourceType, method, failure });
  }

  /** A network-level failure: DNS, connection refused, blocked by the client */
  requestFailed({ url, resourceType, method }: RequestFacts, failure: string | undefined): void {
    const refusal = this.refusalOf(url);
    if (refusal?.kind === 'private-address') return this.blocked({ url, resourceType, method }, refusedRequestMessage(refusal));
    const reason = refusal && failure && NOT_CONNECTED.test(failure) ? refusal.error : failure;
    this.record({ url, resourceType, method, failure: reason ?? 'Request failed' }, false);
  }

  /**
   * A response. One with an error status is a failure: a 404 script is not a
   * failed request as far as the browser is concerned, but it is just as
   * broken for the page. The main document's own status is reported
   * separately as statusCode.
   */
  response({ url, resourceType, method }: RequestFacts, statusCode: number): void {
    if (statusCode < 400 || resourceType === 'document') return;
    this.record({ url, resourceType, method, failure: `HTTP ${statusCode}`, statusCode }, true);
  }

  private record(info: FailedRequestInfo, authoritative: boolean): void {
    const existing = this.failuresByUrl.get(info.url);
    if (existing && !authoritative) return;
    if (!existing && this.failuresByUrl.size >= MAX_FAILED_REQUESTS) return;
    this.failuresByUrl.set(info.url, existing ? { ...existing, ...info } : info);
    this.diagnostics.failedRequests = Array.from(this.failuresByUrl.values());
  }
}

/**
 * The row for one completed response.
 *
 * @param hops - The requests redirected on the way, newest first. Read until
 *   one repeats a URL already seen, which makes the chain a loop.
 */
export function assetRow(
  response: { url: string; resourceType: string; statusCode: number; headers: Record<string, string> },
  requestUrl: string,
  hops: Iterable<{ url: string; statusCode: number }>
): AssetInfo {
  const redirectChain: AssetInfo['redirectChain'] = [];
  const seenUrls = new Set([requestUrl]);
  let redirectLoop = false;
  for (const { url, statusCode } of hops) {
    if (seenUrls.has(url)) {
      redirectLoop = true;
      break;
    }
    seenUrls.add(url);
    redirectChain.unshift({ url, statusCode });
  }

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.headers)) {
    if (KEPT_ASSET_HEADERS.has(name.toLowerCase())) headers[name.toLowerCase()] = value;
  }

  const { url, resourceType, statusCode } = response;
  return { url, resourceType, statusCode, headers, redirectChain, redirectLoop };
}
