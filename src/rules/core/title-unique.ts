import type { AuditContext, RuleOptionValues, SiteContext, SitePageInfo } from '../../types.js';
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

/** A path as every copy of one page writes it: `/guide.html`, `/guide/index.html` and `/guide` alike */
function pagePath(url: string): string {
  const { host, pathname, search } = new URL(url);
  return `${host}${pathname.replace(/\/index(?:\.\w+)?$/i, '').replace(/\.html?$/i, '').replace(/\/+$/, '')}${search}`.toLowerCase();
}

/** The language of a `lang` value without its region: `pt` of `pt-BR` */
const language = (info: SitePageInfo | undefined) => /^[a-z]+/.exec(info?.lang?.trim().toLowerCase() ?? '')?.[0];

/** What to do about pages that share a title: other languages and second addresses of one page need no other title */
function advice(site: SiteContext, url: string, others: string[]): string {
  const own = site.pages?.get(site.normalize(url));
  const copies = others.every((other) => {
    const info = site.pages?.get(site.normalize(other));
    return pagePath(other) === pagePath(url) || (own?.contentHash !== undefined && info?.contentHash === own.contentHash);
  });
  if (copies) return 'These addresses hold the same page: redirect them to one address, or name that one as the canonical of each';
  const lang = language(own);
  const translations = others.every((other) => {
    const theirs = language(site.pages?.get(site.normalize(other)));
    return lang !== undefined && theirs !== undefined && theirs !== lang;
  });
  if (translations) return 'These pages are in other languages: if they are versions of this page, name them in hreflang; else give each a title of its own';
  return 'Create unique, descriptive titles for each page (e.g., "Page Topic | Brand Name")';
}

/** An inline script that writes the title: the one a visitor sees may differ from the one served */
const WRITES_TITLE = /\bdocument\.title\s*=(?!=)|\$\(\s*document\s*\)\.(?:prop|attr)\(\s*["']title["']\s*,/;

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
      const listed = listedUrls(site, others);
      const scripted = !context.rendered$ && $('script:not([src])').toArray().some((el) => WRITES_TITLE.test($(el).text()));
      const where = scripted ? ', in the HTML the server sends; a script on this page writes another title, which was not read' : '';
      return warn('core-title-unique', `Duplicate title found on ${others.length + 1} pages${where}`, {
        title,
        duplicateUrls: listed.urls,
        duplicateCount: listed.total,
        impact: 'Pages that share a title compete for the same query and look identical in results',
        ...(scripted && { writtenByScript: true }),
        recommendation: advice(site, url, others),
      });
    }

    return pass('core-title-unique', 'Page title is unique', { title, url });
  },
});
