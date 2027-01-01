import type { AuditContext } from '../../types.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { counted } from '../count.js';

/**
 * Thresholds for link count evaluation.
 */
const WARN_THRESHOLD = 1000;
const FAIL_THRESHOLD = 3000;

const withoutFragment = (url: string): string => url.split('#', 1)[0]!;

/** Links to a place on the page they stand on: a table of contents, an index of functions */
function samePageCount({ links, url, finalUrl }: AuditContext): number {
  const own = new Set([url, finalUrlOf({ url, finalUrl })].map(withoutFragment));
  return links.filter(({ href }) => href.includes('#') && own.has(withoutFragment(href))).length;
}

/**
 * Rule: Check for excessive number of links on a page
 *
 * Google dropped its "fewer than 100 links" guideline in 2008 and asked for
 * "a few thousand at most" after it (Webmaster Guidelines). A site menu and a
 * footer alone pass 100 links on most sites. A link to a place on the same page
 * (`#install`) leads a crawler nowhere, so it is counted apart.
 */
export const excessiveRule = defineRule({
  id: 'links-excessive',
  name: 'Reasonable Link Count',
  description: 'Checks that the page does not contain an excessive number of links',
  category: 'links',
  weight: 5,
  run: (context: AuditContext) => {
    const totalLinks = context.links.length;
    const samePageLinks = samePageCount(context);
    const count = totalLinks - samePageLinks;
    const details = { totalLinks, ...(samePageLinks > 0 && { samePageLinks }) };
    const besides = samePageLinks > 0 ? `, and ${counted(samePageLinks, 'link')} to places on the page itself` : '';

    if (count > WARN_THRESHOLD) {
      const threshold = count > FAIL_THRESHOLD ? FAIL_THRESHOLD : WARN_THRESHOLD;
      const report = count > FAIL_THRESHOLD ? fail : warn;
      return report('links-excessive', `Page has ${count} links${besides}; more than ${threshold} ${samePageLinks > 0 ? 'to other addresses ' : ''}is more than a visitor looks through`, {
        ...details,
        threshold,
        recommendation:
          'Check where the links come from: give a long list pages or sections of its own, and keep in the menu and the footer that every page repeats only what visitors use there',
      });
    }

    return pass('links-excessive', `Page has ${counted(count, 'link')}${besides}, within recommended limits`, details);
  },
});
