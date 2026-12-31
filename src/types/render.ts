/**
 * What a browser render of a page measures: Core Web Vitals, requests, cookies,
 * console messages.
 */

/**
 * Core Web Vitals metrics
 */
export interface CoreWebVitals {
  /** Largest Contentful Paint in milliseconds */
  lcp?: number;
  /** First Input Delay in milliseconds */
  fid?: number;
  /** Cumulative Layout Shift score */
  cls?: number;
  /** Time to First Byte in milliseconds */
  ttfb?: number;
  /** First Contentful Paint in milliseconds */
  fcp?: number;
  /** Interaction to Next Paint in milliseconds */
  inp?: number;
  /**
   * True when `inp` came from a synthetic interaction the crawler performed
   * rather than a real user. A synthetic INP reflects whichever element the
   * crawler happened to click, so it is indicative only — never field data.
   */
  inpSynthetic?: boolean;
  /** Set when the crawler clicked and typed for an INP and the browser reported none */
  inpNotReported?: true;
  /** Total Blocking Time in milliseconds (long-task time beyond 50ms, after FCP) */
  tbt?: number;
  /** CSS selector of the element that produced the Largest Contentful Paint */
  lcpElement?: string;
  /** CSS selector of the element behind the single largest layout shift */
  clsLargestShiftTarget?: string;
  /**
   * LCP split into its four sub-parts, in milliseconds, as web.dev's
   * "Optimize LCP" names them. Present when the render reported them; absent
   * when the browser gave no timing for the LCP image.
   */
  lcpParts?: LcpParts;
  /**
   * URL of the LCP image or video poster; absent when the LCP element is
   * text. A URL over 2,048 characters, or a data: URI over 64, is cut and
   * ends in "…".
   */
  lcpResourceUrl?: string;
  /**
   * The LCP element as it was in the page when LCP was reported. Read inside
   * the page, so an element a script inserted is described as rendered.
   */
  lcpNode?: LcpNode;
  /** The single largest layout shift, what moved, and the images loaded before it */
  clsShift?: LayoutShiftInfo;
}

/**
 * The four sub-parts of LCP, in milliseconds: time to first byte, the delay
 * before the LCP resource starts loading, its load time, and the delay from
 * then until the element renders. Load delay and load time are 0 when the
 * LCP element is text.
 */
export interface LcpParts {
  ttfb: number;
  loadDelay: number;
  loadTime: number;
  renderDelay: number;
}

/** The LCP element's tag and loading attributes, read in the page */
export interface LcpNode {
  /** Lower-case tag name, such as `img` or `h1` */
  tag: string;
  /** The `loading` attribute, when set */
  loading?: string;
  /** The `fetchpriority` attribute, when set */
  fetchPriority?: string;
  /** The resource the browser chose for an image or video, srcset included; cut as `lcpResourceUrl` is */
  currentSrc?: string;
}

/** The largest layout shift of a render */
export interface LayoutShiftInfo {
  /** When it happened, in milliseconds since navigation */
  time: number;
  /** Its layout shift score */
  value: number;
  /**
   * Selectors of the elements that moved, in document order (up to 5); moved
   * text is given as the element that holds it
   */
  sources: string[];
  /**
   * Displayed images placed before the first moved element in the document,
   * nearest first (up to 10), with when each finished loading
   */
  precedingImages: LayoutShiftImage[];
}

/** An image placed before a layout shift's moved elements */
export interface LayoutShiftImage {
  /** Selector of the image */
  element: string;
  /** The image's URL, cut as `CoreWebVitals.lcpResourceUrl` is */
  src: string;
  /**
   * Its box is held before it loads: width and height attributes, a CSS
   * aspect-ratio, or a CSS height in length units
   */
  sized: boolean;
  /** When its load event fired, in milliseconds since navigation */
  loadedAt: number;
  /** Displayed height in CSS pixels */
  height: number;
}

/**
 * A cookie set by the server via a `Set-Cookie` response header.
 *
 * The value is never retained — only its length — because audit results are
 * written into shareable reports and passed to LLMs.
 */
export interface CookieInfo {
  /** Cookie name */
  name: string;
  /** Length of the value, kept instead of the value itself */
  valueLength: number;
  /** Secure attribute present */
  secure: boolean;
  /** HttpOnly attribute present */
  httpOnly: boolean;
  /** SameSite attribute, when set to a recognised value */
  sameSite?: 'Strict' | 'Lax' | 'None';
  /** Domain attribute */
  domain?: string;
  /** Path attribute */
  path?: string;
  /** Expires attribute, as sent */
  expires?: string;
  /** Max-Age attribute in seconds */
  maxAge?: number;
}

/**
 * A console message emitted by the page while rendering
 */
export interface ConsoleMessageInfo {
  /** Console level, narrowed to the levels worth reporting */
  level: 'error' | 'warning';
  /** The message text */
  text: string;
  /** Script URL the message originated from, when known */
  sourceUrl?: string;
  /** Line number within the source, when known */
  line?: number;
}

/**
 * A subresource request that failed while rendering the page
 */
export interface FailedRequestInfo {
  /** URL that failed to load */
  url: string;
  /** What the page wanted it for: script, stylesheet, image, font, xhr, … */
  resourceType: string;
  /** HTTP method */
  method: string;
  /**
   * Why it failed. Either a browser-level error (`net::ERR_NAME_NOT_RESOLVED`)
   * or an HTTP error status rendered as `HTTP 404`.
   */
  failure: string;
  /** HTTP status, when the request completed with an error status */
  statusCode?: number;
  /**
   * Set when the browser called the request off and nothing was lost by it:
   * the same address loaded afterwards, or the frame that asked for it was
   * removed or went on to another document.
   */
  cancelled?: 'loaded-later' | 'replaced';
  /**
   * Origin of the embedded frame whose document asked for it. Absent when the
   * page itself asked, or when what asked is not known.
   */
  frameOrigin?: string;
}

/**
 * Errors and failed requests observed during a Playwright render.
 *
 * These are facts only a real browser can report — a static HTML parse cannot
 * tell you that a script 404'd or threw. Present only when rendering ran.
 */
export interface RenderDiagnostics {
  /** Uncaught exceptions thrown by page scripts */
  pageErrors: string[];
  /** console.error / console.warn output from the page */
  consoleMessages: ConsoleMessageInfo[];
  /** Subresources that failed to load */
  failedRequests: FailedRequestInfo[];
  /**
   * Requests the run's network policy did not let the browser make: the host
   * is at a private, loopback or link-local address, or the request is of a
   * kind the policy's guard does not carry (WebTransport). Not failures of
   * the page, and absent when there were none.
   */
  blockedRequests?: FailedRequestInfo[];
}

/**
 * One subresource a render requested: a row of the page's resource ledger.
 *
 * Rules otherwise see only the page's own response (`context.headers`); this
 * carries the same kind of facts for each CSS/JS/image/font the render loaded.
 * The page's main document is not included — it is not an asset. Requests
 * that got no response at all are counted in `ResourceLedger.failedRequests`
 * and listed in `RenderDiagnostics.failedRequests`.
 */
export interface AssetInfo {
  /** Final URL after redirects */
  url: string;
  /** Playwright `request.resourceType()`: 'stylesheet' | 'script' | 'image' | 'font' | … */
  resourceType: string;
  /** Final HTTP status */
  statusCode: number;
  /**
   * Response headers, lowercased keys. Only the cache, encoding, length and
   * type facts rules read are kept (cache-control, content-encoding,
   * content-length, content-type, expires, date, age, etag).
   */
  headers: Record<string, string>;
  /** Redirect chain statuses if the request was redirected (empty array otherwise) */
  redirectChain: Array<{ url: string; statusCode: number }>;
  /** True when the request looped back to a URL already in its own chain */
  redirectLoop: boolean;
  /**
   * Bytes received for the response, headers included, as the browser's
   * network layer counted them. 0 when the browser answered from its own
   * cache. Absent when the render engine does not report it.
   */
  transferBytes?: number;
  /**
   * Size of the body after content decoding (gzip, br), in bytes, as the
   * browser's network layer counted it. Absent when unknown.
   */
  decodedBytes?: number;
  /** Protocol the response arrived over: 'http/1.1', 'h2', 'h3' */
  protocol?: string;
}

/** Requests and bytes of one kind of resource in a render */
export interface ResourceTypeTotals {
  requests: number;
  /** Bytes received, headers included */
  transferBytes: number;
  /** Bytes after decoding, for the requests whose decoded size was reported */
  decodedBytes: number;
}

/**
 * The whole render's requests, counted before the per-page row cap: every
 * request the page made adds to these totals even when its row was not kept.
 * Requests made inside a frame from another site or by a web worker are not
 * seen, and their rows carry no sizes or protocol.
 */
export interface ResourceLedger {
  /** Every request of the render, the page's own document included */
  totals: ResourceTypeTotals;
  /** The same totals by resource type ('document', 'script', 'stylesheet', 'image', 'font', …) */
  byType: Record<string, ResourceTypeTotals>;
  /**
   * Subresource requests that got no response or an error status (400+),
   * leaving out the browser's own request for `/favicon.ico`
   */
  failedRequests: number;
  /**
   * Every origin (`scheme://host[:port]`) the render started a request to,
   * redirect hops included, up to a cap
   */
  origins: string[];
  /** More origins were reached than `origins` holds */
  originsTruncated?: boolean;
  /** The page's own document as the render received it */
  document?: { url: string; transferBytes?: number; decodedBytes?: number; protocol?: string };
  /** Subresource rows kept in `assets` and rows left out past the cap */
  rows: number;
  droppedRows: number;
  /** Images, scripts and stylesheets among those left out; absent for none */
  droppedFiles?: number;
}

/** How much of one script or stylesheet a page used during load */
export interface ResourceCoverage {
  url: string;
  /** Characters in the resource, a close stand-in for its uncompressed bytes */
  totalBytes: number;
  unusedBytes: number;
  /**
   * Characters minifying the file would remove (comments and unneeded
   * whitespace; see `minify-estimate.ts`). Absent when the file was too
   * large to read.
   */
  minifiableBytes?: number;
  /** The source map a script's last lines name; absent when they name none. An inline map is given as `data:` */
  sourceMap?: string;
  /** The consent service or cookie banner a script names (see `pages/consent-code.ts`); absent when it names none */
  consent?: string;
}

/** The same for each script and stylesheet of a page */
export interface CodeCoverage {
  js: ResourceCoverage[];
  css: ResourceCoverage[];
}

/** Why a page has no render, as the report says it */
export interface RenderProblem {
  /** `time-limit`: over the render limit. `load-timeout`: never finished loading. `failed`: anything else */
  kind: 'time-limit' | 'load-timeout' | 'failed';
  message: string;
}
