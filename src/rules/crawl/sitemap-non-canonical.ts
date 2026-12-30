import { oncePerList, pageOutcome } from '../../site/groups.js';
import type { AuditContext, SiteContext, SitePageInfo, UrlObservation } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { sitemapUnread } from '../sitemap-text.js';
import { canonicalFromLinkHeader } from '../../pages/indexability.js';
import { canonicalLanding, canonicalWasAsked, landingKey } from '../../site/redirect-aliases.js';
import { crawledKeyOf, sitemapCheckOf } from '../../site/address-scheme.js';
import { sitemapUrlRedirects } from './sitemap-non-200.js';
import { counted } from '../count.js';
import { comparableUrl } from './comparable-url.js';

const MAX_LISTED = 10;

interface CanonicalisedEntry {
  url: string;
  canonical: string;
}

/** The sitemap's URLs against the canonicals of the crawl, once for all its pages */
const crossReference = oncePerList((sitemapUrls: string[], site: SiteContext) => {
  const pages = site.pages ?? new Map<string, SitePageInfo>();
  const canonicalised: CanonicalisedEntry[] = [];
  let checked = 0;
  let notCrawled = 0;
  let headersOnly = 0;
  let redirected = 0;
  let noPage = 0;
  const seen = new Set<string>();
  // A canonical that redirects back to the URL is crawl-canonical-redirect's
  // finding: the sitemap names the right one of the two
  const elsewhere = (canonical: string, url: string) => canonicalLanding(site, canonical) !== landingKey(site, url);
  // The page may have been crawled on the other form of the site's host, and
  // still name the very address the sitemap lists
  const isListed = (canonical: string, url: string) => comparableUrl(canonical) === comparableUrl(url);

  for (const url of sitemapUrls) {
    // The scheme alone is crawl-sitemap-domain's finding, so the canonical is
    // held against the address the page was crawled under
    const key = crawledKeyOf(site, url);
    // One address, however often and in whichever form the sitemap lists it
    const address = pages.has(key) ? key : comparableUrl(url);
    if (seen.has(address)) continue;
    seen.add(address);
    const info = pages.get(key);
    if (!info) {
      const checked = sitemapCheckOf(site, url);
      const canonical = checked && headerCanonical(checked.answer, checked.asked);
      if (canonical !== undefined) headersOnly++;
      if (canonical !== undefined && elsewhere(canonical, checked!.asked) && !isListed(canonical, url)) {
        canonicalised.push({ url, canonical });
        continue;
      }
      notCrawled++;
      continue;
    }
    // An error page names no canonical for the page that is missing; crawl-sitemap-non-200 reports it
    if (pageOutcome(info) !== 'ok') {
      noPage++;
      continue;
    }
    // Its record holds the canonical of the page it leads to, not its own
    if (sitemapUrlRedirects(site, url)) {
      redirected++;
      continue;
    }
    checked++;

    if (typeof info.canonical !== 'string') {
      continue;
    }

    if (elsewhere(info.canonical, key) && !isListed(info.canonical, url)) {
      canonicalised.push({ url, canonical: info.canonical });
    }
  }
  const notAsked = canonicalised.filter(({ canonical }) => !canonicalWasAsked(site, canonical)).length;
  return { canonicalised, notAsked, checked, notCrawled, headersOnly, redirected, noPage };
});

/**
 * A sitemap URL the crawl only status-checked has no HTML to read, but its
 * first response may still name a canonical in the HTTP `Link` header. One
 * that answered 2xx with a canonical elsewhere is reported; one without
 * proves nothing, so it never counts as checked.
 *
 * A URL that redirects is not a canonicalised one: the crawl's record of it is
 * the page it leads to. crawl-sitemap-non-200 reports it, and it is left out
 * of the checked count here (`redirectedCount`). So is one that answered with an
 * error: its page is not the one the sitemap means (`errorPageCount`).
 */
export const sitemapNonCanonicalRule = defineRule({
  id: 'crawl-sitemap-non-canonical',
  name: 'Canonicalised URLs in Sitemap',
  description:
    'Flags sitemap URLs whose canonical link element resolves to a different URL',
  category: 'crawl',
  weight: 7,
  run: (context: AuditContext) => {
    const site = context.site;
    const pages = site?.pages;
    const sitemapUrls = context.sitemapUrls;

    if (!site || !pages) {
      return notMeasured(
        'crawl-sitemap-non-canonical',
        'Per-page crawl data needs a multi-page crawl - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    if (!sitemapUrls || sitemapUrls.length === 0) {
      const unread = sitemapUnread('crawl-sitemap-non-canonical', context);
      if (unread) return unread;
      return notMeasured(
        'crawl-sitemap-non-canonical',
        'No sitemap URLs available to cross-reference against canonicals'
      );
    }

    const { canonicalised, notAsked, checked, notCrawled, headersOnly, redirected, noPage } = crossReference(sitemapUrls, site);

    const details = {
      sitemapUrlCount: sitemapUrls.length,
      checkedCount: checked,
      notCrawledCount: notCrawled,
      headerCanonicalCount: headersOnly,
      redirectedCount: redirected,
      ...(noPage > 0 && { errorPageCount: noPage }),
      canonicalisedCount: canonicalised.length,
      canonicalisedUrls: canonicalised.slice(0, MAX_LISTED),
      ...(notAsked > 0 && { targetsNotAsked: notAsked }),
    };

    if (canonicalised.length > 0) {
      return fail(
        'crawl-sitemap-non-canonical',
        `${counted(canonicalised.length, 'sitemap URL canonicalises', 'sitemap URLs canonicalise')} to a different URL`,
        {
          ...details,
          impact:
            'The sitemap asks crawlers to index URLs the pages themselves disown, so the entries are ignored and the intended targets may be missing from the sitemap.',
          recommendation: `List the canonical targets in the sitemap instead of URLs that canonicalise away.${
            notAsked === 0
              ? ''
              : ` What ${notAsked === canonicalised.length ? 'the targets answer' : `${notAsked} of the targets answer`} was not asked, so check that first: where a target redirects back to the listed URL, the sitemap is right and the canonical is what to change.`
          }`,
        }
      );
    }

    if (checked + headersOnly === 0) {
      return notMeasured(
        'crawl-sitemap-non-canonical',
        `The canonical of none of the ${counted(sitemapUrls.length, 'sitemap URL')} was read: ${notCrawled} not crawled, ${redirected} redirected${noPage > 0 ? `, ${noPage} answered with no page` : ''}`,
        details,
        'not-compared'
      );
    }

    return pass(
      'crawl-sitemap-non-canonical',
      `No sitemap URLs canonicalise to a different URL (${checked} checked)`,
      details
    );
  },
});

/**
 * The canonical a status-checked sitemap URL named in its `Link` header,
 * when its first response was a 2xx (a redirect's headers say nothing about
 * a page)
 */
function headerCanonical(observation: UrlObservation, url: string): string | undefined {
  if (observation.status < 200 || observation.status >= 300) return undefined;
  return canonicalFromLinkHeader(observation.link, url);
}
