import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { counted } from '../count.js';

/**
 * Extract Sitemap directives from robots.txt content
 */
function extractSitemapDirectives(content: string): string[] {
  const sitemapUrls: string[] = [];
  const lines = content.split('\n');

  for (const line of lines) {
    const trimmed = line.trim();
    // Skip comments
    if (trimmed.startsWith('#')) continue;

    // Case-insensitive match for Sitemap: directive
    if (/^sitemap:/i.test(trimmed)) {
      const url = trimmed.substring(trimmed.indexOf(':') + 1).trim();
      if (url) {
        sitemapUrls.push(url);
      }
    }
  }

  return sitemapUrls;
}

/** Whether the run looked for a sitemap and the site has none: a place that gave no answer, or refused, may hold one */
function hasNoSitemap({ sitemapUrls, sitemapContent, sitemapGaps = [] }: AuditContext): boolean {
  if (sitemapUrls?.length !== 0 || sitemapContent !== undefined || sitemapGaps.length === 0) return false;
  return sitemapGaps.every((gap) => gap.kind === 'invalid' || (gap.kind === 'fetch-failed' && (gap.status === 404 || gap.status === 410)));
}

/**
 * Rule: Sitemap in robots.txt
 *
 * Checks that robots.txt references the sitemap via a Sitemap: directive.
 * Including the sitemap URL in robots.txt helps search engines discover
 * and crawl the sitemap without needing to guess its location.
 */
export const sitemapInRobotstxtRule = defineRule({
  id: 'crawl-sitemap-in-robotstxt',
  name: 'Sitemap in robots.txt',
  description: 'Checks if robots.txt references the sitemap',
  category: 'crawl',
  weight: 6,
  run: async (context: AuditContext) => {
    const robotsTxtContent = context.robotsTxtContent;

    if (!robotsTxtContent) {
      return pass(
        'crawl-sitemap-in-robotstxt',
        'No robots.txt content available to check',
        { robotsTxtAvailable: false }
      );
    }

    const sitemapDirectives = extractSitemapDirectives(robotsTxtContent);

    const details = {
      sitemapDirectiveCount: sitemapDirectives.length,
      sitemapUrls: sitemapDirectives,
    };

    // An app that answers every address with its start page has no robots.txt
    // to add a line to
    if (sitemapDirectives.length === 0 && /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype|html|head|body)\b/i.test(robotsTxtContent)) {
      return warn('crawl-sitemap-in-robotstxt', '/robots.txt answers with an HTML page, not a robots.txt file, so it references no sitemap', {
        ...details,
        impact: 'Search engines find no rules and no Sitemap: line there',
        recommendation: 'Serve a plain-text robots.txt with a Sitemap: line (e.g., Sitemap: https://example.com/sitemap.xml)',
      });
    }

    if (sitemapDirectives.length === 0) {
      return warn(
        'crawl-sitemap-in-robotstxt',
        'robots.txt does not reference a sitemap',
        {
          ...details,
          ...(hasNoSitemap(context)
            ? {
                impact: 'Search engines have no sitemap to read, only links to follow',
                recommendation: 'No sitemap was found either: create one first, then name it here (e.g., Sitemap: https://example.com/sitemap.xml)',
              }
            : {
                impact: 'Search engines may not discover the sitemap without a Sitemap: directive',
                recommendation: 'Add a Sitemap: directive to robots.txt (e.g., Sitemap: https://example.com/sitemap.xml)',
              }),
        }
      );
    }

    return pass(
      'crawl-sitemap-in-robotstxt',
      `robots.txt references ${counted(sitemapDirectives.length, 'sitemap')}`,
      details
    );
  },
});
