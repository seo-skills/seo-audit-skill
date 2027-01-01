/**
 * `AuditContext`: everything a rule can read about the page it judges.
 */
import type { CheerioAPI } from 'cheerio';
import type { AssetInfo, CodeCoverage, CookieInfo, CoreWebVitals, RenderDiagnostics, RenderProblem, ResourceLedger } from './render.js';
import type { FileCheck, PageFile } from './files.js';
import type { ExternalLinkCheck, ImageCheck } from './link-checks.js';
import type { RobotsSnapshot, RobotsTxtOutcome } from './robots.js';
import type { TlsReading, UrlRequester } from './url-requests.js';
import type {
  LinkInfo,
  ImageInfo,
  InvalidLinkInfo,
  SpecialLinkInfo,
  FigureInfo,
  InlineSvgInfo,
  PictureElementInfo,
  PageEncoding,
} from './page-elements.js';
import type { SitemapEntry, SitemapDocument, SitemapGap } from './sitemap.js';
import type { RedirectChainEntry, SiteContext } from './site.js';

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
  /**
   * The same for a second plain request, made when the crawl was over and
   * nothing else was under way. Only a page that came out slow gets one, and
   * not every one of those (`audit/slow-pages.ts`).
   */
  responseTimeAgain?: number;
  /** The page came out slow and was not timed again, while others that were show that the audit's own network was slow */
  responseTimeUnconfirmed?: true;
  /** Core Web Vitals metrics (if available) */
  cwv: CoreWebVitals;
  /** Links found on the page */
  links: LinkInfo[];
  /** Images found on the page */
  images: ImageInfo[];
  /**
   * The scripts and stylesheets the HTML names. Read a page's files through
   * `pageFiles()` (`site/page-files.ts`), which adds its images and what a
   * browser loaded. Absent on a context assembled by hand.
   */
  files?: PageFile[];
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
  /** Bytes of the page's body as they arrived, compressed when the server compressed it; absent for a stored or replayed page */
  receivedBytes?: number;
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
  /** The address the browser ended on, and the status it was answered with; absent when the renderer does not tell */
  renderedUrl?: string;
  renderedStatus?: number;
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
  urls?: UrlRequester;

  /** Every external link of the run, checked once each before rules run */
  externalLinks?: ExternalLinkCheck;

  /** Every image of the run, asked once each before rules run */
  imageCheck?: ImageCheck;

  /**
   * Every image, script and stylesheet of the run with what came of it, by the
   * address a page asks for. Absent when no rule that reads it runs.
   */
  fileCheck?: FileCheck;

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
