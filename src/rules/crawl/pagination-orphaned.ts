import { pageNumberInUrl, readPagination } from '../../pages/indexability.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';

/** Whether a link of the page leads to the same address with a higher page number */
function linksToLaterPage(context: AuditContext, pageUrl: string): boolean {
  /** The address without its page number: `/tag/life/page/1/` and `/tag/life/page/2/` are one list */
  const list = (url: string): string | undefined => {
    const page = pageNumberInUrl(url);
    if (!page) return undefined;
    const at = new URL(url);
    if (page.method !== 'path') at.searchParams.delete(page.method);
    const path = page.method === 'path' ? at.pathname.replace(/\/\d+(?=\/?(?:index\.\w+)?$)/, '') : at.pathname;
    return `${at.host}${path.replace(/\/+$/, '')}${at.search}`;
  };
  const own = list(pageUrl);
  return context
    .$('a[href]')
    .toArray()
    .some((el) => {
      try {
        const href = new URL(context.$(el).attr('href')!.trim(), baseUrlOf(context)).href;
        return (pageNumberInUrl(href)?.pageNumber ?? 0) > 1 && list(href) === own;
      } catch {
        return false;
      }
    });
}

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
    const { url: at, pageNumber } = { url: finalUrlOf(context), pageNumber: pageNumberInUrl(finalUrlOf(context))?.pageNumber };
    if (pageNumber !== undefined && pageNumber <= 1 && !linksToLaterPage(context, at)) {
      return pass('crawl-pagination-orphaned', 'First page of a list that links to no second page', {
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
