import type { AuditContext, RuleOptionValues } from '../../types.js';
import { defineRule, pass, warn, notMeasured, readRuleOptions } from '../define-rule.js';
import { DOCUMENT_TITLE } from '../document-title.js';
import { visibleText } from '../a11y/visible-text.js';
import {
  ELIGIBILITY_RULE_OPTIONS,
  areAlternates,
  duplicatesOf,
  eligibilityFrom,
  listedUrls,
  pageEligibility,
} from '../../site/groups.js';

/**
 * Rule: Check that page titles are unique across the site
 *
 * Compares this page's title with every other crawled page that a search
 * engine would index: status 200, not noindex, self-canonical, not a later
 * page of a series. Every page in a duplicate group is flagged, whatever
 * order the pages are scored in. A page's versions for other languages and
 * regions, as hreflang names them, are not compared with it.
 */
export const titleUniqueRule = defineRule({
  id: 'core-title-unique',
  name: 'Title Uniqueness',
  description: 'Checks whether another crawled page uses the same <title>',
  category: 'core',
  weight: 5,
  options: ELIGIBILITY_RULE_OPTIONS,
  run: async (context: AuditContext, options?: RuleOptionValues) => {
    const { $, url } = context;
    const eligibility = eligibilityFrom(readRuleOptions(titleUniqueRule, options));

    const title = visibleText($(DOCUMENT_TITLE).first().text());
    if (!title) {
      // The missing title is core-title-present's finding
      return notMeasured(
        'core-title-unique',
        'No title to compare; core-title-present reports the missing title',
        { title: null, url },
        'not-applicable'
      );
    }

    if (!context.site?.pages) {
      return notMeasured(
        'core-title-unique',
        'Title uniqueness needs other pages to compare against - run with --crawl',
        undefined,
        'needs-crawl'
      );
    }

    const eligible = pageEligibility(context.site, url, eligibility);
    if (!eligible.eligible) {
      return notMeasured('core-title-unique', `Not compared: ${eligible.reason}`, { title }, 'not-compared');
    }

    const site = context.site;
    const others = (duplicatesOf(site, url, 'title', eligibility) ?? []).filter((other) => !areAlternates(site, url, other));
    if (others.length > 0) {
      const listed = listedUrls(others);
      return warn('core-title-unique', `Duplicate title found on ${others.length + 1} pages`, {
        title,
        duplicateUrls: listed.urls,
        duplicateCount: listed.total,
        impact: 'Pages that share a title compete for the same query and look identical in results',
        recommendation: 'Create unique, descriptive titles for each page (e.g., "Page Topic | Brand Name")',
      });
    }

    return pass('core-title-unique', 'Page title is unique', { title, url });
  },
});
