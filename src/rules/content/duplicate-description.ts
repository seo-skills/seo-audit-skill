import type { AuditContext, RuleOptionValues } from '../../types.js';
import { defineRule, pass, warn, notMeasured, readRuleOptions } from '../define-rule.js';
import {
  ELIGIBILITY_RULE_OPTIONS,
  areAlternates,
  duplicatesOf,
  eligibilityFrom,
  listedUrls,
  pageEligibility,
} from '../../site/groups.js';

/**
 * Rule: Check that meta descriptions are unique across the site
 *
 * Compares this page's description with every other crawled page a search
 * engine would index. Every page in a duplicate group is flagged, whatever
 * order the pages are scored in. A page's versions for other languages and
 * regions, as hreflang names them, are not compared with it. Duplicate
 * descriptions reduce click-through because search results cannot tell the
 * pages apart.
 *
 * Length is not judged here: Google sets no length for a description, and
 * core-description-length reports one past 160 characters as an advisory
 * hint, so a short unique description passes.
 */
export const duplicateDescriptionRule = defineRule({
  id: 'content-duplicate-description',
  name: 'Duplicate Description',
  description: 'Checks whether another crawled page uses the same meta description',
  category: 'content',
  weight: 5,
  options: ELIGIBILITY_RULE_OPTIONS,
  run: async (context: AuditContext, options?: RuleOptionValues) => {
    const { $, url } = context;
    const eligibility = eligibilityFrom(readRuleOptions(duplicateDescriptionRule, options));
    const description = $('meta[name="description" i]').attr('content')?.trim();

    if (!description) {
      // The missing description is core-description-present's finding
      return notMeasured(
        'content-duplicate-description',
        'No meta description to compare; core-description-present reports the missing one',
        { description: null, url },
        'not-applicable'
      );
    }

    if (!context.site?.pages) {
      return notMeasured(
        'content-duplicate-description',
        'Description uniqueness needs other pages to compare against - run with --crawl',
        undefined,
        'needs-crawl'
      );
    }

    const eligible = pageEligibility(context.site, url, eligibility);
    if (!eligible.eligible) {
      return notMeasured(
        'content-duplicate-description',
        `Not compared: ${eligible.reason}`,
        { description },
        'not-compared'
      );
    }

    const site = context.site;
    const others = (duplicatesOf(site, url, 'description', eligibility) ?? []).filter((other) => !areAlternates(site, url, other));

    if (others.length > 0) {
      const listed = listedUrls(site, others);
      return warn(
        'content-duplicate-description',
        `Duplicate description found on ${others.length + 1} pages`,
        {
          description,
          length: description.length,
          duplicateUrls: listed.urls,
          duplicateCount: listed.total,
          impact:
            'Pages that share a description show the same summary in search results, so a searcher cannot tell them apart.',
          recommendation:
            'Create unique, descriptive meta descriptions for each page that accurately summarize the specific content',
        }
      );
    }

    return pass('content-duplicate-description', 'Meta description is unique', {
      description,
      length: description.length,
      url,
    });
  },
});
