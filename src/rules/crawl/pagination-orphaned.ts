import { pageNumberInUrl, readCanonical, readPagination } from '../../pages/indexability.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { isOneItem, linkedPageNumbers } from './page-of-list.js';

/**
 * Rule: Pagination Orphaned
 *
 * Detects pages that appear to be paginated (based on URL patterns)
 * but lack rel="next" or rel="prev" links. Google stopped using the tags;
 * another search engine may still read the series from them.
 */
export const paginationOrphanedRule = defineRule({
  id: 'crawl-pagination-orphaned',
  name: 'Pagination Orphaned',
  description: 'Checks if paginated pages are missing rel="next"/"prev" relationships',
  category: 'crawl',
  weight: 5,
  run: async (context: AuditContext) => {
    const { $, url } = context;

    const nextLink = $('link[rel="next"]').attr('href');
    const prevLink = $('link[rel="prev"]').attr('href');
    const hasPaginationLinks = !!(nextLink || prevLink);

    // If pagination links are present, the page is properly linked
    if (hasPaginationLinks) {
      return pass(
        'crawl-pagination-orphaned',
        'Paginated page has rel="next" and/or rel="prev" links',
        {
          hasNext: !!nextLink,
          hasPrev: !!prevLink,
          nextHref: nextLink || null,
          prevHref: prevLink || null,
        }
      );
    }

    // Check if the URL looks like a paginated page
    const label = readPagination(context)?.label;

    if (!label) {
      return pass(
        'crawl-pagination-orphaned',
        'Page does not appear to be paginated',
        { isPaginated: false, hasPaginationLinks: false }
      );
    }

    // `/tag/life/page/1/` of a list that fits on one page: there is no page to name
    const at = finalUrlOf(context);
    const stated = pageNumberInUrl(at);
    const pageNumber = stated?.pageNumber;
    const others = [...linkedPageNumbers(context, at)].filter((number) => number !== pageNumber);
    if (pageNumber !== undefined && pageNumber <= 1 && !others.some((number) => number > 1)) {
      return pass('crawl-pagination-orphaned', 'First page of a list that links to no second page', {
        isPaginated: false,
        hasPaginationLinks: false,
      });
    }

    // `?p=17112` is a post's id in WordPress; it counts pages where the page links to another one
    if (stated?.method === 'p' && others.length === 0) {
      return pass('crawl-pagination-orphaned', 'The ?p= in the URL counts no pages: nothing here links to another page of the list', {
        isPaginated: false,
        hasPaginationLinks: false,
      });
    }

    const canonical = readCanonical({ $, headers: context.headers, url, finalUrl: at, baseUrl: baseUrlOf(context) });
    if (isOneItem(context, at, canonical)) {
      return pass('crawl-pagination-orphaned', 'A single product or article, not a page of a list: its canonical is this address without the page number', {
        isPaginated: false,
        hasPaginationLinks: false,
      });
    }

    // URL looks paginated but has no rel="next"/"prev"
    return warn(
      'crawl-pagination-orphaned',
      `URL appears paginated (${label}) but is missing rel="next"/"prev" link tags`,
      {
        url,
        matchedPattern: label,
        hasPaginationLinks: false,
        impact: 'Google no longer uses rel="next"/"prev"; other search engines may, and without the tags they are not told which pages form the series',
        recommendation: 'Add <link rel="next"> and/or <link rel="prev"> to declare the pagination relationship',
      }
    );
  },
});
