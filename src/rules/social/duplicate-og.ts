import type { AuditContext, RuleOptionValues, SiteContext, SitePageInfo } from '../../types.js';
import { defineRule, pass, warn, notMeasured, readRuleOptions } from '../define-rule.js';
import { ELIGIBILITY_RULE_OPTIONS, duplicatesOf, eligibilityFrom, listedUrls, pageEligibility, textKey } from '../../site/groups.js';
import { landingKey } from '../../site/redirect-aliases.js';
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
 * Whether two pages are one page for two languages or regions, which rightly
 * share a name ("UNICEF"). Each names the other in its hreflang, as /uk/ and
 * /au/ of one shop do, whose language is the same; or their `lang` differs, and one names the other in its hreflang,
 * or both declare the same set of versions. The set counts because a page
 * often names itself under another of its URLs (`/fr/page-d-accueil` of `/fr`).
 */
function areVersions(site: SiteContext, [aUrl, a]: [string, SitePageInfo], [bUrl, b]: [string, SitePageInfo]): boolean {
  const targets = (info: SitePageInfo) => new Set(Object.values(info.hreflangOut).map((url) => landingKey(site, url)));
  const [ofA, ofB] = [targets(a), targets(b)];
  const [aNamesB, bNamesA] = [ofA.has(landingKey(site, bUrl)), ofB.has(landingKey(site, aUrl))];
  if (aNamesB && bNamesA) return true;
  if (!a.lang || !b.lang || a.lang.toLowerCase() === b.lang.toLowerCase()) return false;
  if (aNamesB || bNamesA) return true;
  return ofA.size > 1 && ofA.size === ofB.size && [...ofA].every((url) => ofB.has(url));
}

/** Whether two addresses differ only in a slash written twice: one page, which url-double-slash reports */
const isSameButForSlashes = (a: string, b: string): boolean => {
  const once = (url: string): string => url.replace(/(?<!:)\/{2,}/g, '/').replace(/\/$/, '');
  return once(a) === once(b);
};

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

    let versions = 0;
    const found = declared
      .map((entry) => ({
        ...entry,
        others: (duplicatesOf(site, context.url, entry.field, eligibility) ?? []).filter((url) => {
          if (isSameButForSlashes(context.url, url)) return false;
          const other = site.pages!.get(url);
          if (!other || !areVersions(site, [context.url, self], [url, other])) return true;
          versions++;
          return false;
        }),
      }))
      .filter((entry) => entry.others.length > 0);
    const shared = found.filter((entry) => {
      if (!('og' in entry)) return true;
      const og = found.find((other) => other.field === entry.og);
      if (!og || textKey(self[entry.field]) !== textKey(self[og.field])) return true;
      return entry.others.some((url) => !og.others.includes(url));
    });
    if (shared.length === 0) {
      const tags = declared.map((entry) => entry.tag).join(', ');
      return pass(ID, `${tags} ${declared.length === 1 ? 'is' : 'are'} unique across the crawl${versions > 0 ? ', versions of this page for other languages and regions aside' : ''}`);
    }
    const details: Record<string, unknown> = {};
    for (const entry of shared) {
      details[entry.field] = self[entry.field];
      details[entry.urls] = listedUrls(site, entry.others).urls;
    }
    return warn(ID, shared.map((entry) => `${entry.tag} is shared with ${counted(entry.others.length, 'other page')}`).join('; '), {
      ...details,
      recommendation: 'Write an og:title and og:description for each page, and a twitter:title and twitter:description where the page has them.',
    });
  },
});
