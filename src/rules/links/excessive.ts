import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { counted } from '../count.js';

/**
 * Thresholds for link count evaluation.
 */
const WARN_THRESHOLD = 1000;
const FAIL_THRESHOLD = 3000;

/**
 * Rule: Check for excessive number of links on a page
 *
 * Google dropped its "fewer than 100 links" guideline in 2008 and asked for
 * "a few thousand at most" after it (Webmaster Guidelines). A site menu and a
 * footer alone pass 100 links on most sites.
 */
export const excessiveRule = defineRule({
  id: 'links-excessive',
  name: 'Reasonable Link Count',
  description: 'Checks that the page does not contain an excessive number of links',
  category: 'links',
  weight: 5,
  run: (context: AuditContext) => {
    const totalLinks = context.links.length;

    if (totalLinks > FAIL_THRESHOLD) {
      return fail(
        'links-excessive',
        `Page has ${totalLinks} links, which exceeds the recommended maximum of ${FAIL_THRESHOLD}`,
        {
          totalLinks,
          threshold: FAIL_THRESHOLD,
          recommendation:
            'Reduce the number of links to avoid diluting page authority and hurting crawl efficiency',
        }
      );
    }

    if (totalLinks > WARN_THRESHOLD) {
      return warn(
        'links-excessive',
        `Page has ${totalLinks} links, which is above the recommended ${WARN_THRESHOLD}`,
        {
          totalLinks,
          threshold: WARN_THRESHOLD,
          recommendation:
            'Consider reducing links to improve page authority distribution',
        }
      );
    }

    return pass(
      'links-excessive',
      `Page has ${counted(totalLinks, 'link')}, within recommended limits`,
      { totalLinks }
    );
  },
});
