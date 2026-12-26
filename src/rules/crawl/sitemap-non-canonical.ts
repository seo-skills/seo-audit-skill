import { oncePerList } from '../../site/groups.js';
import type { AuditContext, SiteContext, SitePageInfo } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { canonicalFromLinkHeader } from '../../indexability.js';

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

  for (const url of sitemapUrls) {
    const key = site.normalize(url);
    const info = pages.get(key);
    if (!info) {
      const canonical = headerCanonical(site, url);
      if (canonical !== undefined) headersOnly++;
      if (canonical !== undefined && site.normalize(canonical) !== key) {
        canonicalised.push({ url, canonical });
        continue;
      }
      notCrawled++;
      continue;
    }
    checked++;

    if (typeof info.canonical !== 'string') {
      continue;
    }

    if (site.normalize(info.canonical) !== key) {
      canonicalised.push({ url, canonical: info.canonical });
    }
  }
  return { canonicalised, checked, notCrawled, headersOnly };
});

/**
 * A sitemap URL the crawl only status-checked has no HTML to read, but its
 * first response may still name a canonical in the HTTP `Link` header. One
 * that answered 2xx with a canonical elsewhere is reported; one without
 * proves nothing, so it never counts as checked.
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
      return notMeasured(
        'crawl-sitemap-non-canonical',
        'No sitemap URLs available to cross-reference against canonicals'
      );
    }

    const { canonicalised, checked, notCrawled, headersOnly } = crossReference(sitemapUrls, site);

    const details = {
      sitemapUrlCount: sitemapUrls.length,
      checkedCount: checked,
      notCrawledCount: notCrawled,
      headerCanonicalCount: headersOnly,
      canonicalisedCount: canonicalised.length,
      canonicalisedUrls: canonicalised.slice(0, MAX_LISTED),
    };

    if (canonicalised.length > 0) {
      return fail(
        'crawl-sitemap-non-canonical',
        `${canonicalised.length} sitemap URL(s) canonicalise to a different URL`,
        {
          ...details,
          impact:
            'The sitemap asks crawlers to index URLs the pages themselves disown, so the entries are ignored and the intended targets may be missing from the sitemap.',
          recommendation:
            'List the canonical targets in the sitemap instead of URLs that canonicalise away.',
        }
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
function headerCanonical(site: SiteContext, url: string): string | undefined {
  const observation = site.sitemapStatusByUrl?.get(url);
  if (!observation || observation.status < 200 || observation.status >= 300) return undefined;
  return canonicalFromLinkHeader(observation.link, url);
}
