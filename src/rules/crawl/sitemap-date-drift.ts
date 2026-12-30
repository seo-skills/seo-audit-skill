import { oncePerList } from '../../site/groups.js';
import type { AuditContext, SitemapEntry } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { isTrackingParam } from '../url/tracking-params.js';
import { siteAddress } from '../../site/address-scheme.js';
import { siteOriginOf } from '../../crawler/robots.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { extractJsonLdScripts, extractTypedItems } from '../schema/utils.js';

function day(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = value.match(/\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : null;
}

/** The same moment on the UTC calendar, where the value carries a time and an offset */
function utcDay(value: unknown): string | null {
  if (typeof value !== 'string' || !/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim())) return null;
  const time = Date.parse(value.trim());
  return Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10);
}

/** One address however its scheme, `www.`, last slash, tracking parameters or fragment are written: `/?profile=ada` is another page than `/`; what is no URL is only itself */
function resourceKey(url: string, home: string): string {
  try {
    const { origin, pathname, searchParams } = new URL(url);
    for (const name of [...searchParams.keys()]) if (isTrackingParam(name)) searchParams.delete(name);
    searchParams.sort();
    const query = searchParams.size > 0 ? `?${searchParams}` : '';
    return siteAddress(origin + (pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname) + query, home);
  } catch {
    return `not a URL: ${url}`;
  }
}

/** What the markup's lists hold: an event in an `ItemList` has a date of its own, which is not the page's */
function entriesOfLists(data: unknown, inList = false, found = new Set<object>()): Set<object> {
  if (!data || typeof data !== 'object') return found;
  if (inList) found.add(data);
  for (const [key, value] of Object.entries(data)) entriesOfLists(value, inList || key === 'itemListElement', found);
  return found;
}

/** The sitemap's first entry for each address, once for all the pages of a run */
const entriesByResource = oncePerList((entries: SitemapEntry[], home: string) => {
  const byResource = new Map<string, SitemapEntry>();
  for (const entry of entries) {
    const key = resourceKey(entry.loc, home);
    if (!byResource.has(key)) byResource.set(key, entry);
  }
  return byResource;
});

/**
 * Rule: Sitemap lastmod versus schema dateModified
 *
 * When both dates exist and name different days, one of them is wrong.
 * A page with only one of the two dates passes. A missing sitemap is unmeasured.
 */
export const sitemapDateDriftRule = defineRule({
  id: 'crawl-sitemap-date-drift',
  name: 'Sitemap Date Drift',
  description: 'Checks that sitemap lastmod and schema dateModified fall on the same day',
  category: 'crawl',
  weight: 4,
  run: (context: AuditContext) => {
    if (!context.sitemapEntries) {
      return notMeasured(
        'crawl-sitemap-date-drift',
        'Sitemap entries were not fetched, so lastmod cannot be compared with dateModified'
      );
    }

    let modified: string | null = null;
    let modifiedUtc: string | null = null;
    for (const script of extractJsonLdScripts(context.$)) {
      const listed = entriesOfLists(script);
      for (const item of extractTypedItems(script)) {
        if (listed.has(item.data)) continue;
        modified = day(item.data.dateModified);
        modifiedUtc = utcDay(item.data.dateModified);
        if (modified) break;
      }
      if (modified) break;
    }

    // The markup is of the page that answered, which `/account` leading to
    // `/account/login/` is not
    const home = siteOriginOf(context);
    const entry = entriesByResource(context.sitemapEntries, home).get(resourceKey(finalUrlOf(context), home));
    const lastmod = day(entry?.lastmod);

    if (!modified || !lastmod) {
      return pass('crawl-sitemap-date-drift', 'No lastmod and dateModified pair to compare', {
        modified,
        lastmod,
      });
    }

    // One system may write the local day and the other the UTC day
    const same = [modified, modifiedUtc].some((date) => date !== null && [lastmod, utcDay(entry?.lastmod)].includes(date));
    if (same) {
      return pass('crawl-sitemap-date-drift', `lastmod and dateModified are both ${lastmod}`, {
        modified,
        lastmod,
      });
    }

    return warn(
      'crawl-sitemap-date-drift',
      `Sitemap lastmod ${lastmod} disagrees with schema dateModified ${modified}`,
      {
        modified,
        lastmod,
        recommendation: 'Make lastmod and dateModified the same day, or stop publishing the one that is stale.',
      }
    );
  },
});
