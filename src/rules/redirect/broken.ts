import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import { pageRedirectChain } from './page-chain.js';

/**
 * Rule: Broken Redirect Detection
 *
 * Checks if a redirect chain ends in a non-200 status code (4xx or 5xx).
 * A broken redirect wastes crawl budget and results in a dead end
 * for both users and search engines.
 *
 * Only a chain with at least one redirect hop is judged. The recorded chain
 * always holds the final response, so a page reached directly has a chain of
 * one entry: a 404 there is a missing page, not a broken redirect, and is
 * judged by the status rules.
 */
export const brokenRedirectRule = defineRule({
  id: 'redirect-broken',
  name: 'No Broken Redirects',
  description: 'Checks that redirect chains resolve to a valid (200) page',
  category: 'redirect',
  weight: 15,
  run: (context: AuditContext) => {
    // In a crawl, a hop between two forms of the page (`/a` to `/a/`) is the
    // crawler's choice, not a redirect of the page's own
    const redirectChain = pageRedirectChain(context);

    // Not a pass: redirects are followed silently by the fetcher, so an absent
    // chain means it was never recorded, not that the page was reached direct.
    if (!redirectChain || redirectChain.length === 0) {
      return notMeasured('redirect-broken', 'Redirect chain was not recorded for this page');
    }

    const { statusCode } = context;

    // Reached without a redirect: nothing here is a redirect to judge
    if (redirectChain.length < 2) {
      return pass('redirect-broken', 'The page was reached without a redirect', {
        finalStatusCode: statusCode,
        chainLength: redirectChain.length,
      });
    }

    // Redirect chain exists and final status is an error
    if (statusCode >= 400) {
      if (isBotProtection(context)) {
        return notMeasured('redirect-broken', `Bot protection answered this check at the end of the redirects (HTTP ${statusCode}), so what a visitor gets is not known`, { finalStatusCode: statusCode, chainLength: redirectChain.length }, 'could-not-verify');
      }
      const isClientError = statusCode >= 400 && statusCode < 500;
      const errorType = isClientError ? 'client error' : 'server error';

      return fail(
        'redirect-broken',
        `Redirect chain ends in ${statusCode} (${errorType}); the redirect destination is broken`,
        {
          finalStatusCode: statusCode,
          errorType,
          chainLength: redirectChain.length,
          chain: redirectChain.map((entry) => ({
            url: entry.url,
            statusCode: entry.statusCode,
          })),
        }
      );
    }

    return pass('redirect-broken', 'Redirect chain resolves to a valid page', {
      finalStatusCode: statusCode,
      chainLength: redirectChain.length,
    });
  },
});
