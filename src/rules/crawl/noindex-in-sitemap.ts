import type { AuditContext, RuleResult, UrlObservation } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { getText } from '../../net/url-service.js';
import { MAX_SITEMAP_BYTES } from '../../net/fetch.js';
import { readRobotsTxt, robotsTxtUrlOf } from '../../crawler/robots.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { googleHeaderDirectives } from '../../indexability.js';

const RULE_ID = 'crawl-noindex-in-sitemap';

/**
 * Extracts the base URL (origin) from a full URL
 */
function getBaseUrl(url: string): string {
  try {
    const urlObj = new URL(url);
    return urlObj.origin;
  } catch {
    return url;
  }
}

/**
 * Normalize URL for comparison
 */
function normalizeUrl(url: string): string {
  try {
    const urlObj = new URL(url);
    // Normalize: lowercase host, remove trailing slash, remove query params for comparison
    let path = urlObj.pathname;
    if (path.length > 1 && path.endsWith('/')) {
      path = path.slice(0, -1);
    }
    return `${urlObj.protocol}//${urlObj.host.toLowerCase()}${path}`;
  } catch {
    return url.toLowerCase().replace(/\/$/, '');
  }
}

/**
 * Check if page has noindex directive
 */
function hasNoindex($: AuditContext['$'], headers: Record<string, string>): boolean {
  // Check meta robots
  const robotsMeta = $('meta[name="robots"]').attr('content') || '';
  if (/noindex/i.test(robotsMeta)) {
    return true;
  }

  // Check googlebot meta
  const googlebotMeta = $('meta[name="googlebot"]').attr('content') || '';
  if (/noindex/i.test(googlebotMeta)) {
    return true;
  }

  // Check X-Robots-Tag header
  const xRobotsTag = headers['x-robots-tag'] || headers['X-Robots-Tag'] || '';
  if (/noindex/i.test(xRobotsTag)) {
    return true;
  }

  return false;
}

/**
 * Extracts sitemap URLs from robots.txt content
 */
function extractSitemapUrlsFromRobotsTxt(content: string): string[] {
  const sitemapUrls: string[] = [];
  const lines = content.split('\n');

  for (const line of lines) {
    const trimmed = line.trim().toLowerCase();
    if (trimmed.startsWith('sitemap:')) {
      const url = line.substring(line.indexOf(':') + 1).trim();
      if (url) {
        sitemapUrls.push(url);
      }
    }
  }

  return sitemapUrls;
}

/**
 * Extracts URLs from sitemap XML content
 */
function extractUrlsFromSitemap(content: string): string[] {
  const urls: string[] = [];

  // Match <loc>...</loc> tags
  const locRegex = /<loc>\s*([^<]+)\s*<\/loc>/gi;
  let match;

  while ((match = locRegex.exec(content)) !== null) {
    const url = match[1].trim();
    if (url) {
      urls.push(url);
    }
  }

  return urls;
}

/**
 * Check if sitemap is a sitemap index
 */
function isSitemapIndex(content: string): boolean {
  return /<sitemapindex[\s>]/i.test(content);
}

/**
 * The page's own verdict: is this page noindex, and does the sitemap list it?
 */
async function judgePage(context: AuditContext): Promise<RuleResult> {
  const { $, headers } = context;
  // The noindex is the served page's, so the sitemap entry to look for is its URL
  const url = finalUrlOf(context);

  // First check if current page is noindexed
  const isNoindexed = hasNoindex($, headers);

  // If page is not noindexed, this rule passes (no conflict possible)
  if (!isNoindexed) {
    return pass(
      'crawl-noindex-in-sitemap',
      'Page is indexable (no noindex directive)',
      { isNoindexed: false }
    );
  }

  // Page is noindexed - now check if it's in the sitemap
  const baseUrl = getBaseUrl(url);
  const sitemapUrl = `${baseUrl}/sitemap.xml`;
  const robotsTxtUrl = robotsTxtUrlOf(context);

  // Try to fetch sitemap
  let sitemapContent: string | null = null;
  let fetchedSitemapUrl = sitemapUrl;

  try {
    const result = await getText(context, sitemapUrl, { maxBytes: MAX_SITEMAP_BYTES });
    if (result.statusCode === 200) {
      sitemapContent = result.html;
    }
  } catch {
    // Try from robots.txt
  }

  // If not found, try from robots.txt
  if (!sitemapContent) {
    try {
      const robotsResult = await readRobotsTxt(context);
      if (robotsResult.statusCode === 200) {
        const sitemapsInRobots = extractSitemapUrlsFromRobotsTxt(robotsResult.html);
        if (sitemapsInRobots.length > 0) {
          fetchedSitemapUrl = sitemapsInRobots[0];
          const result = await getText(context, fetchedSitemapUrl, { maxBytes: MAX_SITEMAP_BYTES });
          if (result.statusCode === 200) {
            sitemapContent = result.html;
          }
        }
      }
    } catch {
      // Could not fetch
    }
  }

  // If we can't get the sitemap, we can't check for conflict
  if (!sitemapContent) {
    return warn(
      'crawl-noindex-in-sitemap',
      'Page has noindex but could not verify sitemap status',
      {
        isNoindexed: true,
        sitemapChecked: false,
        checkedUrls: [sitemapUrl, robotsTxtUrl],
      }
    );
  }

  // Handle sitemap index - check first level sitemaps
  const isIndex = isSitemapIndex(sitemapContent);
  let allSitemapUrls: string[] = [];

  if (isIndex) {
    // Get URLs of child sitemaps
    const childSitemapUrls = extractUrlsFromSitemap(sitemapContent);
    // Fetch first child sitemap to check (limit HTTP requests)
    for (const childUrl of childSitemapUrls.slice(0, 3)) {
      try {
        const childResult = await getText(context, childUrl, { maxBytes: MAX_SITEMAP_BYTES });
        if (childResult.statusCode === 200 && !isSitemapIndex(childResult.html)) {
          const urls = extractUrlsFromSitemap(childResult.html);
          allSitemapUrls.push(...urls);
        }
      } catch {
        // Skip failed child sitemaps
      }
    }
  } else {
    allSitemapUrls = extractUrlsFromSitemap(sitemapContent);
  }

  // Normalize current URL for comparison
  const normalizedCurrentUrl = normalizeUrl(url);

  // Check if current URL is in sitemap
  const isInSitemap = allSitemapUrls.some(
    (sitemapEntry) => normalizeUrl(sitemapEntry) === normalizedCurrentUrl
  );

  if (isInSitemap) {
    return fail(
      'crawl-noindex-in-sitemap',
      'Page has noindex directive but is listed in sitemap (conflicting signals)',
      {
        isNoindexed: true,
        isInSitemap: true,
        sitemapUrl: fetchedSitemapUrl,
        isSitemapIndex: isIndex,
        impact: 'Sitemaps indicate pages should be indexed; noindex contradicts this',
        recommendation: 'Either remove the page from sitemap or remove the noindex directive',
      }
    );
  }

  return pass(
    'crawl-noindex-in-sitemap',
    'Page has noindex and is not in sitemap (consistent)',
    {
      isNoindexed: true,
      isInSitemap: false,
      sitemapUrl: fetchedSitemapUrl,
      urlsChecked: allSitemapUrls.length,
    }
  );
}

/** How many noindexed sitemap URLs to list in details before truncating */
const MAX_LISTED = 10;

/** What the sitemap URLs the crawl only status-checked said about indexing */
interface CheckedOnlyReading {
  /** URLs whose 2xx answer carried noindex or none for Google in X-Robots-Tag */
  noindexed: Array<{ url: string; xRobotsTag: string }>;
  /** URLs that answered 2xx, so their headers speak for a page */
  judged: number;
  /** Checks that got no answer: could not verify */
  notVerified: number;
}

/** One reading per crawl: every page of it reads the same checks */
const readings = new WeakMap<Map<string, UrlObservation>, CheckedOnlyReading>();

/**
 * Read the sitemap URLs a crawl did not reach but checked. Only the first
 * response's headers exist (the body was never read), so only an
 * X-Robots-Tag naming `noindex` or `none`, for every crawler or for
 * googlebot, counts. A redirect or an error is not a page: its headers say
 * nothing about one, and crawl-sitemap-non-200 reports its status.
 */
function readCheckedOnly(observed: Map<string, UrlObservation>): CheckedOnlyReading {
  const cached = readings.get(observed);
  if (cached) return cached;
  const reading: CheckedOnlyReading = { noindexed: [], judged: 0, notVerified: 0 };
  for (const [url, observation] of observed) {
    if (observation.rateLimited || observation.status === 0) {
      reading.notVerified++;
      continue;
    }
    if (observation.status < 200 || observation.status >= 300) continue;
    reading.judged++;
    const directives = googleHeaderDirectives(observation.xRobotsTag);
    if (directives.includes('noindex') || directives.includes('none')) {
      reading.noindexed.push({ url, xRobotsTag: observation.xRobotsTag ?? '' });
    }
  }
  readings.set(observed, reading);
  return reading;
}

/**
 * Fold the sitemap URLs a crawl only checked into the page's verdict.
 *
 * Such a URL is not a page and has no result of its own, so what it says is
 * a site-wide finding, reported on every page of the crawl, as
 * crawl-sitemap-non-200 reports a listed URL that answered 404. The page's
 * own failure comes first. When the time limit stopped the checks short and
 * nothing failed, the rule could not verify the URLs nobody asked. With the
 * checks off, the page is judged alone.
 */
function withCheckedOnly(context: AuditContext, own: RuleResult): RuleResult {
  const checks = context.site?.sitemapChecks;
  if (!checks) return own;
  const observed = context.site?.sitemapStatusByUrl;
  const reading = observed ? readCheckedOnly(observed) : { noindexed: [], judged: 0, notVerified: 0 };
  const details = {
    ...own.details,
    sitemapOnly: {
      enabled: checks.enabled,
      checked: checks.checked,
      notChecked: checks.notChecked,
      judgedByHeaders: reading.judged,
      notVerifiedCount: reading.notVerified,
      noindexCount: reading.noindexed.length,
      noindexUrls: reading.noindexed.slice(0, MAX_LISTED),
    },
  };
  const found = reading.noindexed.length;
  const foundText = `${found} sitemap URL(s) the crawl did not reach answer noindex in their X-Robots-Tag header`;

  if (own.status === 'fail') {
    return { ...own, message: found > 0 ? `${own.message}; ${foundText}` : own.message, details };
  }
  if (found > 0) {
    return fail(RULE_ID, foundText, {
      ...details,
      impact: 'Sitemaps indicate pages should be indexed; noindex contradicts this',
      recommendation: 'Either remove these URLs from the sitemap or remove the noindex directive',
    });
  }
  if (checks.enabled && checks.notChecked > 0) {
    return notMeasured(
      RULE_ID,
      `Checked ${checks.checked} of ${checks.checked + checks.notChecked} sitemap URLs the crawl did not reach before the time limit` +
        (own.status === 'warn' ? `; ${own.message}` : ''),
      details,
      'could-not-verify'
    );
  }
  return { ...own, details };
}

/**
 * Rule: Noindex in Sitemap
 *
 * Detects when the current page has a noindex directive but is listed
 * in the sitemap. This creates conflicting signals for search engines.
 *
 * In a crawl, also reads the sitemap URLs the crawl did not reach but
 * status-checked (`check_sitemap_urls`): one whose first answer was a 2xx
 * with an X-Robots-Tag `noindex` or `none` for Google is a finding on every
 * page, since it has no page of its own (see `withCheckedOnly`).
 */
export const noindexInSitemapRule = defineRule({
  id: RULE_ID,
  name: 'Noindex in Sitemap',
  description: 'Flags a noindex page, or a noindex URL a crawl checked, that the sitemap still lists',
  category: 'crawl',
  weight: 15,
  run: async (context: AuditContext) => withCheckedOnly(context, await judgePage(context)),
});
