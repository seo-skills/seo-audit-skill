import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { noPageHere } from '../../site/groups.js';
import { annotationTargets, looksPaginated } from './site-page-utils.js';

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
    const { paginated, label } = looksPaginated(context);
    // rel=next/prev targets the crawl found, and how many it fetched within max_pages
    const targets = annotationTargets(site, 'pagination');
    const paginationTargets = targets && { paginationTargets: targets };
    if (!paginated) {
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

    const inboundCount = site.inboundLinksByUrl.get(url)?.size ?? 0;
    if (inboundCount === 0) {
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

    return pass(
      'crawl-pagination-isolated',
      `Paginated URL has ${inboundCount} incoming internal link(s)`,
      { isPaginated: true, matchedPattern: label, inboundLinkCount: inboundCount, ...paginationTargets }
    );
  },
});
