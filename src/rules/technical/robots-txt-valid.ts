import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { readRobotsTxt, robotsTxtUrlOf } from '../../crawler/robots.js';
import { noAnswer } from '../no-answer.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { counted } from '../count.js';
import { isHtmlDocument } from '../../shared/html-document.js';

/**
 * Validates robots.txt content syntax
 * Returns an object with validation results
 */
function validateRobotsTxt(content: string): {
  isValid: boolean;
  hasUserAgent: boolean;
  hasDirectives: boolean;
  issues: string[];
  userAgents: string[];
  sitemapUrls: string[];
} {
  const lines = content.split('\n').map((line) => line.trim());
  const issues: string[] = [];
  const userAgents: string[] = [];
  const sitemapUrls: string[] = [];
  let hasUserAgent = false;
  let hasDirectives = false;
  let currentUserAgent = false;

  const validDirectives = [
    'user-agent',
    'allow',
    'disallow',
    'sitemap',
    'crawl-delay',
    'host',
    'clean-param',
    'request-rate',
    'visit-time',
    'noindex',
    // Published extensions that say how AI may use the content: contentsignals.org,
    // the IETF AI Preferences drafts, and Really Simple Licensing (rslstandard.org)
    'content-signal',
    'content-usage',
    'license',
  ];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    // Skip empty lines and comments
    if (!line || line.startsWith('#')) {
      continue;
    }

    // Check for directive format
    const colonIndex = line.indexOf(':');
    if (colonIndex === -1) {
      issues.push(`Line ${lineNum}: Invalid format (no colon found): "${line}"`);
      continue;
    }

    const directive = line.substring(0, colonIndex).trim().toLowerCase();
    const value = line.substring(colonIndex + 1).trim();

    // Validate directive name
    if (!validDirectives.includes(directive)) {
      issues.push(`Line ${lineNum}: Unknown directive "${directive}"`);
      continue;
    }

    // Track User-agent
    if (directive === 'user-agent') {
      hasUserAgent = true;
      currentUserAgent = true;
      if (value) {
        userAgents.push(value);
      } else {
        issues.push(`Line ${lineNum}: User-agent has no value`);
      }
    }

    // Track Allow/Disallow
    if (directive === 'allow' || directive === 'disallow') {
      hasDirectives = true;
      if (!currentUserAgent && userAgents.length === 0) {
        issues.push(`Line ${lineNum}: ${directive} directive before User-agent`);
      }
    }

    // Track Sitemap
    if (directive === 'sitemap') {
      if (value) {
        sitemapUrls.push(value);
      } else {
        issues.push(`Line ${lineNum}: Sitemap directive has no URL`);
      }
    }
  }

  // Overall validation
  if (!hasUserAgent) {
    issues.unshift('No User-agent directive found');
  }

  if (!hasDirectives && hasUserAgent) {
    issues.push('Has User-agent but no Allow or Disallow directives');
  }

  return {
    isValid: issues.length === 0,
    hasUserAgent,
    hasDirectives,
    issues,
    userAgents,
    sitemapUrls,
  };
}

/**
 * Rule: Check that robots.txt has valid syntax
 */
export const robotsTxtValidRule = defineRule({
  id: 'technical-robots-txt-valid',
  name: 'Robots.txt Valid Syntax',
  description:
    'Checks that robots.txt file has valid syntax with User-agent and Allow/Disallow directives',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    const robotsTxtUrl = robotsTxtUrlOf(context);

    try {
      const result = await readRobotsTxt(context);

      if (result.statusCode !== 200) {
        return notMeasured(
          'technical-robots-txt-valid',
          `robots.txt answered HTTP ${result.statusCode}, so there is no syntax to check; technical-robots-txt-exists reports it`,
          { url: robotsTxtUrl, statusCode: result.statusCode },
          'not-applicable'
        );
      }

      const content = result.html;
      if (isHtmlDocument(content)) {
        return notMeasured(
          'technical-robots-txt-valid',
          '/robots.txt answers with an HTML page, so there is no syntax to check; technical-robots-txt-exists reports it',
          { url: robotsTxtUrl, statusCode: result.statusCode },
          'not-applicable'
        );
      }
      // RFC 9309, 2.2: a file may hold no group at all, and then nothing is disallowed
      if (content.split(/\r\n?|\n/).every((line) => /^\uFEFF?\s*(?:#|$)/.test(line))) {
        return pass(
          'technical-robots-txt-valid',
          `robots.txt ${content.includes('#') ? 'holds only comments' : 'is empty'}, which is valid: crawlers may fetch every page. If it should hold rules, they are missing`,
          { url: robotsTxtUrl, empty: true, userAgents: [], sitemapUrls: [], hasDirectives: false }
        );
      }
      const validation = validateRobotsTxt(content);

      if (validation.isValid) {
        return pass(
          'technical-robots-txt-valid',
          'robots.txt has valid syntax',
          {
            url: robotsTxtUrl,
            userAgents: validation.userAgents,
            sitemapUrls: validation.sitemapUrls,
            hasDirectives: validation.hasDirectives,
          }
        );
      }

      if (!validation.hasUserAgent) {
        return fail(
          'technical-robots-txt-valid',
          'robots.txt missing required User-agent directive',
          {
            url: robotsTxtUrl,
            issues: validation.issues,
          }
        );
      }

      return warn(
        'technical-robots-txt-valid',
        `robots.txt has ${counted(validation.issues.length, 'syntax issue')}`,
        {
          url: robotsTxtUrl,
          issues: validation.issues,
          userAgents: validation.userAgents,
          sitemapUrls: validation.sitemapUrls,
        }
      );
    } catch (error) {
      rethrowIfAborted(error, context.signal);
      return noAnswer('technical-robots-txt-valid', robotsTxtUrl, error);
    }
  },
});
