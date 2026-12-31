/**
 * What a run asks about URLs other than its pages (links, images, probes, a
 * host's certificate), and what it is told.
 */

/**
 * What a status means for a link to another site.
 *
 * Only `broken` is reported as broken. `blocked` (the server refused this
 * client) and `unknown` (no answer in time) are "could not verify": a bot
 * wall or a slow host says nothing about whether visitors can reach the page.
 * A lasting 5xx is `broken`, but `checkExternalLinks` makes another owner's
 * `blocked`: walls answer that too.
 */
export type UrlVerdict = 'ok' | 'broken' | 'blocked' | 'unknown';

/**
 * Why a request got no HTTP status. `replay-miss`: a run replaying
 * recordings had none for this request (developer tooling; `replay.ts`).
 * `host-refused` and `host-silent`: not asked, because the host had kept
 * refusing or not answering (`net/host-patience.ts`).
 */
export type UrlFailure = 'timeout' | 'dns' | 'refused' | 'network' | 'redirect-loop' | 'private-address' | 'too-large' | 'replay-miss' | 'time-limit' | 'host-refused' | 'host-silent';

export interface UrlRequest {
  /** Omit for a status check: HEAD, confirmed with GET when HEAD fails */
  method?: 'HEAD' | 'GET';
  /** `false` returns the first response, with its `location` (default: follow) */
  followRedirects?: boolean;
  /** Extra request headers; part of the memo key */
  headers?: Record<string, string>;
  /** Read the first n bytes of the body (a ranged GET), or `'all'` of it */
  needBytes?: number | 'all';
  /** With `needBytes: 'all'`, the most to read (default: the page cap); part of the memo key */
  maxBytes?: number;
  /** Read the body only to count it (`bodyBytes`), up to this many bytes; none of it is kept. Part of the memo key */
  countBody?: number;
  /** Told 0 when a request goes out and the status when its answer comes, so a caller that gives up knows how far it got; not part of the memo key */
  heard?: (status: number) => void;
  /** Return a 429 or 503 at once, unretried, forgotten, and without a pause for the host's other requests: the caller waits itself. Not part of the memo key */
  refusedAtOnce?: boolean;
  /** This request's timeout in ms, instead of the service's; not part of the memo key */
  timeoutMs?: number;
  /** Say how long the answer took (`responseMs`), on a request of its own: 2 asks a second time. Part of the memo key */
  timed?: boolean | number;
  /**
   * Awaited before a status check's GET after its HEAD failed, so a caller
   * that spaces its requests spaces that second one too; not part of the
   * memo key
   */
  beforeFallback?: () => Promise<void>;
  /** The caller already waited for the crawl's turn, and `beforeFallback` waits for the next; not part of the memo key */
  hasTurn?: boolean;
}

export interface UrlInfo {
  url: string;
  /** HTTP status, or 0 when there was no response (see `failure`) */
  status: number;
  /** The response headers rules read: x-robots-tag, link, content-*, location */
  headers: Record<string, string>;
  contentType: string | null;
  /** Full size: Content-Length, or the total of a Content-Range */
  contentLength: number | null;
  finalUrl: string;
  /** What the URL itself answered, when a followed status check was redirected from it (301, 303) */
  redirectStatus?: number;
  /** Redirects a followed request passed through; absent for none, and for an answer from the link cache */
  redirects?: number;
  /** With `timed`: from sending the request until the response headers, redirects included, in ms; the wait for a turn is not counted */
  responseMs?: number;
  location?: string;
  bytes?: Uint8Array;
  /** With `countBody`: the body's size after decompression; absent when it broke off */
  bodyBytes?: number;
  /** With `countBody`: the body is longer than that, and `bodyBytes` is where counting stopped */
  bodyCapped?: true;
  /** With `countBody`: the body broke off, or did not end in time */
  bodyCut?: true;
  verdict: UrlVerdict;
  /** Still 429 or 503 after the retries: could not verify, never broken */
  rateLimited?: boolean;
  /** Not asked again after the refusal, because the run's time limit comes first */
  retryCut?: true;
  failure?: UrlFailure;
  /** With `failure: 'dns'`, the name without an address, when a redirect led to it: the URL's own host was found */
  missingHost?: string;
  /** Answered from the persisted link cache, not the network: a status and a final URL, no headers and no size */
  cached?: boolean;
}

/** What requests to one host are waiting for */
export interface HostWait {
  host: string;
  /** It asked to slow down; it gives no answer; or it is asked one request at a time with a gap between */
  reason: 'rate-limited' | 'no-answer' | 'pace';
  /** What it refused with */
  status?: number;
  /** When it is asked again (epoch ms), after a refusal */
  until?: number;
  /** URLs in a row it did not answer */
  unanswered?: number;
  /** The gap between two requests, in ms */
  gapMs?: number;
}

/** How long the requests still to make take at the gap their host asks for now */
export interface PacedTime {
  ms: number;
  /** The run's time limit comes first, and `ms` ends there */
  limited: boolean;
}

/**
 * When the hosts of a crawl may be asked again: the crawl's own turns, which
 * its pages wait for too, so pages, link checks and rule requests to one
 * host are one queue.
 */
export interface RequestPace {
  /** The gap a host asks for between two requests, in ms; 0 for a host that asks for none */
  gapMs(url: string): number;
  /** When a host that asks for a gap is asked no more (epoch ms); undefined without a time limit */
  endsAt?(): number | undefined;
  /** Wait, holding nothing, while the pages have the host to themselves (a crawl with a time limit) */
  ready(url: string, stop?: AbortSignal): Promise<void>;
  /** Wait for a turn; false when the run's time limit comes first */
  turn(url: string, stop?: AbortSignal): Promise<boolean>;
  /**
   * The host said to stay away until then (epoch ms). After a 429, `status`,
   * a crawled host's requests also keep a gap once the pause is over.
   */
  pause(url: string, until: number, status?: number): void;
  /** The host answered; enough answers in a row take that gap off again */
  answered(url: string): void;
}

/** What one handshake showed */
export interface TlsCertificate {
  /** The host it was read from, with the port when it is not 443 */
  host: string;
  /** When it was read, in ms since the epoch: days left are counted from here */
  checkedAt: number;
  /** Validity, in ms since the epoch */
  validFrom: number;
  validTo: number;
  /** Organization and name of the authority that signed it, as far as it gives them */
  issuer: { organization?: string; name?: string };
  /** The subject's common name; many certificates name their hosts in `altNames` only */
  subject: string | null;
  /** Subject alternative names: hosts as written, IP addresses bare */
  altNames: string[];
  /** Negotiated version as Node names it: `TLSv1.3`, `TLSv1.2`, `TLSv1.1`, `TLSv1` */
  protocol: string | null;
  /**
   * Why this machine does not trust the certificate for this host (an OpenSSL
   * or Node code), or null when it does. A page is fetched only over a trusted
   * connection, unless Node was told not to verify
   * (`NODE_TLS_REJECT_UNAUTHORIZED=0`) or the page came from a stored crawl.
   */
  untrusted: string | null;
}

/** Why a host's certificate could not be read */
export interface TlsUnreadable {
  host: string;
  checkedAt: number;
  failure: 'timeout' | 'dns' | 'refused' | 'network' | 'private-address' | 'replay-miss';
  message: string;
}

export type TlsReading = TlsCertificate | TlsUnreadable;

/**
 * The run's one place to ask about URLs other than its pages, as rules and
 * checks see it. `UrlService` (`src/net/url-service.ts`) is the one there is,
 * and says how each of these behaves.
 */
export interface UrlRequester {
  /** Hosts a crawl covers besides the audited one: never called external */
  internalHost: ((host: string) => boolean) | undefined;
  /** The crawl's turns, once there is a crawl */
  pace: RequestPace | undefined;
  /** Network requests sent, HEAD and GET counted separately */
  requestCount: number;
  /** Random per run, for a probe of a page that cannot exist; a replayed run has the recorded one */
  readonly runToken: string;
  /** The run is over: stop using the link cache, and answer from memory */
  close(): void;
  /** Whether a URL is on a different host (or port) from the audited site, and on none the crawl covers */
  isExternal(url: string): boolean;
  /** Whether a URL is the site's: {@link isOwn}, or on another host the crawl covers */
  isSite(url: string): boolean;
  /** Whether a URL is on the audited site's host, or its `www.` form or bare name */
  isOwn(url: string): boolean;
  /** Most requests in flight at once to a URL's host */
  requestsAtOnce(url: string): number;
  /** A status check: HEAD, confirmed with GET when HEAD fails */
  status(url: string, signal?: AbortSignal): Promise<UrlInfo>;
  /** A status check whose first one got no answer, or a 500, 502 or 504, made once more */
  statusAgain(url: string, signal?: AbortSignal): Promise<UrlInfo>;
  /** What one exact URL answers first, without following a redirect */
  firstHop(url: string, signal?: AbortSignal, beforeFallback?: () => Promise<void>): Promise<UrlInfo>;
  /** What this run already learned about a URL, asking nothing */
  known(url: string): Promise<{ end?: UrlInfo; first?: UrlInfo }>;
  /** Remember what a URL answered first when a request made elsewhere saw it */
  recordFirstHop(
    url: string,
    seen: { status: number; location?: string; failure?: UrlFailure; rateLimited?: boolean; headers?: Record<string, string> }
  ): void;
  /** Forget what a URL answered first, when it was asked again */
  forgetFirstHop(url: string): void;
  /** The URL to ask when a question is about the origin and not about one page */
  originUrl(url: string): string;
  /** Request a URL once per run, whoever asks; `signal` stops one caller's wait */
  get(url: string, request?: UrlRequest, signal?: AbortSignal): Promise<UrlInfo>;
  /** The certificate and TLS version of an `https:` URL's host, read once per run */
  certificate(url: string): Promise<TlsReading>;
}
