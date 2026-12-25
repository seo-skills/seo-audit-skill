import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { isSameUrl, lookupPage, resolveCanonical } from './site-page-utils.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { judgeRobotsTargets, STAGING_NOT_APPLICABLE, TARGET_AGENT } from '../../crawler/robots.js';

export const canonicalToDisallowedRule = defineRule({
  id: 'crawl-canonical-to-disallowed',
  name: 'Canonical Points To Disallowed URL',
  description: 'Checks that the canonical target is not disallowed by robots.txt',
  category: 'crawl',
  weight: 8,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(
        'crawl-canonical-to-disallowed',
        'Checking the canonical target needs per-page crawl state - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    const canonical = resolveCanonical(context);
    if (!canonical) {
      return pass(
        'crawl-canonical-to-disallowed',
        canonical === null
          ? 'Canonical tag is declared but unresolvable - nothing to cross-reference'
          : 'No canonical tag declared',
        { canonical: canonical ?? null }
      );
    }

    if (isSameUrl(site, canonical, finalUrlOf(context))) {
      return pass('crawl-canonical-to-disallowed', 'Canonical is self-referencing', {
        canonical,
      });
    }

    if (context.staging) {
      return notMeasured('crawl-canonical-to-disallowed', STAGING_NOT_APPLICABLE, { canonical }, 'not-applicable');
    }

    // Judged against robots.txt as Googlebot reads it, whether or not the
    // crawl fetched the target: a disallowed target is one it never fetched
    const robots = judgeRobotsTargets(context, [canonical], TARGET_AGENT);
    if (robots.kind === 'unverified') {
      return notMeasured('crawl-canonical-to-disallowed', robots.message, { canonical }, 'could-not-verify');
    }
    if (robots.kind === 'judged') {
      if (robots.judged === 0) {
        return notMeasured(
          'crawl-canonical-to-disallowed',
          "The canonical target is on another origin, which this site's robots.txt does not govern",
          { canonical },
          'not-applicable'
        );
      }
      if (robots.blocked.length > 0) {
        return fail(
          'crawl-canonical-to-disallowed',
          'Canonical points to a URL disallowed by robots.txt',
          {
            canonical,
            disallowedBy: robots.blocked[0].pattern,
            impact:
              'Crawlers are told not to fetch the canonical target, so the canonical signal may never be processed and neither URL gets indexed cleanly.',
            recommendation:
              'Point the canonical at a crawlable URL, or remove the robots.txt disallow for the target.',
          }
        );
      }
      return pass('crawl-canonical-to-disallowed', 'Canonical target is crawlable', { canonical });
    }

    // No robots.txt reading on this page (a context built by hand): the
    // crawl's own record of the target is all there is
    const target = lookupPage(site, canonical);
    if (!target) {
      return notMeasured(
        'crawl-canonical-to-disallowed',
        'Canonical target was not crawled, so its robots.txt state is unknown',
        { canonical }
      );
    }

    if (target.disallowed) {
      return fail(
        'crawl-canonical-to-disallowed',
        'Canonical points to a URL disallowed by robots.txt',
        {
          canonical,
          impact:
            'Crawlers are told not to fetch the canonical target, so the canonical signal may never be processed and neither URL gets indexed cleanly.',
          recommendation:
            'Point the canonical at a crawlable URL, or remove the robots.txt disallow for the target.',
        }
      );
    }

    return pass('crawl-canonical-to-disallowed', 'Canonical target is crawlable', { canonical });
  },
});
