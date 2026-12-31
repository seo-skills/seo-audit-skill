import type { AuditContext, RuleOptionValues, SiteContext, SitePageInfo } from '../../types.js';
import { defineRule, pass, warn, notMeasured, readRuleOptions } from '../define-rule.js';
import { ELIGIBILITY_RULE_OPTIONS, addressOf, areAlternates, duplicatesOf, eligibilityFrom, pageEligibility } from '../../site/groups.js';
import type { CheerioAPI } from 'cheerio';
import { isOffPage, visibleText } from '../a11y/visible-text.js';
import { writtenText } from './utils/text-extractor.js';

const nameKey = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Whether an H1 is only the name of the site, as its address or its structured data gives it */
function isSiteName(h1: string, page: SitePageInfo, url: string): boolean {
  const names = (page.schemaNodes ?? []).filter((node) => node.types.some((type) => type === 'WebSite' || type.endsWith('Organization'))).map((node) => node.name ?? '');
  if (URL.canParse(url)) names.push(new URL(url).hostname.replace(/^www\./, '').split('.')[0]);
  return names.some((name) => name !== '' && nameKey(name) === nameKey(h1));
}

/**
 * Whether two pages declare different languages. The site's name may head both;
 * a sentence that does was left untranslated. Pages that name each other in
 * hreflang are one page in two languages and need no different H1 at all: a
 * person's or a product's name is the same in both.
 */
function differInLanguage(site: SiteContext, url: string, other: string): boolean {
  const [a, b] = [site.pages?.get(url), site.pages?.get(other)];
  if (!a || !b) return false;
  const language = (lang: string | undefined): string | undefined => lang?.trim().toLowerCase().split(/[-_]/)[0] || undefined;
  return language(a.lang) !== undefined && language(b.lang) !== undefined && language(a.lang) !== language(b.lang);
}

/** What the H1s on the page say, each on one line */
const headingsOf = ($: CheerioAPI): string[] =>
  $('h1').toArray().filter((el) => !isOffPage($, el)).map((el) => visibleText(writtenText($, el)).replace(/\s+/g, ' ')).filter(Boolean);

/** An address without what a server adds to the same page: `/guide.html`, `/guide/index.html` */
const bareAddress = (url: string): string => url.replace(/(?:\/index)?\.html?(?=$|\?)/i, '').replace(/\/$/, '');

/** What to do depends on why the pages share an H1 */
function adviceFor(site: SiteContext, url: string, otherH1: string | undefined, others: readonly string[]): string {
  const hash = site.pages?.get(url)?.contentHash;
  const isCopy = (other: string): boolean => bareAddress(other) === bareAddress(url) || (hash !== undefined && site.pages?.get(other)?.contentHash === hash);
  if (others.every(isCopy)) return 'These addresses show one page: redirect to one of them, or name it as the canonical of the others. The H1 can stay.';
  if (otherH1) return `This page has another H1, "${otherH1}". Keep as H1 only the one that says what this page is about, and write what the pages share, such as the site's name in a logo, in another element.`;
  if (others.every((other) => differInLanguage(site, url, other))) {
    return 'The other pages are in another language. Where they are translations of this one, link the versions with hreflang; where the H1 was left untranslated, translate it.';
  }
  return 'Give each page a unique H1 that reflects its specific topic.';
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
    const h1 = visibleText(thisPage?.h1);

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

    const duplicateUrls = (duplicatesOf(site, url, 'h1', eligibility) ?? []).filter(
      (other) => !areAlternates(site, url, other) && !(isSiteName(h1, thisPage, url) && differInLanguage(site, url, other))
    );

    if (duplicateUrls.length > 0) {
      const own = headingsOf(context.$).find((text) => text !== h1.replace(/\s+/g, ' '));
      return warn(
        'content-duplicate-h1',
        `${own ? `The first H1 of this page, "${h1}",` : "This page's H1"} is identical to ${duplicateUrls.length === 1 ? 'that of 1 other crawled page' : `that of ${duplicateUrls.length} other crawled pages`}`,
        {
          url: context.url,
          h1,
          duplicateCount: duplicateUrls.length,
          duplicateUrls: duplicateUrls.slice(0, 10).map((other) => addressOf(site, other)),
          pagesCrawled: site.pageCount,
          impact:
            'Identical H1s across pages suggest templated or duplicated content and blur the topical difference between URLs.',
          ...(own && { otherH1: own }),
          recommendation: adviceFor(site, url, own, duplicateUrls),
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
