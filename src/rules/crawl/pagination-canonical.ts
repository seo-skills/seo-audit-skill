import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { pageNumberInUrl, readPagination, trailingNumber, type Pagination } from '../../pages/indexability.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { isTrackingParam } from '../url/tracking-params.js';
import { comparableUrl } from './comparable-url.js';
import { isOneItem, linkedPageNumbers } from './page-of-list.js';

/** Parameters that order a list or name a visit: the list holds the same items without them */
const NOT_A_FILTER = /^(?:sort|sort_?by|order|order_?by|dir|direction|phpsessid|jsessionid|aspsessionid.*|sid|session_?id)$/i;

/** The path of a list, without its page number where the path carries it: `/blog/page/3` is `/blog` */
function listPath(url: string, numbered: boolean, bare: boolean): string {
  const path = new URL(url).pathname.replace(/\/+$/, '');
  if (!numbered) return path;
  return path.replace(bare ? /\/\d+$/ : /\/[^/]+\/\d+$/, '');
}

/**
 * The parameters that narrow a list and that its canonical leaves out:
 * `/templates?category=hr&page=2` that names `/templates` folds a filtered view
 * into the whole list, which is not page 2 of a list naming its page 1. Only the
 * same list counts: the home page or a parent category is another one. The page
 * number, the order, a session and tracking parameters narrow nothing.
 */
function droppedFilters(url: string, canonicalUrl: string, pagination: Pagination | undefined): string[] {
  const from = new URL(url);
  const to = new URL(canonicalUrl);
  const byPath = pagination?.method === 'path';
  // The canonical may number its first page too: `/blog/page/1`
  const toNumbered = byPath && (pageNumberInUrl(canonicalUrl)?.method === 'path' || (pagination?.bare === true && trailingNumber(canonicalUrl) !== undefined));
  const bare = pagination?.bare === true;
  if (from.host !== to.host || listPath(url, byPath, bare) !== listPath(canonicalUrl, toNumbered, bare)) return [];
  const names = [...from.searchParams.keys()].filter(
    (name) => name.toLowerCase() !== pagination?.method && !NOT_A_FILTER.test(name) && !isTrackingParam(name) && !to.searchParams.has(name)
  );
  return [...new Set(names)];
}

/** Whether the canonical is this page of the list with only parameters left out: `/list?page=3` for `/list?color=red&page=3` */
function isSamePageWithoutParameters(url: string, canonicalUrl: string): boolean {
  const [from, to] = [new URL(url), new URL(canonicalUrl)];
  const path = (at: URL): string => at.host + at.pathname.replace(/\/+$/, '');
  const numbers = [url, canonicalUrl].map((address) => pageNumberInUrl(address)?.pageNumber ?? trailingNumber(address));
  return path(from) === path(to) && numbers[0] !== undefined && numbers[0] === numbers[1] && [...to.searchParams].every(([name, value]) => from.searchParams.getAll(name).includes(value));
}

/**
 * Rule: Pagination Canonical Check
 *
 * Verifies that paginated pages have self-referencing canonicals
 * rather than all canonicalizing to page 1. `readPagination()` decides what a
 * paginated page is: a URL that ends in a number (`/product/6`) is one only
 * when the page's canonical or rel=prev/next links say so.
 *
 * The first page of a list may name another address (the list without
 * `?page=1`, a filter or an old path): that is no later page folded into the
 * first, so it is not judged here.
 */
export const paginationCanonicalRule = defineRule({
  id: 'crawl-pagination-canonical',
  name: 'Pagination Canonical',
  description: 'Checks that paginated pages have self-referencing canonicals',
  category: 'crawl',
  weight: 10,
  run: async (context: AuditContext) => {
    const { $ } = context;
    // The URL that served the page: a redirect may add or drop a page number
    const url = finalUrlOf(context);

    // `?page=0` and `/page/1` are other addresses of the first page
    const pagination = readPagination({ $, headers: context.headers, url, baseUrl: baseUrlOf(context) });
    const number = pagination?.pageNumber ?? 0;
    const isPaginated = number > (pagination?.method === 'path' ? 1 : 0);

    // Check for rel="prev" and rel="next" links
    const prevLink = $('link[rel="prev"]').attr('href');
    const nextLink = $('link[rel="next"]').attr('href');
    const hasPaginationLinks = !!(prevLink || nextLink);

    // Check canonical
    const canonical = $('link[rel="canonical"]').attr('href');

    // If not a paginated page and no pagination links, this rule doesn't apply
    if (!isPaginated && !hasPaginationLinks) {
      return pass(
        'crawl-pagination-canonical',
        'Not page 2 or later of a list, and no rel=prev/next tag, so there is no pagination canonical to check',
        {
          isPaginated: false,
          hasPaginationLinks: false,
        }
      );
    }

    // Page is paginated
    const details = {
      isPaginated,
      pageNumber: isPaginated ? number : undefined,
      paginationMethod: isPaginated ? pagination?.method : undefined,
      hasPrevLink: !!prevLink,
      hasNextLink: !!nextLink,
      canonical: canonical || null,
      currentUrl: url,
    };

    // A missing canonical is core-canonical-present's finding
    if (!canonical) {
      return notMeasured('crawl-pagination-canonical', 'The paginated page has no canonical tag to check', details, 'not-applicable');
    }

    // Check if canonical is self-referencing
    const normalizedUrl = comparableUrl(url);
    const canonicalUrl = new URL(canonical, baseUrlOf(context)).href;
    const normalizedCanonical = comparableUrl(canonicalUrl);

    if (normalizedUrl === normalizedCanonical) {
      return pass(
        'crawl-pagination-canonical',
        'Paginated page has self-referencing canonical (correct)',
        details
      );
    }

    // `/list?page=1` is `/list`, unless the list counts from 0 and links to its own `?page=0`
    const isFirstPage = !prevLink && (number < 1 || (number === 1 && !linkedPageNumbers(context, url).has(0)));
    if (isFirstPage) {
      return pass('crawl-pagination-canonical', 'First page of a list; its canonical names another address, which folds no later page into it', details);
    }

    if (number > 1 && isSamePageWithoutParameters(url, canonicalUrl)) {
      return pass('crawl-pagination-canonical', `The canonical is page ${number} of the same list without the extra parameters (correct)`, details);
    }

    if (isOneItem(context, url, canonicalUrl)) {
      return pass('crawl-pagination-canonical', 'A single product or article, not a page of a list: its canonical is this address without the page number', details);
    }

    // Check if canonical points to page 1 (common mistake)
    // A number at the end of its path counts pages only where the page's own does (`/blog/3`)
    const canonicalNumber =
      pageNumberInUrl(canonicalUrl)?.pageNumber ?? (pagination?.bare ? trailingNumber(canonicalUrl) : undefined);
    const pointsToPageOne = canonicalNumber === undefined || canonicalNumber <= 1;

    if (pointsToPageOne && isPaginated && number > 1) {
      const filters = droppedFilters(url, canonicalUrl, pagination);
      if (filters.length > 0) {
        return warn(
          'crawl-pagination-canonical',
          `Page ${number} of a filtered list canonicalizes to the list without the filter (${filters.join(', ')})`,
          {
            ...details,
            droppedParameters: filters,
            recommendation:
              'Nothing to fix if the filtered list should not rank and the full list links to every item. If it should rank, give each of its pages a self-referencing canonical',
          }
        );
      }
      return fail(
        'crawl-pagination-canonical',
        `Paginated page ${number} canonicalizes to page 1 (incorrect)`,
        {
          ...details,
          issue: 'Page 2 and later canonicalize to page 1, so search engines may drop them and miss the items they list',
          recommendation: 'Each paginated page should have a self-referencing canonical',
        }
      );
    }

    // Canonical points somewhere else
    return warn(
      'crawl-pagination-canonical',
      'Paginated page canonical does not match current URL',
      {
        ...details,
        recommendation: 'Verify this is intentional; typically each paginated page should self-reference',
      }
    );
  },
});
