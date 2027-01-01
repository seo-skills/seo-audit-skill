/**
 * What a crawl knows about the whole site: its URLs, how they were found, what
 * each answered.
 */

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
  /** Clicks from the entry URL along followed links and redirects, by normalised URL; a URL none of them leads to has none */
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
   * Where the canonicals that name another address lead, by the canonical's
   * key: the key its redirects end at, or its own when it answered without
   * one. Only for those the run learned the answer of (`askCanonicalTargets`);
   * read it through `canonicalLanding` in `site/redirect-aliases.ts`.
   */
  canonicalEnds?: ReadonlyMap<string, string>;
  /**
   * What the last address of that way answered, by the same key: an error, or
   * no answer and why. Absent where the crawl has a record of the page it ends
   * at, and where the host kept refusing. Read it through `isLostTarget` in
   * `site/canonical-target.ts`.
   */
  canonicalAnswers?: ReadonlyMap<string, UrlObservation>;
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
   * checked once for its first response, keyed by the URL as asked: as listed,
   * and under the crawl's scheme when the sitemap writes the other one. Status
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
  /**
   * The site's own static files that do not exist and that most rendered pages
   * ask for, by the host of the pages. Absent when there are none.
   */
  missingFiles?: ReadonlyMap<string, MissingFiles>;
}

/** Files missing on most of one host's rendered pages */
export interface MissingFiles {
  /** Pages of the host the crawl rendered */
  renderedPages: number;
  /** Each file's URL, with how many of those pages asked for it */
  pagesByUrl: ReadonlyMap<string, number>;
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
   * The address the crawl asked for, where the page's key is another one: a key
   * has no trailing slash, and a server may answer `/de/` and not `/de`. A
   * finding names a page by `addressOf` (`site/groups.ts`), never by its key.
   */
  address?: string;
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
  /** Every schema.org type in the page's structured data, nested ones too, as `Product, Offer`; empty when it has none */
  schemaTypes?: string;
  /** The hreflang codes the page names in its HTML or `Link` header, as `de, en-gb`; empty when it names none */
  hreflangCodes?: string;
  /** The day the page itself says it was last changed (`2026-05-01`); empty when it says none */
  modifiedOn?: string;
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
  /** The same without the text of `<pre>`, on a page with code samples that says enough beside them */
  proseShingles?: Uint32Array;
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
  /**
   * Bot protection answered this crawl in the site's place (`isBotProtection`):
   * the status and the directives are of the page it sent, not of the site's.
   */
  botProtected?: boolean;
  /** The URL answered with a file (JSON, a feed, an image), not an HTML page */
  notHtml?: boolean;
  /**
   * On a page for legal texts, those it neither holds nor links, by the words of
   * eight languages. Absent on any other page, and where that is not known: a
   * script or a frame writes the page, it says next to nothing, or it is in
   * another language.
   */
  lacksLegalTexts?: readonly LegalText[];
}

/** The two texts a site may keep on one page for all that is legal */
export type LegalText = 'privacy' | 'terms';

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

/** The Link Scores a report lists (`src/site/link-score.ts`) */
export interface LinkScoreSummary {
  pages: number;
  top: Array<{ url: string; score: number }>;
  /** The lowest-scoring pages a search engine would index */
  lowestIndexable: Array<{ url: string; score: number }>;
}
