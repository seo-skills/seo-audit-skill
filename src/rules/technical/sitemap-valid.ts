import { oncePerList } from '../../site/groups.js';
import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn, fail } from '../define-rule.js';
import { readSitemap, type SitemapReading } from '../sitemap-text.js';
import { readRobotsTxt, robotsTxtUrlOf, siteOriginOf } from '../../crawler/robots.js';
import { noAnswer } from '../no-answer.js';
import { urlServiceFor } from '../../net/url-service.js';
import { rethrowIfAborted } from '../../shared/errors.js';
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
 * Validates sitemap XML structure
 */
function validateSitemapXml(content: string): {
  isValid: boolean;
  isSitemapIndex: boolean;
  urlCount: number;
  issues: string[];
} {
  const issues: string[] = [];
  let isSitemapIndex = false;
  let urlCount = 0;

  // Check for XML declaration or root elements
  const trimmedContent = content.trim();

  // Check if it looks like XML
  if (!trimmedContent.startsWith('<?xml') && !trimmedContent.startsWith('<')) {
    issues.push('Content does not appear to be valid XML');
    return { isValid: false, isSitemapIndex: false, urlCount: 0, issues };
  }

  // Check for sitemap namespace or root element
  const hasUrlsetTag = /<urlset[\s>]/i.test(content);
  const hasSitemapindexTag = /<sitemapindex[\s>]/i.test(content);

  if (!hasUrlsetTag && !hasSitemapindexTag) {
    issues.push('Missing <urlset> or <sitemapindex> root element');
    return { isValid: false, isSitemapIndex: false, urlCount: 0, issues };
  }

  isSitemapIndex = hasSitemapindexTag;

  // Count URLs
  if (isSitemapIndex) {
    // Count <sitemap> entries in sitemap index
    const sitemapMatches = content.match(/<sitemap[\s>]/gi);
    urlCount = sitemapMatches ? sitemapMatches.length : 0;

    // Check for <loc> tags
    const locMatches = content.match(/<loc>/gi);
    if (!locMatches || locMatches.length === 0) {
      issues.push('Sitemap index contains no <loc> tags');
    }
  } else {
    // Count <url> entries in regular sitemap
    const urlMatches = content.match(/<url[\s>]/gi);
    urlCount = urlMatches ? urlMatches.length : 0;

    // Check for <loc> tags
    const locMatches = content.match(/<loc>/gi);
    if (!locMatches || locMatches.length === 0) {
      issues.push('Sitemap contains no <loc> tags');
    }

    // Warn if sitemap has no URLs
    if (urlCount === 0) {
      issues.push('Sitemap contains no <url> entries');
    }
  }

  // Check for proper closing tags
  if (hasUrlsetTag && !/<\/urlset>/i.test(content)) {
    issues.push('Missing closing </urlset> tag');
  }

  if (hasSitemapindexTag && !/<\/sitemapindex>/i.test(content)) {
    issues.push('Missing closing </sitemapindex> tag');
  }

  // Check for sitemap namespace (recommended)
  const hasSitemapNamespace =
    /xmlns\s*=\s*["']http:\/\/www\.sitemaps\.org\/schemas\/sitemap/i.test(content);
  if (!hasSitemapNamespace) {
    issues.push(
      'Missing sitemap namespace (xmlns="http://www.sitemaps.org/schemas/sitemap/0.9")'
    );
  }

  return {
    isValid: issues.length === 0,
    isSitemapIndex,
    urlCount,
    issues,
  };
}

/** A sitemap that is there and that no search engine can read */
function isBroken(reading: SitemapReading): boolean {
  return reading.xml === null && reading.problem === 'broken-gzip';
}

const validatedOnce = oncePerList((_: string[], content: string) => validateSitemapXml(content));

/**
 * Rule: Check that sitemap has valid XML structure
 */
export const sitemapValidRule = defineRule({
  id: 'technical-sitemap-valid',
  name: 'Sitemap Valid Structure',
  description:
    'Checks that the sitemap has valid XML structure with proper elements',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    const baseUrl = siteOriginOf(context);
    const sitemapUrl = `${baseUrl}/sitemap.xml`;
    const robotsTxtUrl = robotsTxtUrlOf(context);

    // Try to find a sitemap
    let reading: SitemapReading = { xml: null, problem: 'absent' };
    let validatedUrl = sitemapUrl;
    /** The first place that gave no answer, or one that broke off */
    let silent: { url: string; why: unknown } | undefined;
    const isSilent = (tried: SitemapReading) => tried.xml === null && tried.problem === 'no-answer';

    // First try default location
    try {
      reading = await readSitemap(context, sitemapUrl);
      if (isSilent(reading)) silent = { url: sitemapUrl, why: 'no answer, or one that broke off' };
    } catch (error) {
      rethrowIfAborted(error, context.signal);
      silent = { url: sitemapUrl, why: error };
    }

    // If not found, try from robots.txt
    if (!reading.xml && !isBroken(reading)) {
      try {
        const robotsResult = await readRobotsTxt(context);
        if (robotsResult.statusCode === 200) {
          const sitemapsInRobots = extractSitemapUrlsFromRobotsTxt(robotsResult.html);
          if (sitemapsInRobots.length > 0) {
            validatedUrl = sitemapsInRobots[0];
            reading = await readSitemap(context, validatedUrl);
            if (isSilent(reading)) silent = { url: validatedUrl, why: 'no answer, or one that broke off' };
          }
        }
      } catch (error) {
        rethrowIfAborted(error, context.signal);
        silent ??= { url: robotsTxtUrl, why: error };
      }
    }

    if (isBroken(reading)) {
      const issue = 'The file is compressed with gzip and cannot be unpacked: it is damaged, cut short, or over 50 MB when unpacked';
      return fail('technical-sitemap-valid', 'Sitemap is a gzip file that cannot be unpacked', { url: validatedUrl, issues: [issue] });
    }

    const sitemapContent = reading.xml;
    if (!sitemapContent) {
      // The server says the file is there and what it sends cannot be read: a
      // wrong Content-Encoding, say. A request that ran out of time is not that
      if (reading.xml === null && reading.problem === 'no-answer' && reading.failure === 'network' && validatedUrl !== sitemapUrl) {
        const there = await urlServiceFor(context).status(validatedUrl);
        if (there.status === 200) {
          return warn(
            'technical-sitemap-valid',
            'Could not read the sitemap robots.txt names: the server answers 200, and the file breaks off or is damaged',
            { url: validatedUrl, checkedUrls: [sitemapUrl, robotsTxtUrl, validatedUrl] }
          );
        }
      }
      if (silent) {
        const checkedUrls = [...new Set([sitemapUrl, robotsTxtUrl, validatedUrl])];
        return noAnswer('technical-sitemap-valid', silent.url, silent.why, { checkedUrls });
      }
      return notMeasured(
        'technical-sitemap-valid',
        'No sitemap found, so there is no structure to check; technical-sitemap-exists reports it',
        { checkedUrls: [sitemapUrl, robotsTxtUrl] },
        'not-applicable'
      );
    }

    // Every page of a run shares the list of URLs and the document it was read from
    const validation = context.sitemapUrls ? validatedOnce(context.sitemapUrls, sitemapContent) : validateSitemapXml(sitemapContent);

    if (validation.isValid) {
      return pass(
        'technical-sitemap-valid',
        `Sitemap has valid XML structure (${validation.urlCount} ${validation.isSitemapIndex ? 'sitemaps' : 'URLs'})`,
        {
          url: validatedUrl,
          isSitemapIndex: validation.isSitemapIndex,
          urlCount: validation.urlCount,
        }
      );
    }

    // Has issues but might still be functional
    if (validation.urlCount > 0) {
      return warn(
        'technical-sitemap-valid',
        `Sitemap has ${counted(validation.issues.length, 'validation issue')} but contains ${counted(validation.urlCount, 'entry', 'entries')}`,
        {
          url: validatedUrl,
          isSitemapIndex: validation.isSitemapIndex,
          urlCount: validation.urlCount,
          issues: validation.issues,
        }
      );
    }

    return fail(
      'technical-sitemap-valid',
      'Sitemap has invalid XML structure',
      {
        url: validatedUrl,
        issues: validation.issues,
      }
    );
  },
});
