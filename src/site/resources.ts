import type { AssetInfo, ResourceLedger } from '../types.js';

/**
 * Facts about the files a render downloaded, shared by the rules that judge
 * them and by the summary stored with an audit, so a file the summary flags
 * is the file a rule reported.
 */

/** Files a site serves that rarely change between deploys */
export const STATIC_TYPES = new Set(['stylesheet', 'script', 'image', 'font']);

/** A static file should be reusable from cache for at least an hour */
export const MIN_CACHE_LIFETIME_SECONDS = 3600;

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

/** Whether the response was sent with a content encoding */
export function isCompressed(asset: AssetInfo): boolean {
  return /gzip|br|deflate|zstd/i.test(asset.headers['content-encoding'] || '');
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

/**
 * How long, in seconds, a browser may reuse the response from its cache
 * without asking the server again (RFC 9111 §4.2.1): `max-age` when present
 * (it overrides `Expires`, §5.3), else `Expires` minus `Date` (or minus `now`
 * when the response carried no `Date`). `no-store` and `no-cache` give 0, an
 * `Expires` that is not a date gives 0 (§5.3: already expired), and -1 means
 * no lifetime was stated at all.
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
  const expiresAt = Date.parse(expires);
  if (Number.isNaN(expiresAt)) return 0;
  const dateAt = asset.headers['date'] ? Date.parse(asset.headers['date']) : NaN;
  const base = Number.isNaN(dateAt) ? now : dateAt;
  return Math.max(0, Math.floor((expiresAt - base) / 1000));
}

/** Whether the response may only be stored by the browser, not by a CDN or proxy (RFC 9111 §5.2.2.7) */
export function isPrivateCache(asset: AssetInfo): boolean {
  return hasDirective(asset.headers['cache-control'] ?? '', 'private');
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
