import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { counted } from '../count.js';

/**
 * Maximum number of URLs allowed per sitemap file (Google specification)
 */
const MAX_URLS = 50_000;

/**
 * Warning threshold for approaching the URL limit
 */
const WARN_THRESHOLD = 40_000;

/**
 * Count <url> tags in sitemap XML content using string matching
 */
function countSitemapUrls(content: string): number {
  let count = 0;
  let index = 0;
  const lowerContent = content.toLowerCase();
  const needle = '<url>';
  const needleAlt = '<url ';

  while (index < lowerContent.length) {
    const pos1 = lowerContent.indexOf(needle, index);
    const pos2 = lowerContent.indexOf(needleAlt, index);

    let foundAt = -1;
    if (pos1 === -1 && pos2 === -1) break;
    if (pos1 === -1) foundAt = pos2;
    else if (pos2 === -1) foundAt = pos1;
    else foundAt = Math.min(pos1, pos2);

    count++;
    index = foundAt + 1;
  }

  return count;
}

/** The address of a file without the number it carries: `products.xml`, `products1.xml` and `products-2.xml` are one series */
const seriesOf = (url: string): string => url.replace(/[-_]?\d*(\.xml(?:\.gz)?)(?=$|\?)/i, '$1');

/**
 * Whether a full file is one of a series that goes on in a file with room left:
 * the site splits its URLs already, and nothing is cut off.
 */
function goesOn(full: { url: string }, files: ReadonlyArray<{ url: string; urlCount: number }>): boolean {
  return files.some((file) => file.url !== full.url && file.urlCount > 0 && file.urlCount < MAX_URLS && seriesOf(file.url) === seriesOf(full.url));
}

/**
 * Rule: Sitemap URL Limit
 *
 * Validates that a sitemap file does not exceed the 50,000 URL limit
 * defined in the Sitemaps protocol specification. Sitemaps exceeding
 * this limit will be rejected by search engines.
 */
export const sitemapUrlLimitRule = defineRule({
  id: 'crawl-sitemap-url-limit',
  name: 'Sitemap URL Limit',
  description: 'Checks if sitemap exceeds the 50,000 URL limit per file',
  category: 'crawl',
  weight: 6,
  run: async (context: AuditContext) => {
    const { sitemapContent, sitemapDocuments } = context;

    if (!sitemapContent && !sitemapDocuments?.length) {
      return pass(
        'crawl-sitemap-url-limit',
        'No sitemap content available to check',
        { sitemapAvailable: false }
      );
    }

    // The limit is per file, and an index lists sitemaps rather than URLs:
    // judging developer.mozilla.org's index reported "0 URLs" for 67,000.
    const files = sitemapDocuments
      ? sitemapDocuments.filter((doc) => !doc.isIndex)
      : [{ url: 'sitemap', urlCount: countSitemapUrls(sitemapContent ?? ''), isIndex: false }];
    const skippedSitemaps = context.sitemapSkippedCount ?? 0;

    if (files.length === 0) {
      return notMeasured(
        'crawl-sitemap-url-limit',
        sitemapDocuments?.some((doc) => doc.isIndex)
          ? 'The sitemap is an index, and none of the sitemaps it lists could be fetched'
          : 'What answers at the address of the sitemap is not a sitemap, so there is no file to measure',
        { sitemapsChecked: 0, skippedSitemaps }
      );
    }

    const largest = files.reduce((max, doc) => (doc.urlCount > max.urlCount ? doc : max));
    const urlCount = largest.urlCount;
    const fromIndex = sitemapDocuments?.some((doc) => doc.isIndex) ?? false;
    const subject = fromIndex || files.length > 1 ? `Sitemap ${largest.url}` : 'Sitemap';

    const details = {
      urlCount,
      largestUrlCount: urlCount,
      largestSitemap: largest.url,
      sitemapsChecked: files.length,
      skippedSitemaps,
      maxAllowed: MAX_URLS,
      warnThreshold: WARN_THRESHOLD,
    };

    if (urlCount > MAX_URLS) {
      return fail(
        'crawl-sitemap-url-limit',
        `${subject} contains ${urlCount.toLocaleString()} URLs, exceeding the ${MAX_URLS.toLocaleString()} limit`,
        {
          ...details,
          impact: 'Search engines will reject sitemaps exceeding 50,000 URLs',
          recommendation: 'Split the sitemap into multiple files using a sitemap index',
        }
      );
    }

    const isSplit = urlCount === MAX_URLS && files.filter((file) => file.urlCount === MAX_URLS).every((file) => goesOn(file, files));
    if (urlCount === MAX_URLS && !isSplit && skippedSitemaps > 0) {
      return notMeasured(
        'crawl-sitemap-url-limit',
        `${subject} is full, with ${MAX_URLS.toLocaleString()} URLs. ${counted(skippedSitemaps, 'more sitemap')} of the site ${skippedSitemaps === 1 ? 'was' : 'were'} not read, so whether the list goes on in another file is not known`,
        details,
        'could-not-verify'
      );
    }
    if (urlCount > WARN_THRESHOLD && !isSplit) {
      return warn(
        'crawl-sitemap-url-limit',
        `${subject} contains ${urlCount.toLocaleString()} URLs, ${urlCount === MAX_URLS ? 'the most a file may hold' : `approaching the ${MAX_URLS.toLocaleString()} limit`}`,
        {
          ...details,
          recommendation: urlCount === MAX_URLS ? 'Put further URLs in another sitemap file' : 'Consider splitting into multiple sitemaps before reaching the limit',
        }
      );
    }

    return pass(
      'crawl-sitemap-url-limit',
      files.length > 1
        ? `Largest of ${files.length} sitemaps lists ${urlCount.toLocaleString()} URLs (within ${MAX_URLS.toLocaleString()} limit)${skippedSitemaps > 0 ? `; ${counted(skippedSitemaps, 'listed sitemap')} not fetched` : ''}`
        : `${subject} contains ${urlCount.toLocaleString()} URLs (within ${MAX_URLS.toLocaleString()} limit)`,
      details
    );
  },
});
