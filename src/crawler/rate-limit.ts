/**
 * What a 429 or 503 asks for (`Retry-After`), and how a refusal is worded.
 */
import { MAX_RATE_LIMIT_RETRIES } from './crawl-limits.js';

/**
 * Milliseconds a `Retry-After` header asks for: seconds, or an HTTP date.
 *
 * @returns null when the header is absent or unreadable
 */
/**
 * Why a run stopped on a page that stayed rate-limited. A 429 is the site
 * asking for fewer requests; a 503 is the site saying it cannot answer now,
 * so it gets its own wording.
 */
export function rateLimitedMessage(host: string, status: number, lastRetryAfterS: number | null): string {
  const requests = MAX_RATE_LIMIT_RETRIES + 1;
  const wait = lastRetryAfterS !== null ? `; it last asked to wait ${lastRetryAfterS} s` : '';
  const what =
    status === 503
      ? `${host} answered 503 Service Unavailable to all ${requests} requests${wait}. The site may be down or shedding load.`
      : `${host} is limiting how fast SEOmator can request pages (HTTP ${status} to all ${requests} requests${wait}).`;
  return `${what} Nothing was saved.`;
}

export function parseRetryAfter(value: string | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed) * 1000);
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}
