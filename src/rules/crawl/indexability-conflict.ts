import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { RobotsMatcher } from '../../crawler/robots.js';
import { readRobotsTxt } from '../../crawler/robots.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { noindexSources as noindexSourcesOf } from '../../pages/indexability.js';

/**
 * Get path from URL
 */
function getPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '/';
  }
}

/**
 * Rule: Indexability Conflict
 *
 * Detects conflicting signals between robots.txt and meta/header directives.
 * Conflicts create ambiguous instructions for search engines.
 */
export const indexabilityConflictRule = defineRule({
  id: 'crawl-indexability-conflict',
  name: 'Indexability Conflict',
  description: 'Detects conflicts between robots.txt and noindex directives',
  category: 'crawl',
  weight: 15,
  run: async (context: AuditContext) => {
    // robots.txt is judged for the URL that served the page
    const url = finalUrlOf(context);

    // Get noindex sources
    const noindexSources = noindexSourcesOf(context);
    const hasNoindex = noindexSources.length > 0;

    // Fetch and parse robots.txt
    const pagePath = getPath(url);

    let robotsTxtStatus: 'accessible' | 'not-found' | 'error' = 'not-found';
    // The audit has usually fetched robots.txt already; fetch it here only to
    // tell a missing file from an unreachable one when it has not.
    let robotsTxt = context.robotsTxtContent;
    if (robotsTxt !== undefined) {
      robotsTxtStatus = 'accessible';
    } else {
      try {
        const result = await readRobotsTxt(context);
        if (result.statusCode === 200) {
          robotsTxtStatus = 'accessible';
          robotsTxt = result.html;
        } else if (result.statusCode !== 404) {
          robotsTxtStatus = 'error';
        }
      } catch {
        robotsTxtStatus = 'error';
      }
    }

    // A search engine obeys only the most specific group naming it, so read
    // Googlebot's group, as the score cap does. Pooling the Disallow lines of
    // every group flagged pages Googlebot is allowed to crawl.
    const verdict =
      robotsTxt !== undefined
        ? new RobotsMatcher(robotsTxt, 'Googlebot').explain(url)
        : { allowed: true, pattern: null };
    const isDisallowed = !verdict.allowed;
    const matchedRule = verdict.pattern;

    const details = {
      url: pagePath,
      robotsTxtStatus,
      hasNoindex,
      noindexSources,
      isDisallowedByRobotsTxt: isDisallowed,
      matchedDisallowRule: matchedRule,
    };

    // No robots.txt - can't have conflict
    if (robotsTxtStatus !== 'accessible') {
      return pass(
        'crawl-indexability-conflict',
        robotsTxtStatus === 'not-found'
          ? 'No robots.txt found (no conflict possible)'
          : 'Could not access robots.txt to check for conflicts',
        details
      );
    }

    // Case 1: robots.txt disallows AND page has noindex
    // This is redundant - search engines can't crawl to see the noindex
    if (isDisallowed && hasNoindex) {
      return warn(
        'crawl-indexability-conflict',
        `Page is blocked by robots.txt AND has noindex (redundant)`,
        {
          ...details,
          conflictType: 'redundant-noindex',
          impact: 'Search engines cannot crawl the page to see the noindex directive',
          recommendation:
            'To keep the page out of search, keep noindex and lift the robots.txt block, so that crawlers can read it',
        }
      );
    }

    // Case 2: robots.txt allows but page has noindex
    // This works but can be confusing
    if (!isDisallowed && hasNoindex) {
      return pass(
        'crawl-indexability-conflict',
        'robots.txt allows crawling, noindex prevents indexing (functional but check if intentional)',
        {
          ...details,
          conflictType: 'none',
          note: 'This is a valid configuration if you want the page crawlable but not indexed',
        }
      );
    }

    // Case 3: robots.txt disallows but page has no noindex
    // Page might get indexed via external links
    if (isDisallowed && !hasNoindex) {
      return warn(
        'crawl-indexability-conflict',
        `Page blocked by robots.txt (${matchedRule}) but has no noindex`,
        {
          ...details,
          conflictType: 'blocked-but-indexable',
          impact: 'Page could still be indexed if linked from other sites',
          recommendation:
            'To keep the page out of search, add noindex and lift the robots.txt block, because a blocked crawler never reads the noindex; to have it indexed, only lift the block',
        }
      );
    }

    // No conflict: robots.txt allows and page is indexable
    return pass(
      'crawl-indexability-conflict',
      'No indexability conflict detected',
      details
    );
  },
});
