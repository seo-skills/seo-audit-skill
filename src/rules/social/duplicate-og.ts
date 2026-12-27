import type { AuditContext, RuleOptionValues } from '../../types.js';
import { defineRule, pass, warn, notMeasured, readRuleOptions } from '../define-rule.js';
import { ELIGIBILITY_RULE_OPTIONS, duplicatesOf, eligibilityFrom, listedUrls, pageEligibility, textKey } from '../../site/groups.js';
import { counted } from '../count.js';

const ID = 'social-duplicate-og';

/**
 * The share fields compared, the tag each comes from, the details key listing
 * the other pages, and for a Twitter card field the Open Graph one it often
 * repeats
 */
const FIELDS = [
  { field: 'ogTitle', tag: 'og:title', urls: 'sameTitleUrls' },
  { field: 'ogDescription', tag: 'og:description', urls: 'sameDescriptionUrls' },
  { field: 'twitterTitle', tag: 'twitter:title', urls: 'sameTwitterTitleUrls', og: 'ogTitle' },
  { field: 'twitterDescription', tag: 'twitter:description', urls: 'sameTwitterDescriptionUrls', og: 'ogDescription' },
] as const;

/**
 * Rule: share titles and descriptions differ between pages
 *
 * When several pages share one share title or description, links to them
 * look identical in a feed. Compared over the whole crawl, among pages a
 * search engine would index, like the duplicate title and description rules.
 * Open Graph and Twitter card tags are compared separately, each only where
 * the page declares it. A Twitter card tag that repeats the page's Open Graph
 * text is the same duplicate, named only when it adds another page.
 */
export const duplicateOgRule = defineRule({
  id: ID,
  name: 'Unique Share Title and Description',
  description: 'Checks that og:title, og:description, twitter:title and twitter:description are not shared by other crawled pages',
  category: 'social',
  weight: 3,
  advisory: true,
  options: { ...ELIGIBILITY_RULE_OPTIONS },
  run: (context: AuditContext, options?: RuleOptionValues) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(ID, 'Needs other pages to compare against - run with --crawl', undefined, 'needs-crawl');
    }
    const eligibility = eligibilityFrom(readRuleOptions(duplicateOgRule, options));
    const eligible = pageEligibility(site, context.url, eligibility);
    if (!eligible.eligible) {
      return notMeasured(ID, `Not compared: ${eligible.reason}`, undefined, 'not-compared');
    }

    const self = site.pages.get(site.normalize(context.url));
    const declared = FIELDS.filter(({ field }) => self?.[field]);
    if (!self || declared.length === 0) {
      return notMeasured(ID, 'No share title or description (Open Graph or Twitter) on this page', undefined, 'not-applicable');
    }

    const found = declared
      .map((entry) => ({ ...entry, others: duplicatesOf(site, context.url, entry.field, eligibility) ?? [] }))
      .filter((entry) => entry.others.length > 0);
    const shared = found.filter((entry) => {
      if (!('og' in entry)) return true;
      const og = found.find((other) => other.field === entry.og);
      if (!og || textKey(self[entry.field]) !== textKey(self[og.field])) return true;
      return entry.others.some((url) => !og.others.includes(url));
    });
    if (shared.length === 0) {
      const tags = declared.map((entry) => entry.tag).join(', ');
      return pass(ID, `${tags} ${declared.length === 1 ? 'is' : 'are'} unique across the crawl`);
    }
    const details: Record<string, unknown> = {};
    for (const entry of shared) {
      details[entry.field] = self[entry.field];
      details[entry.urls] = listedUrls(entry.others).urls;
    }
    return warn(ID, shared.map((entry) => `${entry.tag} is shared with ${counted(entry.others.length, 'other page')}`).join('; '), {
      ...details,
      recommendation: 'Write a share title and description for each page.',
    });
  },
});
