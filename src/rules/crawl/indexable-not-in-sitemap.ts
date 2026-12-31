import type { AuditContext, SiteContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { sitemapUnread } from '../sitemap-text.js';
import { duplicatesOf, pageEligibility } from '../../site/groups.js';
import { landingKey } from '../../site/redirect-aliases.js';
import { homeOf, siteAddress } from '../../site/address-scheme.js';
import { describeSitemapGaps } from '../../crawler/sitemap.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isWebflowPage } from '../links/linked-by-design.js';

const ID = 'crawl-indexable-not-in-sitemap';

/** The sitemap's URLs in the site's key form, http and https, and the site's host with and without www., read as one; built once per crawl */
const listedCache = new WeakMap<SiteContext, { sitemapUrls: string[]; listed: Set<string> }>();

function listed(site: SiteContext, sitemapUrls: string[]): Set<string> {
  const cached = listedCache.get(site);
  if (cached && cached.sitemapUrls === sitemapUrls) return cached.listed;
  const set = new Set<string>();
  for (const url of sitemapUrls) {
    try {
      set.add(siteAddress(site.normalize(url), homeOf(site)));
    } catch {
      // A malformed sitemap URL lists nothing
    }
  }
  listedCache.set(site, { sitemapUrls, listed: set });
  return set;
}

/**
 * Rule: a page search engines can index is in the sitemap
 *
 * The reverse of crawl-sitemap-orphan-urls. A page that returns 200, is
 * indexable, names itself as canonical and is not a later page of a series
 * is one the site wants found; leaving it out of the sitemap leaves its
 * discovery to links alone.
 */
export const indexableNotInSitemapRule = defineRule({
  id: ID,
  name: 'Indexable Page In Sitemap',
  description: 'Checks that crawled pages search engines can index are listed in the XML sitemap',
  category: 'crawl',
  weight: 5,
  advisory: true,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(ID, 'Needs a crawl to compare pages with the sitemap - run with --crawl', undefined, 'needs-crawl');
    }
    const sitemapUrls = context.sitemapUrls ?? [];
    if (sitemapUrls.length === 0) {
      const unread = sitemapUnread(ID, context);
      if (unread) return unread;
      return notMeasured(ID, 'No sitemap was found (technical-sitemap-exists reports it)', undefined, 'not-applicable');
    }
    // A page in a sitemap that was never read would be flagged wrongly
    if (context.sitemapComplete === false || (context.sitemapSkippedCount ?? 0) > 0) {
      const why = describeSitemapGaps(context.sitemapGaps ?? []) || `${context.sitemapSkippedCount} sitemaps were not read`;
      return notMeasured(ID, `The sitemap could not be read in full (${why})`, undefined, 'could-not-verify');
    }
    const eligible = pageEligibility(site, context.url);
    if (!eligible.eligible) {
      return notMeasured(ID, `Not checked: ${eligible.reason}`, undefined, 'not-compared');
    }

    if (isWebflowPage(finalUrlOf(context))) return notMeasured(ID, 'Not checked: a later page of a paginated series', undefined, 'not-compared');

    // Listed under the address that serves it, or the one asked for. A listing
    // under http://, or on the other form of the host, is crawl-sitemap-domain's finding
    const inSitemap = listed(site, sitemapUrls);
    if ([site.normalize(context.url), landingKey(site, context.url)].some((key) => inSitemap.has(siteAddress(key, homeOf(site))))) {
      return pass(ID, 'The page is listed in the sitemap');
    }
    // A second address of one page: listing both would ask for the duplicate
    const same = duplicatesOf(site, context.url, 'exactContent') ?? [];
    return warn(ID, 'An indexable page is missing from the sitemap', {
      url: context.url,
      ...(same.length > 0 && { sameContentAt: same.slice(0, 5) }),
      recommendation:
        same.length > 0
          ? `The same content is at ${same[0]}: choose one address, redirect or canonicalise the other to it, and list only that one in the XML sitemap.`
          : 'Add the page to the XML sitemap, or noindex it if it should not be found.',
    });
  },
});
