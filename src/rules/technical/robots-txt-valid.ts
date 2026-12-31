import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { readRobotsTxt, robotsTxtUrlOf } from '../../crawler/robots.js';
import { whyNotTold } from './robots-txt-exists.js';
import { noAnswer } from '../no-answer.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { counted } from '../count.js';
import { isHtmlDocument } from '../../shared/html-document.js';

/** Lines that belong to a group, and mean nothing before a `User-agent` */
const GROUP_RULES = new Set(['allow', 'disallow', 'crawl-delay', 'request-rate', 'visit-time', 'noindex']);

/** How many letters have to be added, left out or changed to turn one word into the other */
function lettersApart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** The known name that an unknown one is a slip of: `dissalow`, `user agent`, `sitemaps` */
const meantBy = (name: string, known: string[]): string | undefined =>
  known.find((one) => lettersApart(name, one) <= Math.max(1, Math.floor(one.length / 4)));

/**
 * Validates robots.txt content syntax
 * Returns an object with validation results
 */
function validateRobotsTxt(content: string): {
  isValid: boolean;
  /** Rules in a file without any User-agent */
  orphanRules: boolean;
  hasDirectives: boolean;
  issues: string[];
  userAgents: string[];
  sitemapUrls: string[];
  otherRecords: string[];
} {
  const lines = content.split('\n').map((line) => line.trim());
  const issues: string[] = [];
  const userAgents: string[] = [];
  const sitemapUrls: string[] = [];
  /** Names of lines the standard does not define: a file may hold them, and a crawler passes them over (RFC 9309, 2.2.4) */
  const otherRecords = new Set<string>();
  let hasUserAgent = false;
  let hasDirectives = false;
  let hasGroupRules = false;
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
      const meant = meantBy(directive, validDirectives);
      if (meant !== undefined) issues.push(`Line ${lineNum}: Unknown directive "${directive}", probably meant as "${meant}"`);
      // `https://…` alone on a line has a colon and no name
      else if (!/^[a-z][\w-]*$/.test(directive) || value.startsWith('//')) issues.push(`Line ${lineNum}: Unknown directive "${directive}"`);
      else otherRecords.add(directive);
      continue;
    }

    if (GROUP_RULES.has(directive)) hasGroupRules = true;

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

  // A file needs no group, and a group no rule (RFC 9309, 2.2): only rules
  // that name no crawler are a fault
  const orphanRules = hasGroupRules && !hasUserAgent;
  if (orphanRules) issues.unshift('No User-agent directive found');

  return {
    isValid: issues.length === 0,
    orphanRules,
    hasDirectives,
    issues,
    userAgents,
    sitemapUrls,
    otherRecords: [...otherRecords],
  };
}

/**
 * Rule: Check that robots.txt has valid syntax
 */
export const robotsTxtValidRule = defineRule({
  id: 'technical-robots-txt-valid',
  name: 'Robots.txt Valid Syntax',
  description:
    'Checks that the lines of robots.txt can be read, and that its rules follow a User-agent',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    const robotsTxtUrl = robotsTxtUrlOf(context);

    try {
      const result = await readRobotsTxt(context);

      if (result.statusCode !== 200) {
        const why = await whyNotTold(context, result);
        return notMeasured(
          'technical-robots-txt-valid',
          why === null
            ? `robots.txt answered HTTP ${result.statusCode}, so there is no syntax to check; technical-robots-txt-exists reports it`
            : `There is no syntax to check: robots.txt was not read (${why})`,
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

      const others = validation.otherRecords.length > 0 ? { otherRecords: validation.otherRecords } : {};
      if (validation.isValid) {
        return pass(
          'technical-robots-txt-valid',
          validation.hasDirectives ? 'robots.txt has valid syntax' : 'robots.txt has valid syntax and no Allow or Disallow rule: crawlers may fetch every page',
          {
            url: robotsTxtUrl,
            userAgents: validation.userAgents,
            sitemapUrls: validation.sitemapUrls,
            hasDirectives: validation.hasDirectives,
            ...others,
          }
        );
      }

      if (validation.orphanRules) {
        return fail(
          'technical-robots-txt-valid',
          'robots.txt has rules but no User-agent directive, so they apply to no crawler',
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
          ...others,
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
