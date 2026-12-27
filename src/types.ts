import type { CheerioAPI } from 'cheerio';
import type { RobotsSnapshot, RobotsTxtOutcome } from './crawler/robots.js';
import type { PageEncoding } from './net/decode.js';
import type { TlsReading } from './net/tls.js';
import type { UrlService } from './net/url-service.js';
import type { ExternalLinkCheck, ExternalLinksExtras } from './site/external-links.js';
import type { ImageCheck } from './site/image-checks.js';
import type { CodeCoverage } from './render/coverage.js';
import type { RenderProblem } from './render/time-limit.js';
import type { StoredResources } from './site/resources.js';
import type { LinkScoreSummary } from './site/link-score.js';
import type { CustomResults } from './custom/custom-checks.js';

/**
 * Rule execution status.
 *
 * `not-measured` is a real status rather than a sentinel. It used to be encoded
 * as `status: 'warn'` with `weight: 0`, recovered by testing the weight — so
 * every consumer that branched on status alone (the markdown and LLM reporters
 * among them) reported checks that never ran as genuine warnings.
 *
 * Note for anyone reading stored history: three encodings exist in the
 * database. See `isNotMeasured()`.
 */
export type RuleStatus = 'pass' | 'warn' | 'fail' | 'not-measured';

/**
 * Category definition for organizing audit rules
 */
export interface CategoryDefinition {
  /** Unique category identifier */
  id: string;
  /** Human-readable category name */
  name: string;
  /** Description of what this category audits */
  description: string;
  /** Weight as percentage (0-100) for scoring */
  weight: number;
}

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
 * Link information extracted from the page
 */
export interface LinkInfo {
  /** Link href attribute */
  href: string;
  /** Link text content */
  text: string;
  /** The alt text of the images in a link that has no text; search engines read it as the anchor */
  imageAlt?: string;
  /** Whether the link is internal or external */
  isInternal: boolean;
  /** Whether the link has nofollow rel attribute */
  isNoFollow: boolean;
  /** `rel` says `sponsored`; absent when it does not */
  isSponsored?: true;
  /** `rel` says `ugc`; absent when it does not */
  isUgc?: true;
  /** The link has no text of its own and holds an image; absent otherwise */
  isImage?: true;
  /**
   * Whether the anchor sits in site chrome (nav, header, footer) rather than
   * body copy. Absent on links built before this field existed.
   */
  inChrome?: boolean;
  /** HTTP status code if checked */
  statusCode?: number;
}

/**
 * Image information extracted from the page
 */
export interface ImageInfo {
  /** Image src attribute */
  src: string;
  /** Image alt attribute */
  alt: string;
  /** Whether alt attribute is present */
  hasAlt: boolean;
  /** Image width attribute */
  width?: string;
  /** Image height attribute */
  height?: string;
  /** Whether image is lazy loaded */
  isLazyLoaded: boolean;
  /**
   * The files common screens load by its `srcset` or `<picture>`, the widest
   * first; it names `src` too when one of them loads that. Absent when all
   * of them load `src`.
   */
  loaded?: string[];
}

/**
 * Invalid link information
 */
export interface InvalidLinkInfo {
  /** Raw href value */
  href: string;
  /** Reason it's invalid: 'empty' | 'javascript' | 'malformed' */
  reason: 'empty' | 'javascript' | 'malformed';
  /** Link text content */
  text: string;
}

/**
 * Special protocol link (tel:, mailto:)
 */
export interface SpecialLinkInfo {
  /** Protocol type */
  type: 'tel' | 'mailto';
  /** Raw href value */
  href: string;
  /** Extracted value (phone number or email) */
  value: string;
  /** Link text content */
  text: string;
  /** Whether format is valid */
  isValid: boolean;
  /** Validation issue if invalid */
  issue?: string;
}

/**
 * Figure element information
 */
export interface FigureInfo {
  /** Whether figure has a figcaption */
  hasFigcaption: boolean;
  /** Number of images inside the figure */
  imageCount: number;
  /** The figcaption text (if present) */
  captionText?: string;
  /** Addresses of those images */
  images?: string[];
}

/**
 * Inline SVG information
 */
export interface InlineSvgInfo {
  /** Size in bytes of the SVG markup */
  sizeBytes: number;
  /** Whether SVG has viewBox attribute */
  hasViewBox: boolean;
  /** Whether SVG has title element */
  hasTitle: boolean;
  /** Snippet of SVG for identification (first 100 chars) */
  snippet: string;
}

/**
 * Picture element information
 */
export interface PictureElementInfo {
  /** Whether picture has an img fallback */
  hasImgFallback: boolean;
  /** Number of source elements */
  sourceCount: number;
  /** The img src if present */
  imgSrc?: string;
  /** Source types defined (e.g., ['image/webp', 'image/avif']) */
  sourceTypes: string[];
  /** The first file its sources list, which names a picture without an img */
  firstSource?: string;
}

/**
 * Redirect chain entry for tracking redirect hops
 */
export interface RedirectChainEntry {
  /** URL at this hop */
  url: string;
  /** HTTP status code at this hop */
  statusCode: number;
}

/**
 * One `<url>` entry from a sitemap
 */
export interface SitemapEntry {
  /** The URL itself */
  loc: string;
  /** Declared last modification date, as sent */
  lastmod?: string;
  /** Declared change frequency */
  changefreq?: string;
  /** Declared priority, 0.0-1.0 */
  priority?: number;
  /**
   * hreflang alternates declared inside the entry with
   * `<xhtml:link rel="alternate" hreflang="…" href="…"/>`, as written. Only
   * the advisory `crawl-sitemap-hreflang` rule reads them.
   */
  alternates?: SitemapAlternate[];
}

/** One `<xhtml:link rel="alternate">` inside a sitemap `<url>` entry */
export interface SitemapAlternate {
  hreflang: string;
  href: string;
}

/**
 * One sitemap document that was fetched. The protocol's limits (50,000 URLs,
 * 50 MB uncompressed) apply to each file, so an index is never the file to
 * judge: the sitemaps it lists are.
 */
export interface SitemapDocument {
  /** Document URL */
  url: string;
  /** `<url>` entries it lists; 0 for an index */
  urlCount: number;
  /** Decompressed size in bytes */
  bytes: number;
  /** Whether it is a sitemap index */
  isIndex: boolean;
}

/**
 * Result of discovering and fetching a site's sitemap(s)
 */
export interface SitemapFetchResult {
  /** Raw XML of the first sitemap fetched */
  content?: string;
  /** Every page URL found, across nested sitemaps */
  urls: string[];
  /** Entries with their metadata */
  entries: SitemapEntry[];
  /** Sitemap documents actually fetched */
  sources: string[];
  /** Whether the entry point was a sitemap index */
  isIndex: boolean;
  /** Child sitemaps discovered but not fetched, because a limit was reached */
  skippedSitemaps: number;
  /** Every sitemap document fetched, in fetch order */
  documents: SitemapDocument[];
  /**
   * Which sitemap documents listed each page URL.
   *
   * Maps a page URL (`<loc>`) to the sitemap document URLs that declared it.
   * A URL appearing under several documents is how "URL in multiple XML
   * sitemaps" is detected. Omitted when nothing was fetched.
   */
  urlSources?: Map<string, string[]>;
  /**
   * Whether every sitemap the site declares was read in full. A rule that
   * needs the whole inventory ("no sitemap URL is an orphan") must not pass
   * on a partial one.
   */
  complete: boolean;
  /** Why the inventory is partial; empty when complete */
  gaps: SitemapGap[];
}

/** One reason a sitemap inventory is partial */
export type SitemapGap =
  /** A sitemap could not be fetched; `status` when the server answered */
  | { kind: 'fetch-failed'; url: string; status?: number }
  /** Fetched, but neither a urlset nor a sitemap index */
  | { kind: 'invalid'; url: string }
  /** More than 50,000 URLs: the rest were dropped */
  | { kind: 'truncated'; limit: number }
  /** Declared but never read, because a limit was reached first */
  | { kind: 'unread'; url: string };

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
}

/**
 * A site-wide view of the crawl, available to rules in crawl mode.
 *
 * Rules receive one page at a time, so questions that span pages — is anything
 * linking to this page, how many clicks from the entry point is it — cannot be
 * answered from AuditContext alone. This is the shared graph built once per
 * crawl and attached to every page's context.
 *
 * All keys are normalised through `normalize`, the same normalisation the
 * crawler used to dedupe URLs, so lookups line up with what was actually
 * crawled. Look a URL up with `normalize(url)` rather than the raw string.
 */
/**
 * How the crawl first learned about a URL.
 *
 * A URL can carry several sources — being linked does not stop it also being
 * in the sitemap. The isolated-URL hints look for URLs whose sources never
 * include `link`. `hreflang` and `pagination` are same-host targets of a
 * crawled page's `<link rel="alternate" hreflang>` and `<link rel="next">`
 * or `rel="prev"`.
 */
export type DiscoverySource = 'link' | 'canonical' | 'redirect' | 'sitemap' | 'entry' | 'hreflang' | 'pagination';

/**
 * One inbound link edge: who links to a URL, and how.
 *
 * Complements `SiteContext.inboundLinksByUrl` (which only says WHO links) with
 * the two facts anchor- and nofollow-related rules need per edge.
 */
export interface InboundEdge {
  /** Normalised URL of the page carrying the link */
  from: string;
  /** Whether the link carries a nofollow rel attribute */
  nofollow: boolean;
  /** The link's anchor text, trimmed, or the alt text of the images in a link without text; empty when it has neither */
  anchor: string;
  /**
   * True when the link was inside nav, header, or footer.
   * Absent when the crawl did not record placement.
   */
  chrome?: boolean;
}

export interface SiteContext {
  /**
   * The start page's key: the URL the crawl started from, normalised, or the
   * URL that served it when the crawl moved to where its start URL landed.
   */
  entryUrl: string;
  /** Number of pages successfully crawled */
  pageCount: number;
  /** Click distance from the entry URL, by normalised URL */
  depthByUrl: Map<string, number>;
  /** Normalised URLs that link TO each normalised URL */
  inboundLinksByUrl: Map<string, Set<string>>;
  /** Internal normalised URLs each normalised URL links OUT to */
  outboundLinksByUrl: Map<string, Set<string>>;
  /**
   * Normalise a URL into the key form used by the maps above. The requested
   * start URL of a crawl that moved to its landing gives the start page's key.
   */
  normalize: (url: string) => string;
  /**
   * Per-URL crawl state, one record per fetched page, keyed by normalised URL.
   *
   * Present only in crawl mode. Lets rules answer cross-page questions the
   * link graph cannot — did this sitemap URL return a 404, is this page's
   * canonical target noindex, is this hreflang target robots.txt-disallowed.
   */
  pages?: Map<string, SitePageInfo>;
  /**
   * How each URL was discovered, by normalised URL. A URL present in the
   * sitemap but never anchor-linked carries `sitemap` without `link` — that
   * combination is what isolated-URL rules look for. Sitemap entries are
   * marked by the Auditor after the crawl (the crawler never fetches
   * sitemaps); the rest are marked by the crawler itself.
   */
  discoverySourceByUrl?: Map<string, Set<DiscoverySource>>;
  /**
   * Inbound link edges with per-edge metadata, keyed by normalised target
   * URL. Same filtering as `inboundLinksByUrl` (internal, same-domain, no
   * self-links); a page linking twice to the same target yields two edges.
   */
  inboundEdgesByUrl?: Map<string, InboundEdge[]>;
  /** Crawled URL to the URL its redirects ended at, both normalised; only for URLs that redirect */
  redirectTargetByUrl?: Map<string, string>;
  /**
   * The origin the crawl stayed on: where the start URL landed when that was
   * the `www.` form of the same name or its https version, otherwise the
   * start URL's own. Internal links, robots.txt and the sitemap belong to it.
   */
  origin?: string;
  /**
   * What each exact linked URL of an audited page answered first, keyed by
   * the URL as requested (the link as written, without its fragment and the
   * query parameters the page key drops). A page key can be linked in more
   * than one form (`/a` and `/a/`): the form fetched for content is recorded
   * from that fetch, the others from a status check. Lets a rule judge the
   * form a page linked rather than the form the crawl happened to fetch.
   */
  formStatus?: Map<string, UrlObservation>;
  /**
   * Sitemap URLs on the crawl's origin that the crawl did not request, each
   * checked once for its first response, keyed by the URL as listed. Status
   * records only: they are not pages, and no rule that reads `pages` sees
   * them. See `sitemapChecks` for how many there were and how many were
   * checked.
   */
  sitemapStatusByUrl?: Map<string, UrlObservation>;
  /** How the sitemap-only checks went; absent when the run did not plan any */
  sitemapChecks?: SitemapCheckSummary;
  /**
   * Pages of the crawl no link leads to from the start page, by key: crawled
   * because the sitemap lists them, or because such a page links to them.
   * Absent when there are none. A rule that asks whether a page is linked
   * must not take its place in `pages`, or a link from one of these, for a yes.
   */
  unreached?: ReadonlySet<string>;
}

/**
 * The status checks a crawl made of sitemap URLs it did not reach.
 * `checked` + `notChecked` + `givenUp` is how many it set out to check: the
 * eligible URLs, up to `cap`.
 */
export interface SitemapCheckSummary {
  /** False when `check_sitemap_urls` was off: none were checked on purpose */
  enabled: boolean;
  /** Sitemap URLs on the crawl's origin, allowed to the crawl and not requested by it */
  eligible: number;
  /** The most one crawl checks: the smaller of 500 and `max_pages` */
  cap: number;
  /** URLs asked, an answer or not */
  checked: number;
  /** URLs inside the cap the time limit left unchecked */
  notChecked: number;
  /**
   * URLs inside the cap left unasked because the crawl had given up on their
   * host after repeated failures; absent on summaries built without it
   */
  givenUp?: number;
  /** Per child sitemap, in the order they were read */
  perSitemap: Array<{ sitemap: string; eligible: number; checked: number }>;
  /** Child sitemaps that were listed and not read, so their URLs are unknown */
  unread: string[];
}

/**
 * What one exact URL answered to its first request, before any redirect was
 * followed. See `SiteContext.formStatus`.
 */
export interface UrlObservation {
  /** HTTP status of the first response; 0 when none came (see `failure`) */
  status: number;
  /** Where a redirect pointed, resolved */
  location?: string;
  /** Why no status came: timeout, network, private-address and the like */
  failure?: string;
  /** The host was still rate-limiting after the retries: could not verify */
  rateLimited?: boolean;
  /**
   * Set when this URL was the one fetched for a page's content: the status
   * the fetch ended on after following redirects (0 when it never reached a
   * page: a failure, a loop, too many redirects).
   */
  finalStatus?: number;
  /** `X-Robots-Tag` of the first response, when it sent one */
  xRobotsTag?: string;
  /** HTTP `Link` header of the first response, when it sent one */
  link?: string;
}

/**
 * What the crawler learned about one fetched page, distilled to primitives so
 * a large crawl does not retain per-page HTML.
 *
 * Recorded for every page the crawler produced a result for, including pages
 * whose fetch failed: those carry `statusCode: 0` and defaults elsewhere,
 * which is exactly what sitemap cross-reference rules need to spot timeouts.
 */
export interface SitePageInfo {
  /** Final HTTP status of the page fetch; 0 when it failed or timed out */
  statusCode: number;
  /**
   * Resolved absolute canonical: `link[rel=canonical]`, else the HTTP `Link`
   * header. Null when declared but unresolvable; undefined when the page
   * declares no canonical.
   */
  canonical?: string | null;
  /** Google is told not to index: `noindex` or `none` in robots/googlebot meta or a Google-scoped X-Robots-Tag */
  noindex: boolean;
  /** Google is told not to follow links, read the same way as `noindex` */
  nofollow: boolean;
  /**
   * Whether robots.txt disallows this URL. Best-effort: the crawler only
   * keeps a robots matcher when `respectRobots` is on and robots.txt was
   * reachable, so this is false whenever the answer is unknown.
   */
  disallowed: boolean;
  /** hreflang code → resolved absolute target URL, from `link[rel=alternate][hreflang]` */
  hreflangOut: Record<string, string>;
  /** Text of the first `<h1>`, trimmed; undefined when absent or empty */
  h1?: string;
  /** Document title, trimmed; undefined when absent or empty */
  title?: string;
  /** Visible word count, excluding nav, footer, and scripts */
  wordCount?: number;
  /** Coarse page kind used to compare a page with others of the same kind */
  pageKind?: 'article' | 'product' | 'other';
  /**
   * Compact JSON-LD nodes from this page, for crawl-wide identity checks.
   * Omitted when the page has no parseable typed nodes.
   */
  schemaNodes?: SchemaNodeSummary[];
  /** `<meta name="description">` content, trimmed; undefined when absent or empty */
  description?: string;
  /** `og:title` content, trimmed */
  ogTitle?: string;
  /** `og:description` content, trimmed */
  ogDescription?: string;
  /** `twitter:title` content, trimmed */
  twitterTitle?: string;
  /** `twitter:description` content, trimmed */
  twitterDescription?: string;
  /** Hash of the visible body text, for exact-duplicate detection; undefined below 50 characters */
  contentHash?: string;
  /** Hash of the main content without dates, tokens and case; see `site/stable-text.ts` */
  mainHash?: string;
  /** Size of the HTML in bytes, uncompressed */
  sizeBytes?: number;
  /** The document's `lang` attribute */
  lang?: string;
  /**
   * Sorted hashed word trigrams of the first 500 words of main content, for
   * near-duplicate detection. Undefined when the page has under 100
   * characters of main content.
   */
  shingles?: Uint32Array;
  /** A later page of a series: `rel="prev"`, `/page/N`, `?page=N` and similar */
  isPaginated?: boolean;
  /**
   * The site was still rate-limiting this page after its retries. Its
   * `statusCode` is the last one seen (429 or 503); cross-page checks read
   * it as unknown, never as broken or missing.
   */
  rateLimited?: boolean;
  /**
   * The URL redirects in a loop, so there was no page to read. Its
   * `statusCode` is the 3xx its first hop answered.
   */
  redirectLoop?: boolean;
  /**
   * The URL redirects off the crawl's host, so the page it lands on is not
   * the site's and was not read. Its `statusCode` is the 3xx its first hop
   * answered.
   */
  offHost?: boolean;
  /** The URL answered with a file (JSON, a feed, an image), not an HTML page */
  notHtml?: boolean;
}

/** A linked URL that answered with a file, as a coverage names it */
export interface NotHtmlAnswer {
  url: string;
  /** Its `Content-Type` header; null when it sent none */
  contentType: string | null;
  /** Null when neither stated nor known from what was read */
  sizeBytes: number | null;
}

/**
 * One typed JSON-LD node, reduced to the fields crawl-wide identity rules
 * compare. The page HTML is not retained.
 */
export interface SchemaNodeSummary {
  /** Raw @id when the node declared one */
  id?: string;
  /** @type values, one entry per type on the node */
  types: string[];
  /** name, when it is a string */
  name?: string;
  /** logo URL, when it is a string or an ImageObject url / @id */
  logo?: string;
  /** telephone, when it is a string */
  telephone?: string;
  /** Postal address flattened to one line, when the node declares one */
  address?: string;
  /** Absolute or raw @ids this node points at (publisher, author, isPartOf, ...) */
  refs: string[];
}

/**
 * Context passed to each audit rule's run function
 */
export interface AuditContext {
  /**
   * The URL that was requested for this page: the page's identity. Stored
   * page keys, the redirect rules and comparisons between runs read it.
   */
  url: string;
  /**
   * The URL that served the page, after redirects. Absent when the fetch
   * recorded none; read it through `finalUrlOf()`, which falls back to `url`.
   * Comparisons of the page with itself (a self-referencing canonical,
   * hreflang self-reference, `og:url`) read this, not `url`.
   */
  finalUrl?: string;
  /**
   * `finalUrl` with the document's `<base href>` applied: what relative
   * references in the HTML resolve against. Read it through `baseUrlOf()`.
   */
  baseUrl?: string;
  /** Raw HTML content of the page */
  html: string;
  /** Cheerio instance for DOM querying */
  $: CheerioAPI;
  /** HTTP response headers */
  headers: Record<string, string>;
  /** HTTP status code */
  statusCode: number;
  /** Response time in milliseconds */
  responseTime: number;
  /** Core Web Vitals metrics (if available) */
  cwv: CoreWebVitals;
  /** Links found on the page */
  links: LinkInfo[];
  /** Images found on the page */
  images: ImageInfo[];
  /** Invalid links found on the page */
  invalidLinks: InvalidLinkInfo[];
  /** Special protocol links (tel:, mailto:) */
  specialLinks: SpecialLinkInfo[];
  /** Figure elements on the page */
  figures: FigureInfo[];
  /** Inline SVG elements */
  inlineSvgs: InlineSvgInfo[];
  /** Picture elements */
  pictureElements: PictureElementInfo[];
  /** The encoding the page was read in; absent for a stored page, which is kept as text */
  encoding?: PageEncoding;
  /**
   * Cookies set by the server on this response.
   *
   * Optional because it is only recoverable from a live fetch: stored crawls
   * flatten headers into a string map, which comma-joins multiple Set-Cookie
   * headers into something that cannot be reliably split again.
   */
  cookies?: CookieInfo[];

  // --- Tier 2: Network-fetched data (optional) ---

  /** robots.txt content for the site (fetched once per audit); absent unless the file was read */
  robotsTxtContent?: string;
  /**
   * How the run's robots.txt request ended: `ok`, `absent` (any 4xx except
   * 429: everything is allowed) or `error` (5xx, 429 after retries, timeout,
   * network). Absent when the run did not record it, such as a stored crawl
   * replayed by `seomator analyze`.
   */
  robotsTxtStatus?: RobotsTxtOutcome;
  /** The run's one robots.txt reading, shared by every page (see `RobotsSnapshot`) */
  robotsTxt?: RobotsSnapshot;
  /**
   * In a crawl that covers several hosts: whether links to a host are
   * internal. Absent otherwise, when internal means the page's own host.
   */
  isInternalHost?: (host: string) => boolean;
  /**
   * Audited as a staging site: a blocking robots.txt and noindex are
   * intended there. Absent on production runs.
   */
  staging?: boolean;
  /** Sitemap XML content (fetched once per audit) */
  sitemapContent?: string;
  /** Where `sitemapContent` was read */
  sitemapContentUrl?: string;
  /** URLs extracted from sitemap, including nested sitemaps under an index */
  sitemapUrls?: string[];
  /**
   * Which sitemap documents listed each sitemap URL (page URL → sitemap
   * document URLs), for detecting URLs declared in multiple sitemaps.
   */
  sitemapUrlSources?: Map<string, string[]>;
  /** Sitemap entries with lastmod / changefreq / priority metadata */
  sitemapEntries?: SitemapEntry[];
  /** Whether the site's entry-point sitemap is an index of other sitemaps */
  sitemapIsIndex?: boolean;
  /** Every sitemap document fetched, with its URL count and size */
  sitemapDocuments?: SitemapDocument[];
  /** Child sitemaps an index listed that were not fetched, because a limit was reached */
  sitemapSkippedCount?: number;
  /** `false` when the sitemap inventory is partial; see `SitemapFetchResult.gaps` */
  sitemapComplete?: boolean;
  sitemapGaps?: SitemapGap[];
  /**
   * The certificate and TLS version of the host that served the page, read
   * once per host and shared by its pages; or why it could not be read.
   * Absent on an HTTP page, and when no rule that reads it runs.
   */
  tls?: TlsReading;
  /** Redirect chain followed to reach this page */
  redirectChain?: RedirectChainEntry[];

  // --- Tier 4: Rendered DOM (optional, requires Playwright) ---

  /** HTML after JavaScript rendering */
  renderedHtml?: string;
  /** Why the page has no render, when one was asked for and did not finish */
  renderProblem?: RenderProblem;
  /** The same for the mobile render */
  mobileRenderProblem?: RenderProblem;
  /** Cheerio instance of rendered DOM */
  rendered$?: CheerioAPI;
  /** Errors and failed requests observed while rendering the page */
  renderDiagnostics?: RenderDiagnostics;
  /**
   * Per-subresource response data observed while rendering the page
   * (status, cache headers, redirect chains). Present only when a render ran.
   */
  assets?: AssetInfo[];
  /**
   * Totals of every request the render made, counted before the row cap on
   * `assets`, and the origins it reached. Present only when a render ran and
   * its engine reports network facts, as the CLI's and the desktop app's do.
   */
  resourceLedger?: ResourceLedger;

  // --- Mobile parity (optional, requires a second render at a mobile viewport) ---

  /** HTML after JavaScript rendering at a mobile viewport */
  mobileHtml?: string;
  /** Cheerio instance of the mobile-rendered DOM */
  mobile$?: CheerioAPI;
  /**
   * Probe results from the mobile render, by probe id: the desktop render's
   * probes plus the phone-layout ones (`fontSizes`, `contentWidth`,
   * `tapTargets`; see `render/phone-layout.ts`). On a crawl page rendered
   * with `phone_layout`, the phone-layout ones alone. Absent otherwise.
   */
  mobileProbes?: Record<string, unknown>;

  // --- Site graph (present in crawl mode only) ---

  /**
   * Site-wide link graph and click depths, shared across every page of a
   * crawl. Absent for single-page audits, where cross-page questions cannot
   * be answered.
   */
  site?: SiteContext;

  // --- Run control ---

  /**
   * Fires when the run is cancelled. Rules that make their own requests pass
   * it to `fetchUrl()` so an in-flight check stops with the run instead of
   * finishing in the background.
   */
  signal?: AbortSignal;

  /**
   * The run's requests for URLs other than its pages, made once each.
   * Absent when a rule is called on its own; see `urlServiceFor()`.
   */
  urls?: UrlService;

  /** Every external link of the run, checked once each before rules run */
  externalLinks?: ExternalLinkCheck;

  /** Every image of the run, asked once each before rules run */
  imageCheck?: ImageCheck;

  /**
   * Results of the render probes, by probe id (see `render/probes.ts`).
   * Absent without a render; a probe that failed is absent from the record.
   */
  probes?: Record<string, unknown>;

  /** Script and stylesheet usage during the render; absent without one or on the desktop app */
  coverage?: CodeCoverage;

  /**
   * The run's clock, in ms since the epoch: when the audit or crawl started.
   * Every date comparison reads it, so a stored crawl replays against the
   * time it was taken. Absent when a rule is called on its own.
   */
  now?: number;
}

/**
 * Result returned by an individual audit rule
 */
export interface RuleResult {
  /** Rule identifier */
  ruleId: string;
  /** Pass/warn/fail status */
  status: RuleStatus;
  /** Human-readable result message */
  message: string;
  /** Additional details about the result */
  details?: Record<string, unknown>;
  /** Status score: 100 for pass, 50 for warn, 0 for fail */
  score: number;
  /**
   * The declared weight of the rule that produced this result, used to weight
   * the category average. Injected by the Auditor from `AuditRule.weight`;
   * results built by hand fall back to weight 1.
   */
  weight?: number;
  /**
   * Set when `[rules.override]` named this rule. Changes ranking, report
   * placement and CI gating; never `status`, `score` or `weight`.
   */
  overridden?: RuleOverrideMark;
  /** Why a `not-measured` result took no reading; see {@link NotMeasuredReason} */
  reason?: NotMeasuredReason;
  /** From an advisory rule: reported, not counted in the score */
  advisory?: boolean;
}

/** Where an overridden finding ranks; `ignore` hides it from reports but not from JSON */
export type OverridePriority = 'high' | 'normal' | 'low' | 'ignore';

/** What `[rules.override]` changed about one rule's results */
export interface RuleOverrideMark {
  priority?: OverridePriority;
  /** A `fail` from this rule exits 1 whatever the score */
  failCi?: boolean;
}

/**
 * Why a run exits the way it does.
 *
 * Exit 1 means a gate failed: the score, a `fail_ci` rule, or a gated rule
 * that could not be evaluated. Exit 2 (usage, config or runtime) never gets
 * this far, so it has no gate.
 */
export interface AuditGate {
  /** The threshold the score was held to */
  failUnder: number;
  score: number;
  /** `fail_ci` rules that failed, with the pages they failed on */
  failedCiRules: Array<{ ruleId: string; pages: string[] }>;
  /** `fail_ci` rules that never produced a reading, so their gate could not pass */
  unevaluated: Array<{ ruleId: string; reason: string }>;
  /**
   * `fail_ci` rules that passed without a reading, with why: this run did not
   * ask for it (reason `not-requested`), or it could not be taken and
   * `[ci] unmeasured = "ignore"` says to pass. The run is not failed for
   * them, but they are named here and on stderr.
   */
  skipped: Array<{ ruleId: string; reason: string }>;
  /** The coverage gate, when one is set: percent of attempted pages measured */
  coverage?: { minCoverage: number; measured: number; attempted: number; percent: number; passed: boolean };
  /** `fail_ci` custom searches that failed, checked nothing, or were stopped by the regex time limit */
  failedCustomSearches?: Array<{ name: string; failing: number; checked: number; stopped: number }>;
  exitCode: 0 | 1;
  /** One line explaining a non-zero exit; absent when the run passes */
  reason?: string;
}

/**
 * Definition of an audit rule
 */
export interface AuditRule {
  /** Unique rule identifier */
  id: string;
  /** Human-readable rule name */
  name: string;
  /** Description of what this rule checks */
  description: string;
  /** Category this rule belongs to */
  category: string;
  /** Weight within the category (0-100) */
  weight: number;
  /**
   * Options this rule reads, set per project under `rule_options."<id>"`.
   * Declared here so the config can be checked against them and `explain`
   * can list them; a key the rule does not declare is a config error.
   */
  options?: Record<string, RuleOptionSpec>;
  /**
   * Shown in every report, with an "Advisory" chip, but not counted in the
   * score yet. New rules start advisory and are promoted once their
   * verdicts have been checked on real sites.
   */
  advisory?: boolean;
  /**
   * An advisory rule that stays advisory: a note about the page, reported
   * and never counted in the score, rather than a new check waiting to be
   * promoted. `explain` and the report chips say so instead of "not counted
   * yet". Only meaningful with `advisory: true`.
   */
  informational?: boolean;
  /**
   * Needs a browser render (`--cwv`). Without one the auditor reports the
   * rule not measured, reason `needs-render`, without running it, and the
   * console says how many checks a render would add.
   */
  requiresRender?: boolean;
  /**
   * Judged only on a run that renders, and optional: a run that did
   * not ask for a render reports the rule not measured, reason
   * `not-requested`, without running it (a CI gate treats that as nothing to
   * find and names the rule in `gate.skipped`). A render that was asked for
   * and failed is `could-not-verify`, as for `requiresRender`.
   */
  renderOptional?: boolean;
  /**
   * Function that executes the rule and returns a result. The Auditor
   * always passes `options`: the rule's declared options, defaults merged
   * with the project's `rule_options`. A direct call (a test) may leave it
   * out, so a rule reads it through `readRuleOptions`.
   */
  run: (context: AuditContext, options?: RuleOptionValues) => RuleResult | Promise<RuleResult>;
}

/** One option a rule declares */
export interface RuleOptionSpec {
  type: 'number' | 'string' | 'boolean' | 'string[]';
  default: number | string | boolean | string[];
  /** Inclusive bounds, for numbers */
  min?: number;
  max?: number;
  description: string;
}

/** A rule's effective options: declared defaults merged with `rule_options` */
export type RuleOptionValues = Readonly<Record<string, number | string | boolean | readonly string[]>>;

/**
 * Why a check took no reading.
 *
 * - `not-applicable`: nothing to check on this page (the pattern is absent).
 * - `not-compared`: a cross-page check skipped this page on purpose
 *   (noindex, canonicalised elsewhere, paginated).
 * - `needs-render`: needs a browser render that this run did not do.
 * - `not-requested`: an optional reading this run did not ask for
 *   (`perf-http2`, judged only on a rendered run). Unlike `needs-render`, the
 *   check had a heuristic stand-in that is no longer scored; nothing is missing.
 * - `could-not-verify`: an outside resource could not be fetched reliably.
 * - `probe-failed`: the in-page script that measures it failed.
 * - `disabled`: turned off in the config.
 * - `unsupported`: the engine running this audit cannot do it.
 * - `rule-error`: the check itself crashed.
 *
 * `not-applicable`, `not-compared` and `not-requested` mean "nothing was
 * wrong to find"; the rest mean "could not look", which a CI gate must not
 * read as a pass. A gate satisfied by `not-requested` is still named, in
 * `gate.skipped`, so the pass is never silent.
 */
export type NotMeasuredReason =
  | 'not-applicable'
  | 'not-compared'
  | 'needs-render'
  | 'not-requested'
  | 'needs-crawl'
  | 'could-not-verify'
  | 'probe-failed'
  | 'disabled'
  | 'unsupported'
  | 'rule-error';

/**
 * Aggregated results for a category
 */
export interface CategoryResult {
  /** Category identifier */
  categoryId: string;
  /** Calculated score for this category (0-100) */
  score: number;
  /** Number of rules that passed */
  passCount: number;
  /** Number of rules that warned. Excludes checks that could not be measured. */
  warnCount: number;
  /** Number of rules that failed */
  failCount: number;
  /**
   * Number of checks that could not take a reading (weight 0), and so
   * contribute to neither the score nor the warning count. Optional because
   * audits stored before this field existed do not carry it.
   */
  notMeasuredCount?: number;
  /**
   * Results from advisory rules that took a reading. Counted here and not in
   * pass/warn/fail, because they do not count toward the score yet.
   */
  advisoryCount?: number;
  /**
   * How often each rule passed, warned, failed and took no reading: one entry
   * per rule that ran, over every page. The only record of what passed, since
   * `results` does not list it. Absent on a result built before schema 10,
   * whose `results` holds the passes too; read it through `ruleTallies()`
   * (`src/scoring/rule-tally.ts`), which counts them for such a result.
   */
  rules?: RuleTally[];
  /**
   * The fail, warn and not-measured results, page by page. A check that
   * passed is counted in `rules` and not listed here.
   */
  results: RuleResult[];
}

/** The numbers measured on one page, whether the checks that read them passed or not */
export interface PageMetrics {
  url: string;
  /** What became of the browser render, which says why a vital is missing: `off`, `done`, `time-limit`, `load-timeout`, `failed` or `skipped` */
  render: string | null;
  /** By metric name (`src/pages/page-metrics.ts`); a number that was not measured is not there */
  metrics: Record<string, number>;
}

/** One rule's outcome over every page it ran on */
export interface RuleTally {
  ruleId: string;
  /** The rule's weight where it took a reading; 0 when it took none */
  weight: number;
  passed: number;
  warned: number;
  failed: number;
  /** Pages where the rule took no reading */
  notMeasured: number;
  /** From an advisory rule: counted here, never in the score */
  advisory?: boolean;
  /** What `[rules.override]` changed about this rule */
  overridden?: RuleOverrideMark;
  /** What the rule said on the first page it passed on */
  passSample?: { pageUrl: string; message: string; details?: Record<string, unknown> };
  /** What it said on the next pages it passed on, up to four: what a rule's sample pages show */
  otherPasses?: Array<{ pageUrl: string; message: string }>;
}

/**
 * Complete audit result for a URL
 */
/** One entry in the rendered heading outline */
export interface SnapshotHeading {
  /** Heading level, 1-6 */
  level: number;
  /** Visible heading text */
  text: string;
}

/**
 * Page-level signals captured for reporting, independent of any rule result.
 *
 * Reporters need the title, social tags and heading outline to draw previews.
 * Reading them from rule `details` would couple the reporters to each rule's
 * internal shape, so they are captured once from the parsed document instead.
 */
export interface PageSnapshot {
  title?: string;
  description?: string;
  canonical?: string;
  og: {
    title?: string;
    description?: string;
    image?: string;
    siteName?: string;
    type?: string;
  };
  twitterCard?: string;
  /** Heading outline in document order */
  headings: SnapshotHeading[];
  metrics: {
    wordCount: number;
    internalLinks: number;
    externalLinks: number;
    images: number;
    /** Body text length as a percentage of total HTML length */
    textRatio: number;
  };
}

/**
 * Version of the shape `--format json` and the programmatic API emit.
 *
 * `renderJsonReport` is a bare `JSON.stringify` of `AuditResult`, so this type
 * *is* the public contract. Without a version a consumer cannot tell a 3.5.0
 * payload from a 3.6.0 one, and every semantic change below — a new status
 * value, a moved grade boundary, reordered findings — is a silent break.
 *
 * Bump on any change a consumer could notice. 1 is the shape shipped through
 * 3.5.0, so a payload with no `schemaVersion` should be read as 1.
 *
 * 3 added `gate` (why the run exits as it does), `warnings` and
 * `RuleResult.overridden`.
 * 4 added `RuleResult.reason` and `RuleResult.advisory`, and
 * `CategoryResult.advisoryCount`. A rule that crashes is now `not-measured`
 * with reason `rule-error`, not a `fail`.
 * 5 added `gate.skipped` and the not-measured reason `not-requested`.
 * 6 added `coverage.loops`, `coverage.robotsBlocked`,
 * `coverage.robotsBlockedSample`, `coverage.robotsTxtProblem`,
 * `coverage.formChecks`, `coverage.formChecksEligible`,
 * `coverage.sitemapEligible`, `coverage.sitemapChecked`,
 * `coverage.sitemapCap`, `coverage.sitemapNotChecked`,
 * `runOptions.checkSitemapUrls` and `coverage.finalUrls`, the error codes `redirect-loop`,
 * `too-many-redirects` and `credentials-in-url`, and a start-URL redirect warning. URLs in
 * `details.pageUrl` and the coverage fields carry no `user:password@`.
 * 7 added what a render measured inside the page, which reaches the result
 * through rule details only: `cwv-lcp` parts and element, `cwv-cls` largest
 * shift, and the measured readings of the LCP, phone-layout and axe group
 * rules. (`CoreWebVitals.lcpParts`, `lcpResourceUrl`, `lcpNode` and
 * `clsShift` carry them on the audit context; `AuditResult` has no `cwv`.)
 * 8 added what a render downloaded: `AssetInfo.transferBytes`, `decodedBytes`
 * and `protocol`, `extras.resources`, and the details of the rules that read
 * them.
 * 9 added `extras.crawl.stoppedByMemory` and `extras.crawl.phases`, and
 * `coverage.offHost` with `coverage.offHostSample`; a URL that redirected
 * off the crawled host is no longer counted in `coverage.pages`,
 * `attempted`, `measured` or `crawledPages`. It also added
 * `coverage.notRendered`, `coverage.renderTimeLimited` and
 * `coverage.notRenderedSample`.
 * 10 stopped listing passing checks: `categoryResults[].results` holds only
 * fail, warn and not-measured results. `categoryResults[].rules` is new: per
 * rule, the pages it passed, warned, failed and was not measured on, with
 * what it said on the first pages it passed on. `pageMetrics` is new: the
 * numbers measured on each page, passing or not. `--include-passed` lists the
 * passing checks again. `extras.crawl.phases` gained
 * `pageRules`, the time the per-page rules took while the crawl ran, and
 * `imageChecks`. `coverage.redirected`, `coverage.errorResponses`,
 * `coverage.errorPages`, `coverage.redirectedPages` and
 * `coverage.pageLimit` say what a crawl spent its `max_pages` on and what it
 * left out. `coverage.sitemapPages`, `coverage.hosts`, `coverage.outOfScope`
 * and `coverage.outOfScopeHosts` say how many pages came from the sitemap
 * alone, which hosts were crawled and which linked ones were not.
 */
export const AUDIT_SCHEMA_VERSION = 10;

/**
 * The options an audit actually ran with.
 *
 * Lives here rather than in the storage layer because it belongs to the
 * result, not to how the result is persisted: two audits of the same site are
 * only comparable if they were measured the same way, and every surface needs
 * to be able to say so.
 */
export interface AuditRunOptions {
  crawl: boolean;
  maxPages: number;
  concurrency: number;
  measureCwv: boolean;
  mobile: boolean;
  simulateInteraction: boolean;
  categories: string[];
  /** Which scoring model produced the score. See SCORING_VERSION. */
  scoringVersion?: number;
  /** `rules.enable` patterns in force. Empty means every rule. */
  enableRules?: string[];
  /** `rules.disable` patterns in force. */
  disableRules?: string[];
  /**
   * Audited as a staging site: the noindex and robots.txt caps were waived
   * and a crawl ignored robots.txt. Recorded only when set, so an audit from
   * before the option existed reads as a production audit.
   */
  staging?: boolean;
  /**
   * `rule_options` values that differ from the rules' defaults, by rule id.
   * Recorded because a threshold change moves verdicts without the site
   * changing. Absent when every rule ran on its defaults.
   */
  ruleOptions?: Record<string, Record<string, unknown>>;
  timeout: number;
  /**
   * A crawl checked the status of sitemap URLs it did not reach
   * (`check_sitemap_urls`). Recorded for crawls only; absent reads as false,
   * which is what every crawl stored before the option existed did.
   */
  checkSitemapUrls?: boolean;
  /** A crawl fetched sitemap URLs no link led to as pages (`crawl_sitemap_urls`); absent reads as false */
  crawlSitemapUrls?: boolean;
  /** A crawl covered every host under the start host's domain; absent reads as false, like the four below */
  includeSubdomains?: boolean;
  /** Other hosts a crawl was told to cover (`crawler.hosts`) */
  hosts?: string[];
  /** Hosts a crawl of several was told to leave out */
  excludeHosts?: string[];
  /** Most pages one host of a crawl of several could take */
  maxPagesPerHost?: number;
  /** Rendered pages were also laid out at a phone's width (`phone_layout`) */
  phoneLayout?: boolean;
}

/**
 * What an audit covered, and how `categoryResults` is shaped.
 *
 * The two shapes are not interchangeable and the reporter cannot tell them
 * apart by inspection. A live crawl keeps one result per rule per page, so a
 * per-page filter is exact. A stored audit is aggregated to one result per
 * rule carrying page counts and a capped sample, so a per-page filter can only
 * see the sampled pages: it silently omitted whole pages from its list and
 * returned almost nothing for the pages it did offer.
 */
export interface AuditCoverage {
  /** Every page URL the audit covered, in crawl order. */
  pages: string[];
  /**
   * `per-page` when `categoryResults` holds a result per rule per page
   * (passing checks counted, not listed).
   * `aggregated` when it holds one result per rule with page counts.
   */
  detail: 'per-page' | 'aggregated';
  /**
   * What a crawl could not measure. Set on crawls only; absent fields are 0.
   * `measured` of `attempted` is the "measured 4 of 5 pages" line.
   */
  attempted?: number;
  measured?: number;
  /** Pages the site was still rate-limiting after their retries */
  rateLimited?: number;
  /** Pages that could not be fetched for another reason */
  failed?: number;
  /** Queued pages never requested: a host was given up, or the time limit hit */
  notFetched?: number;
  /**
   * URLs of `measured` that were redirected to a page, and
   * URLs of `measured` whose last answer was a 4xx or 5xx (redirected there or
   * not). Each uses one of the crawl's `max_pages`, so a crawl limited to
   * 5,000 reads fewer pages than that when some of its URLs are these.
   */
  redirected?: number;
  errorResponses?: number;
  /**
   * The URLs `errorResponses` counts, in crawl order. Only the rules that
   * read the answer itself ran on them (`src/pages/error-pages.ts`).
   */
  errorPages?: string[];
  /**
   * URLs that only redirect: the page each leads to was crawled under another
   * address, which has its findings, so only the rules on the redirect itself
   * ran here (`src/pages/redirect-pages.ts`). In crawl order. A URL `redirected`
   * counts and this leaves out stands in for a page the crawl has no other
   * address of, and is judged as that page.
   */
  redirectedPages?: string[];
  /**
   * Set when the crawl stopped because it had requested `max_pages` URLs:
   * that limit, and how many URLs it had found by then and never requested.
   * There may be more behind those. Not a gap: the crawl did what it was
   * asked, so they are not in `attempted` or `notFetched`.
   */
  pageLimit?: { limit: number; notCrawled: number };
  /**
   * URLs that redirect in a loop: fetched, with no page to audit. Counted in
   * `attempted` and not in `measured`, as a page that failed to load is.
   */
  loops?: number;
  /**
   * Linked URLs of the site whose redirects left the crawl's host. The page
   * each lands on is another site's: it is not scored and its links are not
   * followed, and it is not counted in `pages`, `attempted` or `measured`.
   * Where each landed is in `finalUrls`.
   */
  offHost?: number;
  /** The first 50 of those, in crawl order */
  offHostSample?: string[];
  /**
   * Linked URLs of the site that answered with a file (JSON, a feed, plain
   * text, an image) and not an HTML page. Listed, not scored, and not counted
   * in `pages`, `attempted` or `measured`, though each used one of the
   * crawl's `max_pages`.
   */
  notHtml?: number;
  /** The first 50 of those, in crawl order */
  notHtmlSample?: NotHtmlAnswer[];
  /** Internal URLs found as links and not crawled because robots.txt disallows them */
  robotsBlocked?: number;
  /** The first 50 of those, in the order the crawl found them */
  robotsBlockedSample?: string[];
  /**
   * Other linked forms of audited pages (`/a` linked beside `/a/`) whose
   * first response was checked; at most `max_pages` a crawl.
   */
  formChecks?: number;
  /** How many such forms there were: `formChecks` of `formChecksEligible` */
  formChecksEligible?: number;
  /**
   * Sitemap URLs on the crawl's origin the crawl did not reach, allowed by
   * the URL patterns and robots.txt. Present when the crawl planned checks.
   */
  sitemapEligible?: number;
  /** How many of them were checked for their first response */
  sitemapChecked?: number;
  /** The most one crawl checks: the smaller of 500 and `max_pages` */
  sitemapCap?: number;
  /** Inside the cap, left unchecked by the time limit */
  sitemapNotChecked?: number;
  /**
   * How the robots.txt request ended, when it did not answer with the file
   * or a 4xx: the crawl then went ahead as if there were none.
   */
  robotsTxtProblem?: { url: string; problem: string };
  /**
   * Pages whose browser render did not finish: scored from their HTML, with
   * every check that needs the render not measured. A single page whose
   * mobile render alone did not finish counts too.
   */
  notRendered?: number;
  /** How many of them were stopped at the render time limit */
  renderTimeLimited?: number;
  /** The first 50 of them, in crawl order, with what went wrong */
  notRenderedSample?: Array<{ url: string; problem: string }>;
  /**
   * Pages of `pages` no link leads to, crawled because the sitemap lists
   * them (or because such a page links to them); `sitemapEligible` counts
   * the listed URLs that were left. Absent when there are none.
   */
  sitemapPages?: number;
  /**
   * The hosts a crawl of more than one covered, most pages first: every host
   * requested, and those named in `crawler.hosts` that no page led to (0
   * pages). Absent when the crawl kept to its start host.
   */
  hosts?: Array<{
    /** With its port when that is not the scheme's own */
    host: string;
    /** URLs of `pages` that belong to it: served by it, or asked of it when nothing answered */
    pages: number;
    /** The Crawl-delay its robots.txt asked for, as applied */
    crawlDelayMs?: number;
    /** Its robots.txt could not be read: it was crawled as if there were none */
    robotsTxtProblem?: string;
    /** URLs found on it and not requested: it had used its `max_pages_per_host` */
    notCrawled?: number;
  }>;
  /** Hosts of the start host's domain that pages link to and the crawl did not cover, the first 20 by linking pages */
  outOfScope?: Array<{
    host: string;
    /** Crawled pages that link to it */
    pages: number;
    /** Links to it on those pages */
    links: number;
    /** Left out by `crawler.exclude_hosts` */
    excluded?: boolean;
  }>;
  /** How many such hosts there were */
  outOfScopeHosts?: number;
  /** Requested URL to the URL that served it, for pages that were redirected */
  finalUrls?: Record<string, string>;
}

/**
 * How a run ended. `completed-with-gaps` means it finished, but some pages
 * were rate-limited, failed or never fetched; the score covers the rest.
 */
export type CompletionState = 'completed' | 'completed-with-gaps';

/**
 * A page-level condition that holds the overall score at or below a ceiling,
 * whatever the categories average. See `src/scoring/score-caps.ts`.
 */
export interface ScoreCap {
  /** Stable identifier, e.g. `noindex`, for machines and tests */
  id: string;
  /** Highest overall score the page can show while the condition holds */
  ceiling: number;
  /** One sentence naming the condition, printed beside the score */
  reason: string;
}

export interface AuditResult {
  /** See {@link AUDIT_SCHEMA_VERSION}. Absent on payloads from 3.5.0 and earlier. */
  schemaVersion?: number;
  /**
   * How this audit was measured.
   *
   * Without it, a score is not comparable to another score. The CLI measures
   * Core Web Vitals by default and the desktop app does not, both write to the
   * same history, and `compare --fail-on-regression` could therefore fail a
   * build whose only change was which surface produced the baseline.
   *
   * Optional because audits stored before 3.6.0 do not carry it.
   */
  run?: AuditRunOptions;
  /** The numbers measured on each audited page, in crawl order. Absent on a stored audit and before schema 10. */
  pageMetrics?: PageMetrics[];
  /** URL that was audited */
  url: string;
  /** Overall score (0-100), after any {@link AuditResult.scoreCap} */
  overallScore: number;
  /**
   * Present when a page-level condition held `overallScore` below the
   * weighted average of the categories. Records the average and every cap
   * that lowered it, so no surface shows a capped score unexplained.
   *
   * A crawl is capped only by its start page, and only when search engines
   * cannot index it. Absent on stored audits, which do not persist it yet.
   */
  scoreCap?: {
    /** The weighted category average the caps overrode */
    uncappedScore: number;
    /** The caps below that average, lowest ceiling first */
    caps: ScoreCap[];
  };
  /**
   * Caps a staging audit waived: the noindex and robots.txt conditions that
   * would hold the score down in production. A reminder of what to lift at
   * launch; `overallScore` does not reflect them.
   */
  waivedCaps?: ScoreCap[];
  /** Results grouped by category */
  categoryResults: CategoryResult[];
  /** Timestamp of when the audit was performed */
  timestamp: string;
  /** Number of pages crawled (if crawl mode enabled) */
  crawledPages: number;
  /**
   * The pages covered and the shape of `categoryResults`.
   *
   * Optional: audits stored before 3.6.0 do not carry it, and a reader that
   * lacks it must not assume per-page detail.
   */
  coverage?: AuditCoverage;
  /**
   * Page-level signals for the report's previews and outline.
   *
   * Optional: crawl runs cover many pages and have no single page to snapshot,
   * and a stored audit predating this field has none.
   */
  page?: PageSnapshot;
  /** How the run ended; see {@link CompletionState} */
  completionState?: CompletionState;
  /**
   * The CI verdict for this run: the score threshold, every `fail_ci` rule
   * that failed or could not be evaluated, and the exit code. Set by the
   * commands that exit on it (`audit`, `analyze`).
   */
  gate?: AuditGate;
  /**
   * Things the run did that a caller should know about but that are not
   * findings, such as a clamped argument. Also printed to stderr.
   */
  warnings?: string[];
  /**
   * Run-level data beyond the per-rule results, kept with a stored audit:
   * the `[rules.override]` marks, and the crawl-wide sections later steps
   * add. Null on an audit whose stored extras could not be read.
   */
  extras?: AuditExtras | null;
}

/**
 * An audit read back from storage. A crawl that was cut short before its first
 * page is stored too, so `--resume` can go on with it: no page was audited,
 * and there is no score to give.
 */
export type StoredAuditResult = Omit<AuditResult, 'overallScore'> & {
  /** null when no page was audited */
  overallScore: number | null;
  /** Set when no page was audited */
  noPages?: true;
};

/** Whether a stored audit has a score: true for every audit of at least one page */
export function hasScore(result: StoredAuditResult): result is AuditResult {
  return result.overallScore !== null;
}

/**
 * Run-level data stored with an audit. Each section is optional; an audit
 * stored before a section existed simply lacks it.
 */
export interface AuditExtras {
  /** `[rules.override]` marks by rule id, so a stored audit shows them */
  overrides?: Record<string, RuleOverrideMark>;
  /** Broken external link targets with the pages that link to each */
  externalLinks?: ExternalLinksExtras;
  /** Internal Link Score, 0 to 100, by normalised page URL (crawls only) */
  linkScores?: Record<string, number>;
  /** The ten best-linked pages and the ten weakest indexable ones */
  linkScoreSummary?: LinkScoreSummary;
  /** Results of `[[custom.search]]` and `[[custom.extract]]` */
  custom?: CustomResults;
  /** What the render downloaded: totals, per-page totals and flagged files (render runs only) */
  resources?: StoredResources;
  /** A section that exceeded its size cap, replaced by this marker */
  [section: string]: unknown;
}

/**
 * CLI options from command line arguments
 */
export interface CLIOptions {
  /** URL to audit */
  url: string;
  /** Categories to include (empty = all) */
  categories: string[];
  /** Output as JSON */
  json: boolean;
  /** Enable crawling mode */
  crawl: boolean;
  /** Maximum pages to crawl */
  maxPages: number;
  /** Concurrent requests */
  concurrency: number;
  /** Request timeout in milliseconds */
  timeout: number;
}

/**
 * Result of a crawl operation
 */
export interface CrawlResult {
  /** URLs that were crawled */
  urls: string[];
  /** Audit results for each page */
  pageResults: AuditResult[];
}
