import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { UNCONFIRMED, askedAgain } from '../perf/two-readings.js';

/**
 * Response time thresholds in milliseconds
 */
export const SLOW_RESPONSE_MS = 3000;
const TIMEOUT_THRESHOLD_MS = 10000;

/**
 * Rule: Check for excessive response time indicating near-timeout
 *
 * Pages that take too long to respond may be dropped by search engine
 * crawlers, leading to incomplete indexing. Most crawlers impose a
 * timeout of 5-30 seconds per request.
 *
 * A slow page is timed once more when the crawl is over (`audit/slow-pages.ts`).
 * Under 3 seconds then, it is not judged; else the faster reading decides.
 */
export const timeoutRule = defineRule({
  id: 'technical-timeout',
  name: 'Response Timeout Check',
  description:
    'Checks if the page response time is excessive, indicating a near-timeout condition',
  category: 'technical',
  weight: 8,
  run: async (context: AuditContext) => {
    const { responseTime } = context;
    const again = responseTime >= SLOW_RESPONSE_MS ? context.responseTimeAgain : undefined;
    const readings = { responseTimeMs: responseTime, ...(again !== undefined && { responseTimeAgainMs: again }) };
    const both = again === undefined ? `${responseTime}ms` : `${responseTime}ms while the audit ran, and ${askedAgain(again)}`;

    if (again !== undefined && again < SLOW_RESPONSE_MS) {
      return notMeasured('technical-timeout', `Not judged: page response time was ${both}`, { ...readings, threshold: SLOW_RESPONSE_MS }, 'could-not-verify');
    }

    if (again === undefined && responseTime >= SLOW_RESPONSE_MS && context.responseTimeUnconfirmed) {
      return notMeasured('technical-timeout', `Not judged: a page response time of ${responseTime}ms ${UNCONFIRMED}`, { ...readings, threshold: SLOW_RESPONSE_MS }, 'could-not-verify');
    }

    if (Math.min(responseTime, again ?? responseTime) > TIMEOUT_THRESHOLD_MS) {
      return fail(
        'technical-timeout',
        `Page response time is ${both} (effectively a timeout for most crawlers)`,
        {
          ...readings,
          threshold: TIMEOUT_THRESHOLD_MS,
          fix: 'Investigate server performance; optimize database queries, enable caching, use a CDN, or scale server resources',
        }
      );
    }

    if (responseTime >= SLOW_RESPONSE_MS) {
      return warn(
        'technical-timeout',
        `Page response time is ${both} (slow; may timeout for some crawlers)`,
        {
          ...readings,
          threshold: SLOW_RESPONSE_MS,
          fix: 'Optimize server response time to under 3 seconds; consider caching, CDN, or reducing server-side processing',
        }
      );
    }

    return pass(
      'technical-timeout',
      `Page response time is ${responseTime}ms`,
      { responseTimeMs: responseTime }
    );
  },
});
