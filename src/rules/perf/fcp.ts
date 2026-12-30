import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { describeReadings, slowByFirstByteAlone } from './two-readings.js';

/**
 * FCP thresholds in milliseconds
 * Good: < 1800ms
 * Needs Improvement: 1800ms - 3000ms
 * Poor: > 3000ms
 */
const FCP_GOOD = 1800;
const FCP_POOR = 3000;

/**
 * Rule: Check First Contentful Paint (FCP) metric
 * FCP measures the time from when the page starts loading to when
 * any part of the page's content is rendered on the screen.
 *
 * Not measured when only the render's slow first byte makes it slow and the
 * run's own request of the page got a quick answer (`two-readings.ts`).
 */
export const fcpRule = defineRule({
  id: 'cwv-fcp',
  name: 'First Contentful Paint (FCP)',
  description:
    'Measures perceived load speed by checking when the first content is rendered',
  category: 'perf',
  weight: 15,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const { cwv } = context;
    const fcp = cwv.fcp;

    if (fcp === undefined) {
      return notMeasured('cwv-fcp', 'Could not measure First Contentful Paint', {
        metric: 'FCP',
        reason: 'Metric not available',
      });
    }

    const fcpSeconds = (fcp / 1000).toFixed(2);
    const details = {
      metric: 'FCP',
      value: fcp,
      valueFormatted: `${fcpSeconds}s`,
      threshold: {
        good: FCP_GOOD,
        poor: FCP_POOR,
      },
    };
    const sample = `FCP is ${fcpSeconds}s, one sample from the render`;

    if (fcp < FCP_GOOD) {
      return pass('cwv-fcp', `${sample} (good, under 1.8s)`, details);
    }

    const disagreement = slowByFirstByteAlone(context, fcp, FCP_GOOD);
    if (disagreement) {
      return notMeasured('cwv-fcp', `Not judged: FCP was ${fcpSeconds}s, but ${describeReadings(disagreement)}. Without that wait it would be under 1.8s`, {
        ...details,
        ...disagreement,
      }, 'could-not-verify');
    }

    if (fcp <= FCP_POOR) {
      return warn('cwv-fcp', `${sample} (needs improvement, should be under 1.8s)`, details);
    }

    return fail('cwv-fcp', `${sample} (poor, should be under 1.8s)`, details);
  },
});
