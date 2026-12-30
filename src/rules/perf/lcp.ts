import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { describeReadings, slowByFirstByteAlone } from './two-readings.js';

/**
 * LCP thresholds in milliseconds
 * Good: < 2500ms
 * Needs Improvement: 2500ms - 4000ms
 * Poor: > 4000ms
 */
export const LCP_GOOD = 2500;
const LCP_POOR = 4000;

/**
 * Rule: Check Largest Contentful Paint (LCP) metric
 * LCP measures loading performance - the time it takes for the largest
 * content element to become visible in the viewport.
 *
 * It is one sample, read when the render settles, a second after the load
 * event at the latest: an element drawn later (the next slide of a carousel)
 * can be larger, and a good value says so. Not measured when only the render's
 * slow first byte makes it slow and the run's own request of the page got a
 * quick answer (`two-readings.ts`).
 */
export const lcpRule = defineRule({
  id: 'cwv-lcp',
  name: 'Largest Contentful Paint (LCP)',
  description:
    'Measures loading performance by checking when the largest content element becomes visible',
  category: 'perf',
  weight: 25,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const { cwv } = context;
    const lcp = cwv.lcp;

    if (lcp === undefined) {
      return notMeasured('cwv-lcp', 'Could not measure Largest Contentful Paint', {
        metric: 'LCP',
        reason: 'Metric not available',
      });
    }

    const lcpSeconds = (lcp / 1000).toFixed(2);
    // What the render saw: the element, its resource and the four sub-parts
    // (web.dev, "Optimize LCP"); perf-lcp-subparts says which one to work on
    const details = {
      metric: 'LCP',
      value: lcp,
      valueFormatted: `${lcpSeconds}s`,
      threshold: {
        good: LCP_GOOD,
        poor: LCP_POOR,
      },
      ...(cwv.lcpElement && { element: cwv.lcpElement }),
      ...(cwv.lcpResourceUrl && { resourceUrl: cwv.lcpResourceUrl }),
      ...(cwv.lcpParts && { parts: cwv.lcpParts }),
    };
    const sample = `LCP is ${lcpSeconds}s, one sample from the render`;
    // Named in the message too: an agent reading findings never sees details
    const element = cwv.lcpElement ? `; LCP element: ${cwv.lcpElement}` : '';

    if (lcp < LCP_GOOD) {
      return pass('cwv-lcp', `${sample}, read about 1s after the page loaded (good, under 2.5s); an element drawn later is not seen`, details);
    }

    const disagreement = slowByFirstByteAlone(context, lcp, LCP_GOOD);
    if (disagreement) {
      return notMeasured('cwv-lcp', `Not judged: LCP was ${lcpSeconds}s, but ${describeReadings(disagreement)}. Without that wait it would be under 2.5s`, {
        ...details,
        ...disagreement,
      }, 'could-not-verify');
    }

    if (lcp <= LCP_POOR) {
      return warn('cwv-lcp', `${sample} (needs improvement, should be under 2.5s)${element}`, details);
    }

    return fail('cwv-lcp', `${sample} (poor, should be under 2.5s)${element}`, details);
  },
});
