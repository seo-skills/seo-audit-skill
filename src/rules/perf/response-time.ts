import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { UNCONFIRMED, askedAgain, describeReadings, readingsDisagree } from './two-readings.js';
import { TTFB_GOOD_MS, TTFB_POOR_MS } from './ttfb-thresholds.js';

const ID = 'perf-response-time';

/** web.dev's TTFB bands (see ttfb-thresholds.ts): good at 800 ms or less, poor over 1800 ms */
const THRESHOLDS = {
  good: TTFB_GOOD_MS,
  poor: TTFB_POOR_MS,
};

/**
 * Rule: time to first byte of the page, without a render
 *
 * The fetch is timed from the request until the response headers arrive,
 * redirects included: the quantity web.dev calls TTFB, as one sample from
 * the network the audit ran on (not the field p75 web.dev's bands describe).
 * When a render measured TTFB, cwv-ttfb scores it and this rule is not
 * measured, so a slow server is counted once.
 *
 * A reading that is not good is taken once more when the crawl is over (`audit/slow-pages.ts`):
 * a page answered in good time then is not measured, with both numbers.
 */
export const responseTimeRule = defineRule({
  id: ID,
  name: 'Response Time',
  description: 'Time to first byte of the page when no render measured it: 800ms or less passes, over 1800ms fails (web.dev)',
  category: 'perf',
  weight: 7,
  run: (context: AuditContext) => {
    const responseTime = context.responseTime;
    const rendered = context.cwv?.ttfb;

    if (rendered !== undefined) {
      const disagreement = readingsDisagree(context);
      return notMeasured(
        ID,
        disagreement
          ? `Not judged: ${describeReadings(disagreement)}`
          : `The render measured time to first byte (${rendered}ms); cwv-ttfb scores it`,
        { responseTimeMs: responseTime, renderTtfbMs: rendered },
        'not-applicable'
      );
    }

    const details: Record<string, unknown> = {
      responseTimeMs: responseTime,
      thresholds: THRESHOLDS,
    };
    const sample = `${responseTime}ms, one sample from the network this audit ran on`;

    // Asked for a slow page only: the others are judged while the crawl runs
    const again = responseTime > THRESHOLDS.good ? context.responseTimeAgain : undefined;
    if (again !== undefined) {
      const both = `Time to first byte was ${responseTime}ms while the audit ran, and ${askedAgain(again)}`;
      const readings = { ...details, responseTimeAgainMs: again };
      if (again <= THRESHOLDS.good) return notMeasured(ID, `Not judged: ${both}`, readings, 'could-not-verify');
      return Math.min(responseTime, again) <= THRESHOLDS.poor
        ? warn(ID, `${both}: needs improvement, over ${THRESHOLDS.good}ms`, readings)
        : fail(ID, `${both}: poor, over ${THRESHOLDS.poor}ms`, readings);
    }

    if (responseTime > THRESHOLDS.good && context.responseTimeUnconfirmed) {
      return notMeasured(ID, `Not judged: a time to first byte of ${responseTime}ms ${UNCONFIRMED}`, details, 'could-not-verify');
    }

    if (responseTime > THRESHOLDS.poor) {
      return fail(ID, `Time to first byte was ${sample}: poor, over ${THRESHOLDS.poor}ms`, details);
    }

    if (responseTime > THRESHOLDS.good) {
      return warn(ID, `Time to first byte was ${sample}: needs improvement, over ${THRESHOLDS.good}ms`, details);
    }

    return pass(ID, `Time to first byte was ${sample}: good, ${THRESHOLDS.good}ms or less`, details);
  },
});
