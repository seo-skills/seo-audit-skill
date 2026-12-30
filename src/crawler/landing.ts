/**
 * Where a crawl starts when its start URL redirects, and whether the crawl
 * moves to that host.
 */
import { throwIfAborted, rethrowIfAborted } from '../shared/errors.js';
import { stripUserinfo } from './url-filter.js';
import { getUserAgent } from './user-agent.js';
import { netFetch } from '../net/fetch.js';
import { bareHost } from './scope.js';

/**
 * Where a crawl's start URL landed, and whether the crawl moved there.
 *
 * A start URL that redirects to the `www.` form of the same name (or back),
 * or from http to the https of the same host, is the same site: the crawl
 * follows it, and the internal links, robots.txt and Crawl-delay are the
 * landing origin's. Any other redirect leaves the crawl on the start URL's
 * host, with a warning, because no public-suffix list decides here which
 * other hosts belong to one site.
 */
export interface CrawlLanding {
  /** The start URL as requested */
  requested: string;
  /** Where its redirects ended */
  landed: string;
  /** The origin the crawl kept to */
  origin: string;
  /** The crawl moved to the landing origin */
  adopted: boolean;
  /** Said when the start URL redirected off the origin and the crawl did not follow */
  warning?: string;
}

/**
 * Whether a crawl that started at `requested` and landed on `landed` moves
 * to the landing origin: only between a name and its `www.` form, and from
 * http to https, never the other way and never to another port. A trailing
 * dot (`example.com.`, the fully qualified form) names the same host.
 */
export function adoptsLanding(requested: string, landed: string): boolean {
  let from: URL;
  let to: URL;
  try {
    from = new URL(requested);
    to = new URL(landed);
  } catch {
    return false;
  }
  if (from.origin === to.origin) return true;
  const upgrade = from.protocol === to.protocol || (from.protocol === 'http:' && to.protocol === 'https:');
  if (!upgrade || from.port !== to.port) return false;
  return bareHost(from.hostname) === bareHost(to.hostname);
}

/**
 * Settle where a crawl that starts at `requested` and lands on `landed` lives,
 * with the warning to give when the start URL redirected off its origin and
 * the crawl did not follow.
 */
export function crawlLanding(requested: string, landed: string): CrawlLanding {
  const adopted = adoptsLanding(requested, landed);
  const origin = new URL(adopted ? landed : requested).origin;
  const offOrigin = new URL(landed).origin !== new URL(requested).origin;
  return {
    requested,
    landed,
    origin,
    adopted,
    ...(offOrigin &&
      !adopted && {
        warning: `start URL redirected to ${stripUserinfo(landed)}; the crawl stays on ${stripUserinfo(origin)}; audit ${stripUserinfo(landed)} instead`,
      }),
  };
}

/**
 * Where a start URL's redirects lead, without downloading any page: each hop
 * is asked with GET and its body dropped unread. Stops at the first answer
 * that is not a redirect, at a URL already seen, after 20 hops, or at `ends`
 * (a `Date.now()` time).
 *
 * @returns The last URL reached; the start URL when nothing answered
 */
export async function traceStartUrl(startUrl: string, timeout = 10_000, signal?: AbortSignal, ends = Infinity): Promise<string> {
  const seen = new Set<string>();
  let url = startUrl;
  for (let hop = 0; hop < 20 && !seen.has(url); hop++) {
    seen.add(url);
    throwIfAborted(signal);
    const left = Math.min(timeout, ends - Date.now());
    if (left <= 0) return url;
    let location: string | null;
    try {
      const timer = AbortSignal.timeout(left);
      const response = await netFetch(url, {
        redirect: 'manual',
        headers: { 'User-Agent': getUserAgent() },
        signal: signal ? AbortSignal.any([signal, timer]) : timer,
      });
      await response.body?.cancel().catch(() => {});
      location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    } catch (error) {
      rethrowIfAborted(error, signal);
      return url;
    }
    if (!location) return url;
    try {
      url = new URL(location, url).href;
    } catch {
      return url;
    }
  }
  return url;
}
