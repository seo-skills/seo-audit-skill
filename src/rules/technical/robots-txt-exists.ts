import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { noAnswer } from '../no-answer.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { isHtmlDocument } from '../../shared/html-document.js';
import { readRobotsTxt, robotsTxtUrlOf } from '../../crawler/robots.js';

/**
 * Rule: Check that /robots.txt exists and returns 200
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
      const { statusCode, html: body } = await readRobotsTxt(context);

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

      if (statusCode === 0) {
        return noAnswer('technical-robots-txt-exists', robotsTxtUrl, 'no HTTP status', { statusCode });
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
