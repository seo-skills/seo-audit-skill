import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';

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
    // Named in the message too: an agent reading findings never sees details
    const element = cwv.lcpElement ? `; LCP element: ${cwv.lcpElement}` : '';

    if (lcp < LCP_GOOD) {
      return pass('cwv-lcp', `LCP is ${lcpSeconds}s (good, under 2.5s)`, details);
    }

    if (lcp <= LCP_POOR) {
      return warn('cwv-lcp', `LCP is ${lcpSeconds}s (needs improvement, should be under 2.5s)${element}`, details);
    }

    return fail('cwv-lcp', `LCP is ${lcpSeconds}s (poor, should be under 2.5s)${element}`, details);
  },
});
