import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { pageNumberInUrl, readPagination, trailingNumber } from '../../pages/indexability.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';

/**
 * Normalize URLs for comparison (remove trailing slash, lowercase)
 */
function normalizeUrl(url: string): string {
  try {
    const urlObj = new URL(url);
    // Normalize: lowercase host, remove trailing slash from path
    let path = urlObj.pathname;
    if (path.length > 1 && path.endsWith('/')) {
      path = path.slice(0, -1);
    }
    return `${urlObj.protocol}//${urlObj.host.toLowerCase()}${path}${urlObj.search}`;
  } catch {
    return url.toLowerCase().replace(/\/$/, '');
  }
}

/**
 * Rule: Pagination Canonical Check
 *
 * Verifies that paginated pages have self-referencing canonicals
 * rather than all canonicalizing to page 1. `readPagination()` decides what a
 * paginated page is: a URL that ends in a number (`/product/6`) is one only
 * when the page's canonical or rel=prev/next links say so.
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
        'Page does not appear to be paginated',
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
    const normalizedUrl = normalizeUrl(url);
    const canonicalUrl = new URL(canonical, baseUrlOf(context)).href;
    const normalizedCanonical = normalizeUrl(canonicalUrl);

    if (normalizedUrl === normalizedCanonical) {
      return pass(
        'crawl-pagination-canonical',
        'Paginated page has self-referencing canonical (correct)',
        details
      );
    }

    // Check if canonical points to page 1 (common mistake)
    // A number at the end of its path counts pages only where the page's own does (`/blog/3`)
    const canonicalNumber =
      pageNumberInUrl(canonicalUrl)?.pageNumber ?? (pagination?.bare ? trailingNumber(canonicalUrl) : undefined);
    const pointsToPageOne = canonicalNumber === undefined || canonicalNumber <= 1;

    if (pointsToPageOne && isPaginated && number > 1) {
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
