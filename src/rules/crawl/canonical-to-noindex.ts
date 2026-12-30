import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { isSameUrl, lookupPage, resolveCanonical } from './site-page-utils.js';
import { pageOutcome, pageStatus, refusedToCrawl } from '../../site/groups.js';
import { finalUrlOf } from '../../crawler/url-filter.js';

export const canonicalToNoindexRule = defineRule({
  id: 'crawl-canonical-to-noindex',
  name: 'Canonical Points To Noindex URL',
  description: 'Checks that the canonical target is not itself noindex',
  category: 'crawl',
  weight: 8,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(
        'crawl-canonical-to-noindex',
        'Checking the canonical target needs per-page crawl state - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    const canonical = resolveCanonical(context);
    if (!canonical) {
      return pass(
        'crawl-canonical-to-noindex',
        canonical === null
          ? 'Canonical tag is declared but unresolvable - nothing to cross-reference'
          : 'No canonical tag declared',
        { canonical: canonical ?? null }
      );
    }

    if (isSameUrl(site, canonical, finalUrlOf(context))) {
      return pass('crawl-canonical-to-noindex', 'Canonical is self-referencing', {
        canonical,
      });
    }

    const target = lookupPage(site, canonical);
    if (!target) {
      return notMeasured(
        'crawl-canonical-to-noindex',
        'Canonical target was not crawled, so its robots state is unknown',
        { canonical }
      );
    }

    if (target.noindex && refusedToCrawl(target)) {
      return notMeasured(
        'crawl-canonical-to-noindex',
        `The canonical target refused the crawl (HTTP ${pageStatus(target)}), so whether it can be indexed is unknown`,
        { canonical, targetStatus: pageStatus(target) },
        'could-not-verify'
      );
    }

    // The noindex is the error page's: taking it away would bring no page back
    if (target.noindex && pageOutcome(target) === 'error') {
      return fail('crawl-canonical-to-noindex', `Canonical points to a URL that answers HTTP ${pageStatus(target)}`, {
        canonical,
        targetStatus: pageStatus(target),
        impact: 'The page delegates indexing to an address with no page behind it, so search engines may index neither.',
        recommendation: 'Point the canonical at a page that exists: the address of this page, or that of the page it repeats.',
      });
    }

    if (target.noindex) {
      return fail(
        'crawl-canonical-to-noindex',
        'Canonical points to a URL that is noindex',
        {
          canonical,
          impact:
            'The page delegates indexing to a URL that asks not to be indexed, so search engines may index neither.',
          recommendation:
            'Point the canonical at an indexable URL, or remove noindex from the canonical target.',
        }
      );
    }

    return pass('crawl-canonical-to-noindex', 'Canonical target is indexable', { canonical });
  },
});
