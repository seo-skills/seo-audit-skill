import type { AuditContext, RuleOptionValues, SiteContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured, readRuleOptions } from '../define-rule.js';
import { ELIGIBILITY_RULE_OPTIONS, duplicatesOf, eligibilityFrom, pageEligibility } from '../../site/groups.js';
import { counted } from '../count.js';

/**
 * Whether two pages are one page in two languages: each declares another
 * language, or one names the other as its alternate. A brand's name heads both.
 */
function isTranslation(site: SiteContext, url: string, other: string): boolean {
  const [a, b] = [site.pages?.get(url), site.pages?.get(other)];
  if (!a || !b) return false;
  const language = (lang: string | undefined): string | undefined => lang?.trim().toLowerCase().split(/[-_]/)[0] || undefined;
  if (language(a.lang) !== undefined && language(b.lang) !== undefined && language(a.lang) !== language(b.lang)) return true;
  return Object.values(a.hreflangOut).some((to) => site.normalize(to) === other) || Object.values(b.hreflangOut).some((to) => site.normalize(to) === url);
}

export const duplicateH1Rule = defineRule({
  id: 'content-duplicate-h1',
  name: 'Duplicate H1 Across Pages',
  description:
    'Detects pages whose h1 heading is the exact same text as another crawled page',
  category: 'content',
  weight: 5,
  options: ELIGIBILITY_RULE_OPTIONS,
  run: (context: AuditContext, options?: RuleOptionValues) => {
    const site = context.site;
    const eligibility = eligibilityFrom(readRuleOptions(duplicateH1Rule, options));

    if (!site?.pages) {
      return notMeasured(
        'content-duplicate-h1',
        'Cross-page H1 comparison needs the crawl page inventory - run with --crawl to build it',
        undefined,
        'needs-crawl'
      );
    }

    const url = site.normalize(context.url);
    const thisPage = site.pages.get(url);
    const h1 = thisPage?.h1?.trim();

    if (!thisPage || !h1) {
      return notMeasured(
        'content-duplicate-h1',
        'No H1 text recorded for this page in the crawl data',
        undefined,
        'not-applicable'
      );
    }

    const eligible = pageEligibility(site, url, eligibility);
    if (!eligible.eligible) {
      return notMeasured('content-duplicate-h1', `Not compared: ${eligible.reason}`, { h1 }, 'not-compared');
    }

    const duplicateUrls = (duplicatesOf(site, url, 'h1', eligibility) ?? []).filter((other) => !isTranslation(site, url, other));

    if (duplicateUrls.length > 0) {
      return warn(
        'content-duplicate-h1',
        `This page's H1 is identical to ${counted(duplicateUrls.length, 'other crawled page')}`,
        {
          url: context.url,
          h1,
          duplicateCount: duplicateUrls.length,
          duplicateUrls: duplicateUrls.slice(0, 10),
          pagesCrawled: site.pageCount,
          impact:
            'Identical H1s across pages suggest templated or duplicated content and blur the topical difference between URLs.',
          recommendation:
            'Give each page a unique H1 that reflects its specific topic.',
        }
      );
    }

    return pass(
      'content-duplicate-h1',
      'This page\'s H1 is unique across the crawled pages',
      {
        url: context.url,
        h1,
        pagesCrawled: site.pageCount,
      }
    );
  },
});
