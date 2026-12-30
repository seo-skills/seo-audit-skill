import { hasContentHash } from './content-hash.js';
import type { AssetInfo, ResourceFlag, ResourceLedger, ResourceTypeTotals, StoredFlaggedResource, StoredPageResources, StoredResources } from '../types.js';

/**
 * Facts about the files a render downloaded, shared by the rules that judge
 * them and by the summary stored with an audit, so a file the summary flags
 * is the file a rule reported.
 */

/** Files a site serves that rarely change between deploys */
export const STATIC_TYPES = new Set(['stylesheet', 'script', 'image', 'font']);

/**
 * Files whose cache lifetime is judged: the static files, plus audio and
 * video. Chrome's cache insight covers fonts, images, media, scripts and
 * stylesheets (Chrome DevTools, `front_end/models/trace/insights/Cache.ts`).
 */
export const CACHEABLE_TYPES = new Set([...STATIC_TYPES, 'media']);

/**
 * A static file should be reusable from cache for at least 30 days. Chrome
 * for Developers, "Use efficient cache lifetimes"
 * (https://developer.chrome.com/docs/performance/insights/cache): "All
 * cacheable subresource requests should have a cache lifetime of at least
 * 30 days (2592000 seconds)." web.dev ("Prevent unnecessary network requests
 * with the HTTP Cache", https://web.dev/articles/http-cache) and MDN ("HTTP
 * caching") go further for versioned files: `max-age=31536000`, a year.
 */
export const MIN_CACHE_LIFETIME_SECONDS = 30 * 24 * 60 * 60;

/** Text files smaller than this gain little from compression */
export const MIN_COMPRESSIBLE_BYTES = 2048;

/**
 * Googlebot crawls the first 2 MB of a supported file type, and each CSS and
 * JavaScript file the HTML references is fetched separately under the same
 * limit, applied to the uncompressed data (Google Search Central, "Googlebot",
 * https://developers.google.com/search/docs/crawling-indexing/googlebot,
 * re-checked 2026-12-08; image and video crawlers may have other limits).
 * Read as 2 × 1024 × 1024 bytes.
 */
export const GOOGLEBOT_FILE_LIMIT_BYTES = 2 * 1024 * 1024;

/** File types the 2 MB limit applies to: the ones Googlebot itself fetches to render */
export const GOOGLEBOT_LIMITED_TYPES = new Set(['document', 'stylesheet', 'script']);

/**
 * Whether a file is text and so worth compressing: stylesheets and scripts by
 * type, and anything served with a text-like content type (JSON, XML, SVG).
 */
export function isTextAsset(asset: AssetInfo): boolean {
  if (asset.resourceType === 'stylesheet' || asset.resourceType === 'script') return true;
  const contentType = asset.headers['content-type'] || '';
  return contentType.startsWith('text/') || /javascript|json|xml|svg/.test(contentType);
}

/**
 * Whether the render's network count saw the file. Chrome runs a frame from
 * another site, and a web worker, as targets of their own, which the
 * page's DevTools session does not see: their files reach the asset list,
 * which Playwright fills, with headers but no transfer size and no
 * protocol, and they are not in the ledger's totals.
 */
export function seenByLedger(asset: AssetInfo): boolean {
  return asset.transferBytes !== undefined || asset.protocol !== undefined;
}

/**
 * Whether a server sent the file. A `blob:` URL is memory a script filled, a
 * `data:` URL is the file itself, and `chrome-extension://` is a part of the
 * browser, such as its PDF viewer: none has headers a site could set.
 */
export function fromNetwork(asset: AssetInfo): boolean {
  return /^https?:/i.test(asset.url);
}

/**
 * Whether the response was sent with a content encoding. `dcb` and `dcz` are
 * Brotli and Zstandard against a dictionary the browser already holds
 * (RFC 9842), which Chrome is sent for a file after the first of a set.
 *
 * The bytes count is evidence too, for a row that reached the list without the
 * header: a body sent as it is takes at least its own size to transfer. Read
 * only when a body was received. Of a file the browser had in its cache it
 * receives nothing, or the headers of a 304, and what a cached copy says of its
 * encoding is what the server said: there the header alone decides.
 */
export function isCompressed(asset: AssetInfo): boolean {
  if (/gzip|br|deflate|zstd|dcb|dcz/i.test(asset.headers['content-encoding'] || '')) return true;
  const { transferBytes, decodedBytes } = asset;
  return transferBytes !== undefined && decodedBytes !== undefined && transferBytes > MAX_HEADER_ONLY_BYTES && transferBytes < decodedBytes;
}

/** A response of no more bytes than this may be headers alone, as the answer that a cached copy is still good (304) */
const MAX_HEADER_ONLY_BYTES = 2048;

/** Whether a server delivered a text file as it is, however small: what perf-asset-compression judges by its size */
export function isUncompressedText(asset: AssetInfo): boolean {
  return isSuccess(asset) && fromNetwork(asset) && isTextAsset(asset) && !isCompressed(asset);
}

/**
 * The file's size after decoding: the browser's count when it reported one,
 * else `content-length` of a response sent without content encoding (where
 * the two are the same). Null when neither is known.
 */
export function decodedSize(asset: AssetInfo): number | null {
  if (asset.decodedBytes !== undefined) return asset.decodedBytes;
  if (isCompressed(asset)) return null;
  const raw = asset.headers['content-length'];
  if (!raw) return null;
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

function hasDirective(cacheControl: string, name: string): boolean {
  return new RegExp(`(?:^|,)\\s*${name}\\s*(?:[=,]|$)`, 'i').test(cacheControl);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Read an HTTP-date (RFC 9110 §5.6.7): `Sun, 06 Nov 1994 08:49:37 GMT`, or
 * one of the two older forms a recipient must still accept,
 * `Sunday, 06-Nov-94 08:49:37 GMT` and `Sun Nov  6 08:49:37 1994`. Names may
 * be in any case and the day may have one digit, as some servers send them.
 * Anything else, such as `0`, `-1` or `3600`, is not a date.
 *
 * @param value - The header value
 * @param now - For the older form's two-digit year: one more than 50 years
 *   ahead is read as the last century (RFC 9110 §5.6.7)
 * @returns Milliseconds since the epoch, or null when the value is not an HTTP-date
 */
export function parseHttpDate(value: string, now: number = Date.now()): number | null {
  const text = value.trim();
  let day: string, month: string, year: number, time: string;
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^[a-z]{3}, (\d{1,2}) ([a-z]{3}) (\d{4}) (\d{2}:\d{2}:\d{2}) GMT$/i))) {
    [, day, month, , time] = m;
    year = parseInt(m[3], 10);
  } else if ((m = text.match(/^[a-z]{6,9}, (\d{1,2})-([a-z]{3})-(\d{2}) (\d{2}:\d{2}:\d{2}) GMT$/i))) {
    [, day, month, , time] = m;
    const thisYear = new Date(now).getUTCFullYear();
    year = Math.floor(thisYear / 100) * 100 + parseInt(m[3], 10);
    if (year > thisYear + 50) year -= 100;
  } else if ((m = text.match(/^[a-z]{3} ([a-z]{3}) {1,2}(\d{1,2}) (\d{2}:\d{2}:\d{2}) (\d{4})$/i))) {
    [, month, day, time] = m;
    year = parseInt(m[4], 10);
  } else {
    return null;
  }

  const monthIndex = MONTHS.indexOf(month.toLowerCase());
  const dayOfMonth = parseInt(day, 10);
  const [hour, minute, second] = time.split(':').map((n) => parseInt(n, 10));
  if (monthIndex < 0 || hour > 23 || minute > 59 || second > 60) return null;
  // A leap second is read as the second before it
  const at = Date.UTC(year, monthIndex, dayOfMonth, hour, minute, Math.min(second, 59));
  // No 31 February: the day must survive the round trip
  return new Date(at).getUTCDate() === dayOfMonth ? at : null;
}

/**
 * How long, in seconds, a browser may reuse the response from its cache
 * without asking the server again (RFC 9111 §4.2.1): `max-age` when present
 * (it overrides `Expires`, §5.3), else `Expires` minus `Date` (or minus `now`
 * when the response carried no valid `Date`). `no-store` and `no-cache` give
 * 0, an `Expires` that is not an HTTP-date gives 0 (§5.3: already expired),
 * and -1 means no lifetime was stated at all.
 *
 * @param asset - The response's kept headers
 * @param now - When the render ran, for an `Expires` without a `Date`
 */
export function cacheLifetimeSeconds(asset: AssetInfo, now: number = Date.now()): number {
  const cacheControl = asset.headers['cache-control'] ?? '';
  if (hasDirective(cacheControl, 'no-store') || hasDirective(cacheControl, 'no-cache')) return 0;
  const maxAge = cacheControl.match(/(?:^|,)\s*max-age\s*=\s*"?(\d+)"?/i);
  if (maxAge) return parseInt(maxAge[1], 10);
  const expires = asset.headers['expires'];
  if (expires === undefined) return -1;
  const expiresAt = parseHttpDate(expires, now);
  if (expiresAt === null) return 0;
  const dateAt = asset.headers['date'] ? parseHttpDate(asset.headers['date'], now) : null;
  return Math.max(0, Math.floor((expiresAt - (dateAt ?? now)) / 1000));
}

/**
 * Whether the response opts out of long caching on purpose, by `no-cache`,
 * `no-store`, `must-revalidate` or `private`. The Chrome page above exempts
 * responses whose headers "explicitly exclude it from caching (for example:
 * no-cache, must-revalidate, no-store)", and its code skips `private` too;
 * web.dev recommends `no-cache` for files that must be revalidated before
 * every use. Such a file is a choice, not a missing lifetime.
 *
 * Asking on every use is no choice for a file named by a hash of its content:
 * the answer is always that nothing changed, because a changed file has
 * another name. `no-cache` and `must-revalidate` do not take such a file out.
 * `no-store` and `private` say who may keep it, which a name cannot answer.
 */
export function optsOutOfLongCaching(asset: AssetInfo): boolean {
  const cacheControl = asset.headers['cache-control'] ?? '';
  if (['no-store', 'private'].some((name) => hasDirective(cacheControl, name))) return true;
  return revalidatesEveryUse(asset) && !hasContentHash(asset.url);
}

/** Whether the response says `no-cache` or `must-revalidate` */
export function revalidatesEveryUse(asset: AssetInfo): boolean {
  const cacheControl = asset.headers['cache-control'] ?? '';
  return ['no-cache', 'must-revalidate'].some((name) => hasDirective(cacheControl, name));
}

/**
 * Whether a successful static or media file can be reused from cache for
 * less than 30 days without saying it means to: what perf-asset-cache-policy
 * reports.
 */
export function hasShortCacheLifetime(asset: AssetInfo, now?: number): boolean {
  return (
    isSuccess(asset) &&
    fromNetwork(asset) &&
    CACHEABLE_TYPES.has(asset.resourceType) &&
    !optsOutOfLongCaching(asset) &&
    cacheLifetimeSeconds(asset, now) < MIN_CACHE_LIFETIME_SECONDS
  );
}

/**
 * Whether a CDN or proxy is told not to keep the response although the
 * browser may: `Cache-Control: private` in its plain form (RFC 9111
 * §5.2.2.7). The qualified form (`private="Set-Cookie"`) keeps only the
 * named fields out of shared caches, and with `no-store` nobody may keep
 * the response at all, a deliberate choice (see `optsOutOfLongCaching`).
 */
export function isPrivateCache(asset: AssetInfo): boolean {
  const cacheControl = asset.headers['cache-control'] ?? '';
  return /(?:^|,)\s*private\s*(?:,|$)/i.test(cacheControl) && !hasDirective(cacheControl, 'no-store');
}

/** A Google tag container or tag asked for by its ID: `?id=GTM-MW3R8V` */
const GOOGLE_TAG_ID = /[?&]id=(?:GTM|GT|G|AW|DC)-[A-Z0-9]+(?:[&#]|$)/i;

/**
 * Where the page's requests for a Google tag went: with a server-side
 * container, an origin of the site, and the folder on it when the tag comes
 * through a path of the site's own address (`https://shop.test/metrics/`).
 *
 * @param loader - The `src` of a script the page calls its tag loader, whose address may hold no ID
 */
export function tagServerOrigins(assets: AssetInfo[], loader?: string, pageUrl?: string): ReadonlySet<string> {
  const urls = assets.filter((a) => a.resourceType === 'script' && GOOGLE_TAG_ID.test(a.url)).map((a) => a.url);
  const places = new Set(urls.map(originOf));
  if (loader !== undefined && URL.canParse(loader, pageUrl)) urls.push(new URL(loader, pageUrl).href);
  for (const url of urls) {
    if (!URL.canParse(url)) continue;
    const folder = new URL(url).pathname.replace(/[^/]*$/, '');
    if (folder !== '/') places.add(originOf(url) + folder);
  }
  return places;
}

/**
 * A script a tag server writes for each request, not a file: one asked for by
 * a Google tag's ID, or one without a file name on a host of its own that
 * or in a folder that serves such tags. Google sends them `private` from its own hosts too.
 */
function isGeneratedTag(pageUrl: string, asset: AssetInfo, tagServers?: ReadonlySet<string>): boolean {
  if (asset.resourceType !== 'script') return false;
  if (GOOGLE_TAG_ID.test(asset.url)) return true;
  const [path] = asset.url.split(/[?#]/) as [string];
  if (/\.[a-z0-9]{2,5}$/i.test(path)) return false;
  const origin = originOf(asset.url);
  if (origin !== originOf(pageUrl) && tagServers?.has(origin) === true) return true;
  return [...(tagServers ?? [])].some((place) => place.endsWith('/') && path.startsWith(place));
}

/**
 * The page's own static files a shared cache may not keep, as
 * perf-private-static-cache reports them. Other sites' files (a tracking
 * pixel, an embed) are left out: the site cannot change their headers. So are
 * Google tags the site's own server-side container writes per request.
 *
 * @param pageUrl - The audited page
 * @param asset - One of its rows
 * @param tagServers - `tagServerOrigins` of all its rows
 */
export function isOwnPrivateStaticFile(pageUrl: string, asset: AssetInfo, tagServers?: ReadonlySet<string>): boolean {
  return (
    STATIC_TYPES.has(asset.resourceType) &&
    isSuccess(asset) &&
    sameSite(asset.url, pageUrl) &&
    isPrivateCache(asset) &&
    !isGeneratedTag(pageUrl, asset, tagServers)
  );
}

/**
 * The registrable part of a hostname, approximately: the last two labels, or
 * the last three under a country code second level such as `co.uk`.
 */
function siteOfHost(hostname: string): string {
  const labels = hostname.toLowerCase().split('.');
  const n = labels.length;
  const underCountry = n > 2 && labels[n - 1].length === 2 && /^(co|com|ac|gov|org|net|edu)$/.test(labels[n - 2]);
  return labels.slice(underCountry ? -3 : -2).join('.');
}

/** Whether two URLs belong to the same site (scheme ignored), approximately */
export function sameSite(a: string, b: string): boolean {
  try {
    return siteOfHost(new URL(a).hostname) === siteOfHost(new URL(b).hostname);
  } catch {
    return false;
  }
}

/**
 * An origin serving this many of the page's own static files over HTTP/1.x
 * is worth moving to HTTP/2 or HTTP/3, which carry them all on one
 * connection. The count, and leaving out localhost and other sites' files,
 * follow Chrome DevTools' "Modern HTTP" performance insight
 * (devtools-frontend, front_end/models/trace/insights/ModernHTTP.ts).
 */
export const MIN_HTTP1_FILES_PER_ORIGIN = 6;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isHttp1(protocol: string | undefined): boolean {
  return protocol === 'http/1.1' || protocol === 'http/1.0';
}

/** The page's own static files whose protocol the render reported */
export function ownStaticFiles(pageUrl: string, assets: AssetInfo[]): AssetInfo[] {
  return assets.filter((a) => STATIC_TYPES.has(a.resourceType) && a.protocol !== undefined && sameSite(a.url, pageUrl));
}

/**
 * The origins `perf-http2` reports: each serves the page
 * `MIN_HTTP1_FILES_PER_ORIGIN` or more of its own static files over HTTP/1.x
 * and is not a local host. Mapped to how many files each served.
 *
 * @param pageUrl - The audited page, to tell its own files from other sites'
 * @param assets - The page's rows
 */
export function slowHttp1Origins(pageUrl: string, assets: AssetInfo[]): Map<string, number> {
  const byOrigin = new Map<string, number>();
  for (const asset of ownStaticFiles(pageUrl, assets)) {
    if (!isHttp1(asset.protocol)) continue;
    const url = new URL(asset.url);
    if (LOCAL_HOSTS.has(url.hostname)) continue;
    byOrigin.set(url.origin, (byOrigin.get(url.origin) ?? 0) + 1);
  }
  for (const [origin, count] of byOrigin) {
    if (count < MIN_HTTP1_FILES_PER_ORIGIN) byOrigin.delete(origin);
  }
  return byOrigin;
}

/**
 * What a rule reading the ledger's rows says about the rows past the cap:
 * they were counted, not inspected, so a pass covers only the rest.
 *
 * @param ledger - The page's ledger, when the render reported one
 * @returns A message suffix and a details field, both empty when nothing was left out
 */
export function uninspectedRows(ledger: ResourceLedger | undefined): {
  suffix: string;
  details: { rowsNotInspected?: number };
} {
  if (!ledger || ledger.droppedRows === 0) return { suffix: '', details: {} };
  return {
    suffix: ` among the first ${ledger.rows} resources (${ledger.droppedRows} more were counted, not inspected)`,
    details: { rowsNotInspected: ledger.droppedRows },
  };
}

// --- The stored summary -------------------------------------------------

/** URLs in the stored summary are cut to this many characters */
export const STORED_URL_CHARS = 512;

/** The stored summary stays under this many bytes of JSON, inside the 1 MiB extras section cap */
export const RESOURCE_SUMMARY_BUDGET_BYTES = 900_000;

/** A 2xx response: a file was delivered, not a redirect hop or an error page */
export function isSuccess(asset: AssetInfo): boolean {
  return asset.statusCode >= 200 && asset.statusCode < 300;
}

/** The page a file was loaded by, for the flags that depend on it */
export interface FlagPage {
  url: string;
  /** The page's origins `perf-http2` reports (`slowHttp1Origins`) */
  slowOrigins?: ReadonlySet<string>;
  /** Its `tagServerOrigins` */
  tagServers?: ReadonlySet<string>;
}

/**
 * What the resource rules would report about one file.
 *
 * @param asset - One row of the page's ledger
 * @param page - The page that loaded it
 * @param now - When the render ran
 */
export function resourceFlags(asset: AssetInfo, page: FlagPage, now?: number): ResourceFlag[] {
  const flags: ResourceFlag[] = [];
  if (asset.statusCode >= 400) flags.push('error-status');
  // As the redirect rules report: a chain of two hops or more, or a loop
  if (asset.redirectLoop || asset.redirectChain.length >= 2) flags.push('redirected');
  const size = decodedSize(asset);
  if (isSuccess(asset)) {
    // As perf-download-weight judges: delivered files the network count saw
    if (GOOGLEBOT_LIMITED_TYPES.has(asset.resourceType) && seenByLedger(asset) && size !== null && size > GOOGLEBOT_FILE_LIMIT_BYTES) {
      flags.push('over-2mb');
    }
    if (isUncompressedText(asset) && size !== null && size > MIN_COMPRESSIBLE_BYTES) {
      flags.push('uncompressed');
    }
    if (hasShortCacheLifetime(asset, now)) flags.push('short-cache');
  }
  if (isOwnPrivateStaticFile(page.url, asset, page.tagServers)) flags.push('private-cache');
  // One of the files perf-http2 counted against an origin it reports
  if (STATIC_TYPES.has(asset.resourceType) && isHttp1(asset.protocol) && page.slowOrigins?.has(originOf(asset.url))) flags.push('http1');
  return flags;
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

/** One page's render, as the summary reads it */
export interface ResourcePage {
  url: string;
  ledger?: ResourceLedger;
  assets?: AssetInfo[];
}

function cut(url: string): string {
  return url.length > STORED_URL_CHARS ? url.slice(0, STORED_URL_CHARS) : url;
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function addTotals(into: ResourceTypeTotals, from: ResourceTypeTotals): void {
  into.requests += from.requests;
  into.transferBytes += from.transferBytes;
  into.decodedBytes += from.decodedBytes;
}

/**
 * Build the stored summary of every page's ledger, within a byte budget.
 *
 * Flagged files are collected by URL so a stylesheet every page loads is one
 * entry; once the budget is spent, files not yet listed are only counted, so
 * memory stays bounded however many pages the crawl had.
 *
 * @param pages - Each audited page with its render's ledger and rows
 * @param options.budgetBytes - Serialized size the summary must stay under
 * @param options.now - When the run started, for cache lifetimes
 * @returns The summary, or undefined when no page reported a ledger
 */
export function summarizeResources(
  pages: Iterable<ResourcePage>,
  options: { budgetBytes?: number; now?: number } = {}
): StoredResources | undefined {
  const budgetBytes = options.budgetBytes ?? RESOURCE_SUMMARY_BUDGET_BYTES;
  const measured = [...pages].filter((page): page is ResourcePage & { ledger: ResourceLedger } => page.ledger !== undefined);
  if (measured.length === 0) return undefined;

  const summary: StoredResources = {
    pages: measured.length,
    totals: { requests: 0, transferBytes: 0, decodedBytes: 0 },
    byType: {},
    failedRequests: 0,
    pageTotals: [],
    flagged: [],
    dropped: { pageTotals: 0, flagged: 0 },
    budgetBytes,
  };
  for (const { ledger } of measured) {
    addTotals(summary.totals, ledger.totals);
    summary.failedRequests += ledger.failedRequests;
    for (const [type, totals] of Object.entries(ledger.byType)) {
      addTotals((summary.byType[type] ??= { requests: 0, transferBytes: 0, decodedBytes: 0 }), totals);
    }
  }

  // Room left once the fixed part is written; the drop counts are written as
  // the largest numbers they could be, so filling in the real ones never
  // pushes the summary over
  const reserve = jsonBytes({ pageTotals: measured.length, flagged: Number.MAX_SAFE_INTEGER });
  let used = jsonBytes(summary) + reserve;

  for (const page of measured) {
    const row: StoredPageResources = {
      url: cut(page.url),
      ...page.ledger.totals,
      failedRequests: page.ledger.failedRequests,
      droppedRows: page.ledger.droppedRows,
    };
    const size = jsonBytes(row) + 1;
    if (used + size > budgetBytes) {
      summary.dropped.pageTotals++;
      continue;
    }
    summary.pageTotals.push(row);
    used += size;
  }

  // Each file is judged once: its stored entry, or null when it has no flag
  // or did not fit, so a file many pages load is counted once either way
  const byUrl = new Map<string, StoredFlaggedResource | null>();
  for (const page of measured) {
    // Judged per page, as perf-http2 judges it; a file many pages load takes
    // the verdict of the first page that loaded it
    const slowOrigins = new Set(slowHttp1Origins(page.url, page.assets ?? []).keys());
    const tagServers = tagServerOrigins(page.assets ?? []);
    // A page can list one file twice (a preload, then its use): count the page once
    const onThisPage = new Set<string>();
    for (const asset of page.assets ?? []) {
      if (onThisPage.has(asset.url)) continue;
      onThisPage.add(asset.url);
      const known = byUrl.get(asset.url);
      if (known) known.pages++;
      if (known !== undefined) continue;
      const flags = resourceFlags(asset, { url: page.url, slowOrigins, tagServers }, options.now);
      if (flags.length === 0) {
        byUrl.set(asset.url, null);
        continue;
      }
      const entry: StoredFlaggedResource = {
        url: cut(asset.url),
        type: asset.resourceType,
        status: asset.statusCode,
        ...(asset.transferBytes !== undefined && { transferBytes: asset.transferBytes }),
        ...(asset.decodedBytes !== undefined && { decodedBytes: asset.decodedBytes }),
        ...(asset.protocol && { protocol: asset.protocol }),
        flags,
        pages: 1,
        firstPage: cut(page.url),
      };
      // Page counts can grow after an entry is written: leave room for them
      const size = jsonBytes(entry) + 1 + String(measured.length).length;
      if (used + size > budgetBytes) {
        summary.dropped.flagged++;
        byUrl.set(asset.url, null);
        continue;
      }
      byUrl.set(asset.url, entry);
      summary.flagged.push(entry);
      used += size;
    }
  }
  return summary;
}
