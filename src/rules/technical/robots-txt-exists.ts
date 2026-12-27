import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { rethrowIfAborted } from '../../shared/errors.js';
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
      const statusCode = (await readRobotsTxt(context)).statusCode;

      if (statusCode === 200) {
        return pass(
          'technical-robots-txt-exists',
          'robots.txt file exists and is accessible',
          { url: robotsTxtUrl, statusCode }
        );
      }

      if (statusCode === 0) {
        return fail(
          'technical-robots-txt-exists',
          'Could not connect to robots.txt (timeout or network error)',
          { url: robotsTxtUrl, statusCode }
        );
      }

      return fail(
        'technical-robots-txt-exists',
        `robots.txt returned HTTP ${statusCode} (expected 200)`,
        { url: robotsTxtUrl, statusCode }
      );
    } catch (error) {
      rethrowIfAborted(error, context.signal);
      const message = error instanceof Error ? error.message : String(error);
      return fail(
        'technical-robots-txt-exists',
        `Failed to check robots.txt: ${message}`,
        { url: robotsTxtUrl, error: message }
      );
    }
  },
});
