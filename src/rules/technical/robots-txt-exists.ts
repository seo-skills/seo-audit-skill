import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { noAnswer } from '../no-answer.js';
import { turnedAwayWords, turnsAuditAway } from '../turned-away.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { isHtmlDocument } from '../../shared/html-document.js';
import { readRobotsTxt, robotsTxtUrlOf } from '../../crawler/robots.js';

/** Why a status other than 200 says nothing about the file, or null where it is a finding of technical-robots-txt-exists */
export async function whyNotTold(context: AuditContext, { statusCode, botProtection }: { statusCode: number; botProtection?: boolean }): Promise<string | null> {
  if (statusCode === 0) return 'no HTTP status';
  if (statusCode === 429) return 'HTTP 429, too many requests';
  if (botProtection) return `HTTP ${statusCode}, bot protection stopped this audit`;
  return (await turnsAuditAway(context, statusCode)) ? turnedAwayWords(statusCode) : null;
}

/**
 * Rule: Check that /robots.txt exists and returns 200
 *
 * A 5xx does not say that there is no file, and is a finding of its own: a
 * crawler that meets one has to take the whole site for disallowed (RFC 9309,
 * 2.3.1.4). A 429, a protection page, or a 401 or 403 the start page gives as
 * well, is what this audit was given.
 */
export const robotsTxtExistsRule = defineRule({
  id: 'technical-robots-txt-exists',
  name: 'Robots.txt Exists',
  description: 'Checks that the site has a robots.txt file accessible at /robots.txt',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    const robotsTxtUrl = robotsTxtUrlOf(context);

    try {
      const answer = await readRobotsTxt(context);
      const { statusCode, html: body } = answer;

      if (statusCode === 200 && isHtmlDocument(body)) {
        return fail(
          'technical-robots-txt-exists',
          '/robots.txt answers with an HTML page, not a robots.txt; crawlers read no rules from it',
          { url: robotsTxtUrl, statusCode, html: true }
        );
      }

      if (statusCode === 200) {
        return pass(
          'technical-robots-txt-exists',
          'robots.txt file exists and is accessible',
          { url: robotsTxtUrl, statusCode }
        );
      }

      const why = await whyNotTold(context, answer);
      if (why !== null) return noAnswer('technical-robots-txt-exists', robotsTxtUrl, why, { statusCode });

      if (statusCode >= 500) {
        return fail(
          'technical-robots-txt-exists',
          `robots.txt answered HTTP ${statusCode}, a server error: whether the file is there is not known, and while the error lasts search engines may stop crawling the site`,
          { url: robotsTxtUrl, statusCode, recommendation: 'Fix the server error at /robots.txt: answer with the file and status 200, or with a 404 when there is none' }
        );
      }

      return fail(
        'technical-robots-txt-exists',
        `robots.txt returned HTTP ${statusCode} (expected 200)`,
        { url: robotsTxtUrl, statusCode }
      );
    } catch (error) {
      rethrowIfAborted(error, context.signal);
      return noAnswer('technical-robots-txt-exists', robotsTxtUrl, error);
    }
  },
});
