import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { urlServiceFor } from '../../net/url-service.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { readRobotsTxt, robotsTxtUrlOf, siteOriginOf } from '../../crawler/robots.js';
import { noAnswer } from '../no-answer.js';
import { counted } from '../count.js';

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
 * Rule: Check that a sitemap exists
 */
export const sitemapExistsRule = defineRule({
  id: 'technical-sitemap-exists',
  name: 'Sitemap Exists',
  description:
    'Checks that a sitemap.xml exists at /sitemap.xml or is referenced in robots.txt',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    const baseUrl = siteOriginOf(context);
    const sitemapUrl = `${baseUrl}/sitemap.xml`;

    const checkedLocations: string[] = [];
    const foundSitemaps: string[] = [];
    /** The first place that gave no answer: a sitemap may be there */
    let silent: { url: string; why: unknown } | undefined;
    const isThere = async (url: string): Promise<boolean> => {
      try {
        const { status, failure } = await urlServiceFor(context).status(url);
        // A name that does not resolve or a closed port is an answer about the site
        if (status === 429 || (status === 0 && failure !== 'dns' && failure !== 'refused')) {
          silent ??= { url, why: status === 429 ? 'HTTP 429, too many requests' : (failure ?? 'network') };
        }
        return status === 200;
      } catch (error) {
        rethrowIfAborted(error, context.signal);
        silent ??= { url, why: error };
        return false;
      }
    };

    // Check default /sitemap.xml location
    checkedLocations.push(sitemapUrl);
    if (await isThere(sitemapUrl)) foundSitemaps.push(sitemapUrl);

    // Check robots.txt for sitemap references
    try {
      const robotsResult = await readRobotsTxt(context);
      if (robotsResult.statusCode === 200) {
        const sitemapsInRobots = extractSitemapUrlsFromRobotsTxt(robotsResult.html);

        for (const sitemapUrlFromRobots of sitemapsInRobots) {
          if (!foundSitemaps.includes(sitemapUrlFromRobots)) {
            checkedLocations.push(sitemapUrlFromRobots);
            if (await isThere(sitemapUrlFromRobots)) foundSitemaps.push(sitemapUrlFromRobots);
          }
        }
      }
    } catch (error) {
      rethrowIfAborted(error, context.signal);
      silent ??= { url: robotsTxtUrlOf(context), why: error };
    }

    if (foundSitemaps.length > 0) {
      return pass(
        'technical-sitemap-exists',
        `Sitemap found: ${counted(foundSitemaps.length, 'sitemap')} accessible`,
        {
          foundSitemaps,
          checkedLocations,
        }
      );
    }

    if (silent) return noAnswer('technical-sitemap-exists', silent.url, silent.why, { checkedLocations, foundSitemaps: [] });

    if (checkedLocations.length === 1) {
      return fail(
        'technical-sitemap-exists',
        'No sitemap.xml found at default location and no sitemap referenced in robots.txt',
        {
          checkedLocations,
          foundSitemaps: [],
        }
      );
    }

    return warn(
      'technical-sitemap-exists',
      `Sitemap referenced in robots.txt but not accessible (checked ${checkedLocations.length} locations)`,
      {
        checkedLocations,
        foundSitemaps: [],
      }
    );
  },
});
