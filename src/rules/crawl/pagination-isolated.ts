import { readPagination } from '../../pages/indexability.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { noPageHere } from '../../site/groups.js';
import { linkingPageCount } from '../../site/redirect-aliases.js';
import { annotationTargets } from './site-page-utils.js';
import { counted } from '../count.js';

export const paginationIsolatedRule = defineRule({
  id: 'crawl-pagination-isolated',
  name: 'Pagination URL Without Incoming Links',
  description: 'Checks that paginated URLs receive at least one incoming internal link',
  category: 'crawl',
  weight: 5,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(
        'crawl-pagination-isolated',
        'Counting incoming links needs the site-wide crawl graph - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    const missing = noPageHere(site, context.url);
    if (missing !== undefined) return notMeasured('crawl-pagination-isolated', `Not judged: ${missing}`, undefined, 'not-compared');

    const url = site.normalize(context.url);
    const label = readPagination(context)?.label;
    // rel=next/prev targets the crawl found, and how many it fetched within max_pages
    const targets = annotationTargets(site, 'pagination');
    const paginationTargets = targets && { paginationTargets: targets };
    if (!label) {
      return pass('crawl-pagination-isolated', 'Page does not appear to be paginated', {
        isPaginated: false,
      });
    }

    if (url === site.entryUrl) {
      return pass('crawl-pagination-isolated', 'Crawl entry point', {
        isPaginated: true,
        matchedPattern: label,
        ...paginationTargets,
      });
    }

    if (!site.inboundLinksByUrl.get(url)?.size) {
      return fail(
        'crawl-pagination-isolated',
        `Paginated URL (${label}) has no incoming internal links`,
        {
          isPaginated: true,
          matchedPattern: label,
          inboundLinkCount: 0,
          ...paginationTargets,
          impact:
            'Without anchor links, crawlers may never reach this page and it receives no internal link equity.',
          recommendation:
            'Link to the pagination series from ordinary anchors (e.g. a pager in the body), not only rel="next"/"prev" tags.',
        }
      );
    }

    // Each page once, whatever URLs redirect to it
    const inboundCount = linkingPageCount(site, url);
    return pass(
      'crawl-pagination-isolated',
      inboundCount > 0 ? `${counted(inboundCount, 'internal page links', 'internal pages link')} to this paginated URL` : 'Paginated URL is linked under a URL that redirects to it',
      { isPaginated: true, matchedPattern: label, inboundLinkCount: inboundCount, ...paginationTargets }
    );
  },
});
