import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { pathText } from '../url-text.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { isNoindex, readCanonical } from '../../pages/indexability.js';

/**
 * Common query parameter names used by internal search implementations.
 */
const SEARCH_PARAMS = new Set([
  'q',
  'query',
  'search',
  's',
  'keyword',
  'keywords',
  'search_query',
  'searchterm',
  'search_term',
  'terme',
  'buscar',
  'recherche',
  'suche',
]);

/**
 * Path segments that commonly indicate search results pages.
 */
const SEARCH_PATH_PATTERNS = [
  /\/search\/?$/i,
  /\/results\/?$/i,
  /\/search-results\/?$/i,
  /\/site-search\/?$/i,
];

const isSearchPath = (url: URL): boolean => SEARCH_PATH_PATTERNS.some((pattern) => pattern.test(url.pathname));

/** What makes a URL look like a search results page, or null when nothing does */
export function searchSigns(url: URL): { param: string | null; path: boolean } | null {
  const path = isSearchPath(url);
  // One letter outside a search page is an entry of an index: `/authors?keyword=R`
  const param =
    [...url.searchParams].find(([key, value]) => SEARCH_PARAMS.has(key.toLowerCase()) && (path || !/^\p{L}\p{M}*$/u.test(value.trim())))?.[0] ?? null;
  // A search path without parameters could be a search landing page
  return param !== null || (path && url.search.length > 1) ? { param, path } : null;
}

/**
 * Rule: Check if URL looks like an internal search results page
 *
 * Internal search results pages typically have thin, duplicate content
 * with little SEO value. They should be blocked from indexing using
 * noindex directives or robots.txt to prevent crawl budget waste. A page that
 * is noindex already passes. One whose canonical names a page that is no search
 * result is still reported, but not told to add noindex: Google advises
 * against noindex as a way to choose a canonical. A canonical that names the
 * search page itself (`/search`) is no such page.
 */
export const internalSearchRule = defineRule({
  id: 'url-internal-search',
  name: 'Internal Search URL',
  description:
    'Checks if the URL appears to be an internal search results page that should be noindexed',
  category: 'url',
  weight: 4,
  run: async (context: AuditContext) => {
    const { url, $, headers } = context;
    if (!URL.canParse(url)) return pass('url-internal-search', 'Could not parse URL', { url });

    const urlObj = new URL(url);
    const signs = searchSigns(urlObj);
    if (!signs) {
      return pass(
        'url-internal-search',
        'URL does not appear to be an internal search page',
        { url }
      );
    }

    const { param, path } = signs;
    const value = param === null ? '' : urlObj.searchParams.get(param) || '';
    const details = {
      url,
      path: urlObj.pathname,
      ...(param !== null && { searchParameter: param, searchValue: value }),
    };
    if (isNoindex({ $, headers })) {
      return pass('url-internal-search', 'URL looks like an internal search page, and the page is noindex', { ...details, noindex: true });
    }

    const canonical = readCanonical({ $, headers, url, finalUrl: finalUrlOf(context), baseUrl: baseUrlOf(context) });
    const cleanCanonical = canonical && !searchSigns(new URL(canonical)) && !isSearchPath(new URL(canonical)) ? canonical : undefined;
    const fix = cleanCanonical
      ? `The canonical already names a page that is not a search result (${cleanCanonical}): keep it, add no noindex, and link to that page rather than to this URL`
      : param !== null
      ? 'Add noindex directive to prevent search result pages from being indexed'
      : 'Add noindex directive if this is an internal search results page';

    return warn(
      'url-internal-search',
      param === null
        ? `URL path suggests a search results page: ${pathText(urlObj)}`
        : path
        ? `URL appears to be an internal search page (path: ${pathText(urlObj)}, param: ${param})`
        : `URL may be an internal search page (param: ${param}=${value})`,
      { ...details, ...(cleanCanonical && { canonicalUrl: cleanCanonical }), fix }
    );
  },
});
