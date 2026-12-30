/**
 * URL Filter Module
 * Provides URL filtering with glob patterns and query parameter normalization
 */
import { withUpperCaseEscapes } from '../rules/url-text.js';

export interface UrlFilterOptions {
  /** Patterns for URLs to include (if empty, all URLs are included) */
  include: string[];
  /** Patterns for URLs to exclude */
  exclude: string[];
  /** Query parameter names to keep */
  allowQueryParams: string[];
  /** Query parameter prefixes to remove (e.g., 'utm_') */
  dropQueryPrefixes: string[];
}

/**
 * Convert a glob pattern to a regular expression
 * Supports:
 * - `*` matches any character except `/`
 * - `**` matches any character including `/`
 * - `?` matches a single character
 * - Literal characters are escaped
 */
function globToRegex(pattern: string): RegExp {
  // Escape special regex characters except our glob ones
  let regexStr = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&');

  // Handle ** first (must come before * handling)
  // Use a placeholder to avoid double-processing
  regexStr = regexStr.replace(/\*\*/g, '\x00GLOBSTAR\x00');

  // Handle single * (matches anything except /)
  regexStr = regexStr.replace(/\*/g, '[^/]*');

  // Handle ? (matches single character)
  regexStr = regexStr.replace(/\?/g, '.');

  // Replace the placeholder with the real globstar pattern
  regexStr = regexStr.replace(/\x00GLOBSTAR\x00/g, '.*');

  // Handle pattern ending with /** - should also match the base path
  // e.g., /admin/** should match both /admin and /admin/users
  if (pattern.endsWith('/**')) {
    // Pattern like /admin/** should match /admin, /admin/, /admin/anything
    const basePattern = regexStr.slice(0, -3); // Remove '.*' at the end
    regexStr = `${basePattern}(/.*)?`;
  }

  return new RegExp(`^${regexStr}$`);
}

/**
 * URL Filter class for controlling which URLs should be crawled
 */
export class UrlFilter {
  private includePatterns: RegExp[];
  private excludePatterns: RegExp[];
  private allowQueryParams: Set<string>;
  private dropQueryPrefixes: string[];

  constructor(options: Partial<UrlFilterOptions> = {}) {
    this.includePatterns = (options.include ?? []).map(globToRegex);
    this.excludePatterns = (options.exclude ?? []).map(globToRegex);
    this.allowQueryParams = new Set(options.allowQueryParams ?? []);
    this.dropQueryPrefixes = options.dropQueryPrefixes ?? ['utm_', 'gclid', 'fbclid', 'mc_', '_ga'];
  }

  /**
   * Check if a URL should be crawled based on include/exclude patterns
   * @param url - Full URL or pathname to check
   * @returns true if the URL should be crawled
   */
  shouldCrawl(url: string): boolean {
    let pathname: string;

    try {
      const urlObj = new URL(url);
      pathname = urlObj.pathname;
    } catch {
      // If not a valid URL, treat as pathname
      pathname = url.startsWith('/') ? url : `/${url}`;
    }

    // If include patterns exist, URL must match at least one
    if (this.includePatterns.length > 0) {
      const matchesInclude = this.includePatterns.some(pattern => pattern.test(pathname));
      if (!matchesInclude) {
        return false;
      }
    }

    // Check exclude patterns - if any match, don't crawl
    if (this.excludePatterns.length > 0) {
      const matchesExclude = this.excludePatterns.some(pattern => pattern.test(pathname));
      if (matchesExclude) {
        return false;
      }
    }

    return true;
  }

  /** Whether the page key leaves out a query parameter of this name */
  private dropsParam(name: string): boolean {
    // With an allow list, only the listed parameters stay
    if (this.allowQueryParams.size > 0) return !this.allowQueryParams.has(name);
    const lower = name.toLowerCase();
    return this.dropQueryPrefixes.some((prefix) => lower.startsWith(prefix.toLowerCase()));
  }

  /**
   * The URL a crawl requests for a link: the link as written, without its
   * fragment and without the query parameters the page key leaves out.
   *
   * Unlike {@link normalizeUrl}, a trailing slash stays and the rest of the
   * query is cut from the raw string, so the parameters keep their order and
   * encoding. A site that only links `/about/` is asked for `/about/`, not
   * for a form nobody linked.
   */
  requestForm(url: string): string {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return url;
    }
    parsed.hash = '';
    const href = parsed.href;
    const mark = href.indexOf('?');
    if (mark === -1) return href;
    const kept = href
      .slice(mark + 1)
      .split('&')
      .filter((pair) => pair !== '' && !this.dropsParam(queryName(pair)));
    return kept.length > 0 ? `${href.slice(0, mark)}?${kept.join('&')}` : href.slice(0, mark);
  }

  /**
   * Normalize a URL by removing unwanted query parameters
   * @param url - URL to normalize
   * @returns Normalized URL string
   */
  normalizeUrl(url: string): string {
    try {
      const urlObj = new URL(url);

      // Remove hash fragment
      urlObj.hash = '';

      // Process query parameters
      const paramsToDelete: string[] = [];

      urlObj.searchParams.forEach((_, key) => {
        if (this.dropsParam(key)) paramsToDelete.push(key);
      });

      // Delete the params after iteration
      for (const key of paramsToDelete) {
        urlObj.searchParams.delete(key);
      }

      // Sort remaining params for consistent normalization
      urlObj.searchParams.sort();

      // Get normalized href
      let normalized = urlObj.href;

      // Remove trailing slash (except for root). `/a//` is another address than
      // `/a/`, and cut to it the key would change when it is normalized again
      if (normalized.endsWith('/') && !normalized.endsWith('//') && urlObj.pathname !== '/') {
        normalized = normalized.slice(0, -1);
      }

      return normalized;
    } catch {
      return url;
    }
  }

  /**
   * Check if URL matches a specific pattern
   * @param url - URL or pathname to check
   * @param pattern - Glob pattern to match against
   * @returns true if URL matches the pattern
   */
  matchesPattern(url: string, pattern: string): boolean {
    let pathname: string;

    try {
      const urlObj = new URL(url);
      pathname = urlObj.pathname;
    } catch {
      pathname = url.startsWith('/') ? url : `/${url}`;
    }

    const regex = globToRegex(pattern);
    return regex.test(pathname);
  }
}

/** The decoded name of one `name=value` pair of a raw query string */
function queryName(pair: string): string {
  const raw = pair.split('=', 1)[0].replace(/\+/g, ' ');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** The URL fields of a page context; see `AuditContext` */
interface PageUrls {
  url: string;
  finalUrl?: string;
  baseUrl?: string;
}

/**
 * The URL that served the page, after redirects; the requested URL when no
 * redirect was recorded (a stored crawl, a context built by hand).
 *
 * Comparisons of a page with itself read this: whether a canonical, an
 * hreflang alternate or `og:url` names the page. A site that answers
 * `example.com` from `www.example.com` declares the `www.` form, and
 * comparing that with the requested URL reads a correct tag as wrong.
 */
export function finalUrlOf(context: PageUrls): string {
  return context.finalUrl ?? context.url;
}

/**
 * What relative references in the page's HTML resolve against: the final
 * URL with the document's `<base href>` applied.
 */
export function baseUrlOf(context: PageUrls): string {
  return context.baseUrl ?? finalUrlOf(context);
}

/**
 * Drop `user:password@` from a URL.
 *
 * Audits of staging sites behind basic auth pass credentials in the URL, and
 * pages can link to URLs that carry them. They are needed to fetch, never to
 * display or store: the database is readable by anything running as the
 * user, and reports are shared. The query string is kept: the site published
 * it in its own pages.
 */
export function stripUserinfo(url: string): string {
  try {
    const parsed = new URL(url);
    if (!parsed.username && !parsed.password) return url;
    parsed.username = '';
    parsed.password = '';
    return parsed.href;
  } catch {
    return url;
  }
}

/** Whether `url` parses with a user name or a password in it */
export function hasUserinfo(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.username !== '' || parsed.password !== '';
  } catch {
    return false;
  }
}

/** Schemes whose authority a backslash ends, as in the WHATWG URL parser */
const SPECIAL_SCHEMES = new Set(['http:', 'https:', 'ws:', 'wss:', 'ftp:', 'file:']);

/**
 * `scheme://` and the run after it that can belong to the authority: up to
 * the first `/`, `?`, `#`, whitespace, `"`, `<` or `>`, and never into the
 * next `scheme://`, so `https://a.example,https://u:p@b.example/` is two URLs.
 * The scheme is capped at 32 characters and may start inside a longer word,
 * so each position costs a bounded number of steps and the scan stays linear
 * on long text. There is no trailing `@` to backtrack to.
 */
const URL_AUTHORITY_IN_TEXT = /([a-z][a-z0-9+.-]{0,31}:)\/\/((?:(?![a-z][a-z0-9+.-]{0,31}:\/\/)[^\s/?#"<>])*)/gi;

/**
 * Remove the credential part of every absolute URL inside a piece of text:
 * a message, an error, a detail value. As a URL parser reads them, the
 * credentials are everything in the authority up to its LAST `@`, and for
 * the special schemes a backslash ends the authority (for any other scheme
 * it is an ordinary character). `mailto:` addresses have no `//` and are
 * left alone.
 */
export function redactUserinfo(text: string): string {
  if (!text.includes('@')) return text;
  return text.replace(URL_AUTHORITY_IN_TEXT, (match, scheme: string, rest: string) => {
    const cut = SPECIAL_SCHEMES.has(scheme.toLowerCase()) ? rest.indexOf('\\') : -1;
    const authority = cut === -1 ? rest : rest.slice(0, cut);
    const at = authority.lastIndexOf('@');
    return at === -1 ? match : `${scheme}//${rest.slice(at + 1)}`;
  });
}

/**
 * A copy of a JSON-like value with {@link redactUserinfo} applied to every
 * string in it, object keys included: arrays, plain and null-prototype
 * objects, Maps and Sets are walked, and a `URL` is copied without its user
 * name and password. Other class instances are left as they are. Values
 * that hold no credentials anywhere come back as they were.
 */
export function redactUserinfoDeep<T>(value: T): T {
  if (typeof value === 'string') return redactUserinfo(value) as T;
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map((item) => {
      const next = redactUserinfoDeep(item);
      if (next !== item) changed = true;
      return next;
    });
    return (changed ? out : value) as T;
  }
  if (value instanceof URL) {
    if (!value.username && !value.password) return value;
    const copy = new URL(value.href);
    copy.username = '';
    copy.password = '';
    return copy as T;
  }
  if (value instanceof Map) {
    let changed = false;
    const out = new Map();
    for (const [key, item] of value) {
      const nextKey = redactUserinfoDeep(key);
      const next = redactUserinfoDeep(item);
      if (nextKey !== key || next !== item) changed = true;
      out.set(nextKey, next);
    }
    return (changed ? out : value) as T;
  }
  if (value instanceof Set) {
    let changed = false;
    const out = new Set();
    for (const item of value) {
      const next = redactUserinfoDeep(item);
      if (next !== item) changed = true;
      out.add(next);
    }
    return (changed ? out : value) as T;
  }
  const proto = value && typeof value === 'object' ? Object.getPrototypeOf(value) : undefined;
  if (proto === Object.prototype || proto === null) {
    let changed = false;
    const out: Record<string, unknown> = proto === null ? Object.create(null) : {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      const nextKey = redactUserinfo(key);
      const next = redactUserinfoDeep(item);
      if (nextKey !== key || next !== item) changed = true;
      out[nextKey] = next;
    }
    return (changed ? out : value) as T;
  }
  return value;
}

/**
 * The filter of one crawl. `/%c3%bc` and `/%C3%BC` are one address (RFC 3986,
 * 2.1): the page is known by the spelling the crawl met first, so it is
 * requested once and keeps the key earlier audits stored it under.
 */
export class CrawlUrlFilter extends UrlFilter {
  private readonly firstSpelling = new Map<string, string>();

  override normalizeUrl(url: string): string {
    const key = super.normalizeUrl(url);
    if (!key.includes('%')) return key;
    const spelling = withUpperCaseEscapes(key);
    const first = this.firstSpelling.get(spelling);
    if (first === undefined) this.firstSpelling.set(spelling, key);
    return first ?? key;
  }
}

/**
 * Create a URL filter instance with options
 * @param options - Filter configuration
 * @returns UrlFilter instance
 */
export function createUrlFilter(options?: Partial<UrlFilterOptions>): UrlFilter {
  return new UrlFilter(options);
}

/**
 * Export globToRegex for testing
 */
export { globToRegex };
