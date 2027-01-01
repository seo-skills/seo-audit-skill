import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { getText } from '../../net/url-service.js';
import { siteOriginOf } from '../../crawler/robots.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import { noAnswer } from '../no-answer.js';
import { turnedAwayWords, turnsAuditAway } from '../turned-away.js';

/**
 * Generates a random non-existent path for testing 404 responses
 */
function generateRandomPath(runToken?: string): string {
  // One path per run: every page of a crawl asks the same question of the
  // same origin, so the run's URL service answers it with one request
  if (runToken) return `/seo-audit-test-nonexistent-page-${runToken}`;
  const randomId = Math.random().toString(36).substring(2, 15);
  return `/seo-audit-test-nonexistent-page-${randomId}-${Date.now()}`;
}

/**
 * Where the test address was sent, for a message; undefined when it answered
 * itself. Without its query, which often repeats the test address: that one is
 * new in every run, and the message should not be.
 */
function landedAt(testUrl: string, testPath: string, finalUrl: string | undefined): string | undefined {
  if (!finalUrl || finalUrl === testUrl || !URL.canParse(finalUrl)) return undefined;
  const { origin, pathname } = new URL(finalUrl);
  return pathname.includes(testPath) ? 'another address' : `${origin}${pathname}`;
}

/** What the page a web server makes itself says, and a page of the site does not */
const SERVER_PAGE = /was not found on this server|<address>\s*apache|<center>\s*(?:nginx|openresty)|internet information services|http error 404\.0/i;

/**
 * Common default server error page signatures
 */
const DEFAULT_ERROR_SIGNATURES = [
  // Apache
  'apache',
  'not found',
  'the requested url',
  'was not found on this server',
  // Nginx
  'nginx',
  // IIS
  'internet information services',
  'iis',
  // Generic
  'error 404',
  '404 error',
  '404 not found',
  'page not found',
  'file not found',
  'not found',
];

/**
 * Custom 404 page indicators (presence suggests custom page)
 */
const CUSTOM_404_INDICATORS = [
  // Navigation elements
  'nav',
  'menu',
  'header',
  'footer',
  // Search functionality
  'search',
  // Links back to site
  'home',
  'homepage',
  'go back',
  'return',
  // Helpful content
  'sorry',
  'oops',
  'looking for',
  'help',
  'contact',
];

/**
 * Analyzes whether a 404 page appears to be custom or default
 */
function analyze404Page(
  html: string
): {
  isCustom: boolean;
  hasNavigation: boolean;
  hasHelpfulContent: boolean;
  indicators: string[];
  issues: string[];
} {
  const lowerHtml = html.toLowerCase();
  const issues: string[] = [];
  const indicators: string[] = [];

  // Check for default error signatures (strong indicator of default page)
  const hasDefaultSignatures = DEFAULT_ERROR_SIGNATURES.filter((sig) =>
    lowerHtml.includes(sig.toLowerCase())
  );

  // Check for custom page indicators
  const hasCustomIndicators = CUSTOM_404_INDICATORS.filter((ind) =>
    lowerHtml.includes(ind.toLowerCase())
  );

  // Check for navigation elements (usually present in custom pages)
  const hasNavigation =
    /<nav[\s>]/i.test(html) ||
    /<header[\s>]/i.test(html) ||
    /<footer[\s>]/i.test(html) ||
    /class=["'][^"']*nav/i.test(html) ||
    /class=["'][^"']*menu/i.test(html);

  // Check for substantial content (custom pages usually have more content)
  const textContent = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const hasSubstantialContent = textContent.length > 500;

  // Check for brand/site name consistency
  const hasTitle = /<title[^>]*>[^<]+<\/title>/i.test(html);

  // Determine if custom
  let isCustom = false;

  if (hasNavigation) {
    indicators.push('Has navigation elements');
    isCustom = true;
  }

  if (hasSubstantialContent) {
    indicators.push('Has substantial content');
    isCustom = true;
  }

  if (hasCustomIndicators.length >= 3) {
    indicators.push(`Has ${hasCustomIndicators.length} helpful content indicators`);
    isCustom = true;
  }

  if (hasTitle) {
    indicators.push('Has title tag');
  }

  // Check for issues
  if (!hasNavigation) {
    issues.push('Missing navigation elements');
  }

  if (!hasSubstantialContent) {
    issues.push('Limited content on error page');
  }

  if (hasDefaultSignatures.length > 0 && SERVER_PAGE.test(html) && !hasNavigation && !hasSubstantialContent) {
    issues.push('Appears to be a default server error page');
    isCustom = false;
  }

  const hasHelpfulContent = hasCustomIndicators.length >= 2;
  if (!hasHelpfulContent) {
    issues.push('Missing helpful content (search, suggestions, contact info)');
  }

  return {
    isCustom,
    hasNavigation,
    hasHelpfulContent,
    indicators,
    issues,
  };
}

/**
 * Rule: Check that site has a custom 404 page
 */
export const fourOhFourPageRule = defineRule({
  id: 'technical-404-page',
  name: 'Custom 404 Page',
  description:
    'Checks that the site has a custom 404 page (not a default server error)',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    const baseUrl = siteOriginOf(context);
    const testPath = generateRandomPath(context.urls?.runToken);
    let testUrl = `${baseUrl}${testPath}`;

    try {
      let result = await getText(context, testUrl).catch((error: unknown) => {
        rethrowIfAborted(error, context.signal);
        return null;
      });
      // A server error or a silence may be over at the next request. Another address is
      // asked, so that every page of a crawl reads the one second answer
      if (result === null || result.statusCode >= 500) {
        testUrl += '-2';
        result = await getText(context, testUrl);
      }
      const { statusCode, html } = result;
      const landed = landedAt(testUrl, testPath, result.finalUrl);

      // Too many requests is about this audit, not about missing pages
      if (statusCode === 429) return noAnswer('technical-404-page', testUrl, 'HTTP 429, too many requests', { statusCode });

      // 500 twice is the site's own code failing on such an address, and is judged below;
      // 502 and up come from what stands before it, and say nothing about missing pages
      if (statusCode > 500) return noAnswer('technical-404-page', testUrl, `HTTP ${statusCode}, twice`, { statusCode });
      if (isBotProtection(result)) {
        return noAnswer('technical-404-page', testUrl, `HTTP ${statusCode}, bot protection stopped this audit`, { statusCode, botProtection: true });
      }
      if (await turnsAuditAway(context, statusCode)) return noAnswer('technical-404-page', testUrl, turnedAwayWords(statusCode), { statusCode });

      // Check status code
      if (statusCode !== 404) {
        if (statusCode === 200) {
          return fail(
            'technical-404-page',
            landed
              ? `Non-existent page redirects to ${landed}, which answers 200, instead of returning 404 (soft 404 issue)`
              : `Non-existent page returned 200 instead of 404 (soft 404 issue)`,
            {
              testUrl,
              statusCode,
              ...(landed && { finalUrl: result.finalUrl }),
              issue: landed ? 'Soft 404 - redirects non-existent pages to one that returns 200' : 'Soft 404 - returns 200 for non-existent pages',
            }
          );
        }

        if (statusCode >= 300 && statusCode < 400) {
          return warn(
            'technical-404-page',
            `Non-existent page redirects (${statusCode}) instead of returning 404`,
            {
              testUrl,
              statusCode,
              issue: 'Redirect on 404 - may cause crawl issues',
            }
          );
        }

        return warn(
          'technical-404-page',
          landed ? `Non-existent page redirects to ${landed}, which answers ${statusCode}, instead of returning 404` : `Non-existent page returned ${statusCode} instead of 404`,
          {
            testUrl,
            statusCode,
            ...(landed && { finalUrl: result.finalUrl }),
          }
        );
      }

      // Analyze the 404 page content
      const analysis = analyze404Page(html);

      const details = {
        testUrl,
        statusCode,
        isCustom: analysis.isCustom,
        hasNavigation: analysis.hasNavigation,
        hasHelpfulContent: analysis.hasHelpfulContent,
        indicators: analysis.indicators,
        issues: analysis.issues,
      };

      if (analysis.isCustom) {
        return pass(
          'technical-404-page',
          'Site has a custom 404 page with proper navigation and content',
          details
        );
      }

      if (analysis.hasNavigation || analysis.hasHelpfulContent) {
        return warn(
          'technical-404-page',
          '404 page exists but could be improved',
          details
        );
      }

      return fail(
        'technical-404-page',
        SERVER_PAGE.test(html) ? '404 page appears to be a default server error page' : '404 page has little text and no navigation to lead a visitor on',
        details
      );
    } catch (error) {
      rethrowIfAborted(error, context.signal);
      return noAnswer('technical-404-page', testUrl, error, { testUrl });
    }
  },
});
