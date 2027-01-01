import type { AuditContext, RuleOptionValues } from '../../types.js';
import type { CheerioAPI } from 'cheerio';
import { countWords, extractMainContent } from './utils/text-extractor.js';
import { LITTLE_TEXT, textIsInScript } from './utils/unread-page.js';
import { defineRule, pass, fail, notMeasured, readRuleOptions } from '../define-rule.js';
import {
  ELIGIBILITY_RULE_OPTIONS,
  duplicatesOf,
  eligibilityFrom,
  listedUrls,
  pageEligibility,
  textKey,
} from '../../site/groups.js';
import { knownEnd } from '../../site/first-hops.js';

/**
 * Whether the served HTML holds none of what this page is about: no text but the
 * menu and the footer, or a framework's data in place of it. Pages alike in the rest may
 * still show different things.
 */
function holdsNoContent($: CheerioAPI): boolean {
  if (textIsInScript($)) return true;
  const words = countWords(extractMainContent($));
  return words === 0 || (words < LITTLE_TEXT && $('script#__NEXT_DATA__').length > 0);
}

/**
 * Rule: Detect exact duplicate content across crawled pages
 *
 * Exact duplicate content across multiple URLs confuses search engines
 * about which page to index and rank. It dilutes link equity and can
 * result in the wrong page appearing in search results. Compares a hash of
 * each eligible page's visible text; every page in a duplicate group is
 * flagged.
 */
export const duplicateExactRule = defineRule({
  id: 'content-duplicate-exact',
  name: 'Exact Duplicate Content',
  description: 'Detects exact duplicate content across crawled pages using content hashing',
  category: 'content',
  weight: 8,
  options: ELIGIBILITY_RULE_OPTIONS,
  run: async (context: AuditContext, options?: RuleOptionValues) => {
    const { url } = context;
    const eligibility = eligibilityFrom(readRuleOptions(duplicateExactRule, options));

    if (!context.site?.pages) {
      return notMeasured(
        'content-duplicate-exact',
        'Duplicate content detection needs other pages to compare against - run with --crawl',
        undefined,
        'needs-crawl'
      );
    }

    const eligible = pageEligibility(context.site, url, eligibility);
    if (!eligible.eligible) {
      return notMeasured('content-duplicate-exact', `Not compared: ${eligible.reason}`, undefined, 'not-compared');
    }

    const others = duplicatesOf(context.site, url, 'exactContent', eligibility);
    if (others === undefined) {
      return pass('content-duplicate-exact', 'Page has insufficient content for duplicate detection', {
        url,
        reason: 'skipped',
      });
    }

    if (others.length > 0) {
      if (holdsNoContent(context.$)) {
        const pages = context.site.pages;
        const title = textKey(pages.get(context.site.normalize(url))?.title);
        // One page under two addresses names itself the same on both
        if (!others.some((other) => textKey(pages.get(other)?.title) === title)) {
          return notMeasured(
            'content-duplicate-exact',
            `Not compared: the HTML holds none of this page's own text, and ${others.length === 1 ? 'the page' : 'the pages'} with the same menu and footer ${others.length === 1 ? 'has another title' : 'have other titles'}`,
            { url, sameFrame: listedUrls(context.site, others).urls },
            'not-compared'
          );
        }
      }
      const listed = listedUrls(context.site, others);
      // Asked for at an address that redirects: the copy is the page it ends at
      const site = context.site;
      const ends = listed.urls.flatMap((from) => (knownEnd(site, from) === from ? [] : [{ url: from, endsAt: knownEnd(site, from) }]));
      const first = ends.find(({ url: from }) => from === listed.urls[0]);
      return fail(
        'content-duplicate-exact',
        `Exact duplicate content detected on ${others.length + 1} pages (matches ${first ? `${first.endsAt}, where ${first.url} redirects` : listed.urls[0]})`,
        {
          url,
          duplicateOf: listed.urls[0],
          duplicateUrls: listed.urls,
          duplicateCount: listed.total,
          ...(ends.length > 0 && { redirectedCopies: ends }),
          impact: 'Identical pages compete for the same queries and split the links that point at them',
          recommendation:
            'Consolidate duplicate pages using canonical tags, 301 redirects, or by removing the duplicate. Ensure each URL serves unique content.',
        }
      );
    }

    return pass('content-duplicate-exact', 'Content is unique (no exact duplicates detected)', { url });
  },
});
