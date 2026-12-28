import { oncePerList } from '../../site/groups.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { readSitemap } from '../sitemap-text.js';
import { readRobotsTxt, robotsTxtUrlOf, siteOriginOf } from '../../crawler/robots.js';
import { notToldFromLoopback } from '../loopback.js';
import { ignoringScheme } from '../../site/address-scheme.js';
import { counted } from '../count.js';

/**
 * Get hostname from URL
 */
function getHostname(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

const MAX_LISTED = 10;

/** The hosts a sitemap names, each with how many URLs and the first of them, once for all the pages of a run */
const hostsOf = oncePerList((sitemapUrls: string[], _: undefined) => {
  const hosts = new Map<string, { count: number; first: Array<{ url: string; at: number }> }>();
  sitemapUrls.forEach((url, at) => {
    const hostname = getHostname(url);
    if (!hostname) return;
    let host = hosts.get(hostname);
    if (!host) hosts.set(hostname, (host = { count: 0, first: [] }));
    if (++host.count <= MAX_LISTED) host.first.push({ url, at });
  });
  return hosts;
});

/** The http:// addresses of an https site that its sitemap lists, once for all the pages of a run */
const plainHttpOf = oncePerList((sitemapUrls: string[], origin: string) => {
  const found = { count: 0, first: [] as string[] };
  if (!origin.startsWith('https:')) return found;
  for (const url of sitemapUrls) {
    if (!/^http:/i.test(url) || !URL.canParse(url) || new URL(ignoringScheme(url)).origin !== origin) continue;
    if (++found.count <= MAX_LISTED) found.first.push(url);
  }
  return found;
});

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
 * Rule: Sitemap Domain Validation
 *
 * Validates that all URLs in the sitemap belong to the expected domain.
 * Search engines will ignore URLs that don't match the sitemap's domain.
 * An https site whose sitemap lists its http:// addresses is warned here, once:
 * the checks that compare the sitemap with the crawl read the two as one.
 */
export const sitemapDomainRule = defineRule({
  id: 'crawl-sitemap-domain',
  name: 'Sitemap Domain Validation',
  description: 'Flags sitemap entries whose host differs from the audited site, and http:// entries of an https site',
  category: 'crawl',
  weight: 15,
  run: async (context: AuditContext) => {
    const baseUrl = siteOriginOf(context);
    const expectedHostname = getHostname(baseUrl);

    if (!expectedHostname) {
      return fail(
        'crawl-sitemap-domain',
        'Could not determine expected domain from URL',
        { url: context.url }
      );
    }

    // Also accept www and non-www variants
    const acceptableHostnames = new Set<string>();
    acceptableHostnames.add(expectedHostname);
    if (expectedHostname.startsWith('www.')) {
      acceptableHostnames.add(expectedHostname.substring(4));
    } else {
      acceptableHostnames.add('www.' + expectedHostname);
    }

    const sitemapUrl = `${baseUrl}/sitemap.xml`;
    const robotsTxtUrl = robotsTxtUrlOf(context);

    let sitemapUrls: string[];
    let isIndex: boolean;
    let fetchedSitemapUrl = sitemapUrl;

    if (context.sitemapContent !== undefined && context.sitemapUrls) {
      // The auditor already loaded every page URL, through any index. The
      // root alone would be the index, whose <loc>s are sitemap files, not
      // pages: "All 10 sitemap URLs" on developer.mozilla.org's 67,325.
      sitemapUrls = context.sitemapUrls;
      isIndex = context.sitemapIsIndex ?? false;
      fetchedSitemapUrl = context.sitemapDocuments?.[0]?.url ?? sitemapUrl;
    } else {
      // Try to fetch sitemap
      let sitemapContent: string | null = null;
      let broken = false;

      try {
        const reading = await readSitemap(context, sitemapUrl);
        sitemapContent = reading.xml;
        broken = reading.xml === null && reading.problem === 'broken-gzip';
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
              const reading = await readSitemap(context, fetchedSitemapUrl);
              sitemapContent = reading.xml;
              broken ||= reading.xml === null && reading.problem === 'broken-gzip';
            }
          }
        } catch {
          // Could not fetch
        }
      }

      if (!sitemapContent) {
        const checked = { checkedUrls: [sitemapUrl, robotsTxtUrl] };
        // No sitemap names no foreign host; that there is none is one finding, not two
        if (!broken) return notMeasured('crawl-sitemap-domain', 'No sitemap was found (technical-sitemap-exists reports it)', checked, 'not-applicable');
        return warn('crawl-sitemap-domain', 'The sitemap is a gzip file that cannot be unpacked, so its URLs were not checked', checked);
      }

      // Extract URLs from sitemap
      sitemapUrls = extractUrlsFromSitemap(sitemapContent);
      isIndex = isSitemapIndex(sitemapContent);
    }

    if (sitemapUrls.length === 0) {
      return warn(
        'crawl-sitemap-domain',
        isIndex ? 'Sitemap index contains no sitemap URLs' : 'Sitemap contains no page URLs',
        { sitemapUrl: fetchedSitemapUrl, isSitemapIndex: isIndex }
      );
    }

    // Check each URL's domain
    const foreign = [...hostsOf(sitemapUrls, undefined)].filter(
      ([hostname]) => !acceptableHostnames.has(hostname) && !context.isInternalHost?.(hostname)
    );
    const invalidCount = foreign.reduce((sum, [, { count }]) => sum + count, 0);

    const plainHttp = plainHttpOf(sitemapUrls, baseUrl);
    const httpText = `the sitemap lists ${counted(plainHttp.count, 'http:// address', 'http:// addresses')}; the site is served on https`;
    const httpAdvice = 'List the https:// address of each page in the sitemap';

    const details = {
      sitemapUrl: fetchedSitemapUrl,
      isSitemapIndex: isIndex,
      totalUrls: sitemapUrls.length,
      expectedHostnames: Array.from(acceptableHostnames),
      invalidCount,
      invalidDomainUrls: foreign
        .flatMap(([hostname, { first }]) => first.map(({ url, at }) => ({ url, hostname, at })))
        .sort((a, b) => a.at - b.at)
        .slice(0, MAX_LISTED)
        .map(({ url, hostname }) => ({ url, hostname })),
      ...(plainHttp.count > 0 && { httpCount: plainHttp.count, httpUrls: plainHttp.first }),
    };

    if (invalidCount === 0 && plainHttp.count > 0) {
      return warn('crawl-sitemap-domain', `T${httpText.slice(1)}`, {
        ...details,
        impact: 'Search engines are asked to index addresses that are not the ones the site serves its pages under',
        recommendation: `${httpAdvice}.`,
      });
    }

    if (invalidCount === 0) {
      return pass(
        'crawl-sitemap-domain',
        `All ${sitemapUrls.length} sitemap URLs belong to the expected domain`,
        details
      );
    }

    // A development server's sitemap that names one host throughout names the
    // live one; two hosts, or some of its own, are a mix the live site has too
    const named = new Set(foreign.map(([hostname]) => hostname.replace(/^www\./, '')));
    if (invalidCount === sitemapUrls.length && named.size === 1) {
      const local = notToldFromLoopback('crawl-sitemap-domain', context, `the sitemap's own host, ${foreign[0][0]}, cannot be held against it`);
      if (local) return { ...local, details: { ...details, ...local.details } };
    }

    const alsoHttp = plainHttp.count > 0 ? `; ${httpText}` : '';
    // Calculate severity based on percentage
    const invalidPercent = (invalidCount / sitemapUrls.length) * 100;

    if (invalidPercent > 10) {
      return fail(
        'crawl-sitemap-domain',
        `${invalidCount} of ${sitemapUrls.length} sitemap URLs (${invalidPercent.toFixed(1)}%) have incorrect domain${alsoHttp}`,
        {
          ...details,
          impact: 'Search engines will ignore URLs that do not match the sitemap domain',
          recommendation: `Remove cross-domain URLs from the sitemap or fix incorrect domain formatting${plainHttp.count > 0 ? `. ${httpAdvice}` : ''}`,
        }
      );
    }

    return warn(
      'crawl-sitemap-domain',
      `${counted(invalidCount, 'sitemap URL has a', 'sitemap URLs have a')} different domain than expected${alsoHttp}`,
      {
        ...details,
        recommendation: `Review and remove cross-domain URLs from the sitemap${plainHttp.count > 0 ? `. ${httpAdvice}` : ''}`,
      }
    );
  },
});
