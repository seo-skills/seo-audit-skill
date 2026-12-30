import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { askedAgain, describeReadings, readingsDisagree } from './two-readings.js';
import { TTFB_GOOD_MS as TTFB_GOOD, TTFB_POOR_MS as TTFB_POOR } from './ttfb-thresholds.js';

/**
 * Rule: Check Time to First Byte (TTFB) metric
 * TTFB measures the time from when the browser requests a page
 * to when it receives the first byte of information from the server.
 *
 * Good is inclusive: web.dev calls "0.8 seconds or less" good. TTFB is not a
 * Core Web Vital ("it's not absolutely necessary that sites meet the 'good'
 * TTFB threshold, provided that it doesn't impede their ability to score well
 * on the metrics that matter", web.dev), and a slow first byte already delays
 * LCP, which cwv-lcp scores at weight 25. So it weighs 7, the same as
 * perf-response-time, which stands in for it on runs without a render.
 * Lighthouse gives its server-response audit weight 0; no public source sets
 * a weight, so this one is a judgment.
 *
 * It is one sample of whatever the network did at that moment. When it is poor
 * and the run's own plain request of the page was answered within the good
 * limit, neither number is taken as the server's: not measured, with both. A
 * page slow in both is requested once more when the crawl is over
 * (`audit/slow-pages.ts`), and fails only when that is poor too.
 */
export const ttfbRule = defineRule({
  id: 'cwv-ttfb',
  name: 'Time to First Byte (TTFB)',
  description:
    'Measures server response time by checking how long until the first byte is received',
  category: 'perf',
  weight: 7,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const { cwv } = context;
    const ttfb = cwv.ttfb;

    if (ttfb === undefined) {
      return notMeasured('cwv-ttfb', 'Could not measure Time to First Byte', {
        metric: 'TTFB',
        reason: 'Metric not available',
      });
    }

    const details = {
      metric: 'TTFB',
      value: ttfb,
      valueFormatted: `${ttfb}ms`,
      threshold: {
        good: TTFB_GOOD,
        poor: TTFB_POOR,
      },
    };
    const sample = `TTFB is ${ttfb}ms, one sample from the render`;

    if (ttfb <= TTFB_GOOD) {
      return pass('cwv-ttfb', `${sample} (good, ${TTFB_GOOD}ms or less)`, details);
    }

    if (ttfb <= TTFB_POOR) {
      return warn('cwv-ttfb', `${sample} (needs improvement, should be ${TTFB_GOOD}ms or less)`, details);
    }

    const disagreement = readingsDisagree(context);
    if (disagreement) {
      return notMeasured('cwv-ttfb', `Not judged: ${describeReadings(disagreement)}`, {
        ...details,
        responseTimeMs: disagreement.responseTimeMs,
        ...(disagreement.responseTimeAgainMs !== undefined && { responseTimeAgainMs: disagreement.responseTimeAgainMs }),
      }, 'could-not-verify');
    }

    const again = context.responseTimeAgain;
    if (again !== undefined) {
      const both = { ...details, responseTimeMs: context.responseTime, responseTimeAgainMs: again };
      return again <= TTFB_POOR
        ? warn('cwv-ttfb', `${sample}, and ${askedAgain(again)} (needs improvement, should be ${TTFB_GOOD}ms or less)`, both)
        : fail('cwv-ttfb', `${sample}, and ${askedAgain(again)} (poor, should be ${TTFB_GOOD}ms or less)`, both);
    }

    return fail('cwv-ttfb', `${sample} (poor, should be ${TTFB_GOOD}ms or less)`, details);
  },
});
