/**
 * The sitemaps a site declares, as read, and what could not be read.
 */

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
  /**
   * Set when every entry carries this extension: an image, news or video
   * sitemap, which names pages another sitemap lists already
   */
  media?: 'image' | 'news' | 'video';
  /** Its XML ends before the root element is closed */
  cutOff?: true;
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
  | { kind: 'fetch-failed'; url: string; status?: number; /** It arrived, a gzip file that does not unpack */ damaged?: true; /** A sitemap index names it */ fromIndex?: true }
  /** Fetched, but neither a urlset nor a sitemap index */
  | { kind: 'invalid'; url: string; /** A web page */ html?: true; /** A sitemap index that another index lists */ nested?: true }
  /** An RSS or Atom feed: search engines take one for a sitemap, and the audit does not read it */
  | { kind: 'feed'; url: string }
  /** More than 50,000 URLs: the rest were dropped */
  | { kind: 'truncated'; limit: number }
  /** Declared but never read, because a limit was reached first */
  | { kind: 'unread'; url: string };
