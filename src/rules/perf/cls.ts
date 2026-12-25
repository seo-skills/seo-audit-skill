import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';

/**
 * CLS thresholds (unitless score)
 * Good: < 0.1
 * Needs Improvement: 0.1 - 0.25
 * Poor: > 0.25
 */
export const CLS_GOOD = 0.1;
const CLS_POOR = 0.25;

/**
 * Rule: Check Cumulative Layout Shift (CLS) metric
 * CLS measures visual stability - how much the page layout shifts
 * during the loading phase.
 */
export const clsRule = defineRule({
  id: 'cwv-cls',
  name: 'Cumulative Layout Shift (CLS)',
  description:
    'Measures visual stability by checking how much the page layout shifts during loading',
  category: 'perf',
  weight: 25,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const { cwv } = context;
    const cls = cwv.cls;

    if (cls === undefined) {
      return notMeasured('cwv-cls', 'Could not measure Cumulative Layout Shift', {
        metric: 'CLS',
        reason: 'Metric not available',
      });
    }

    const clsFormatted = cls.toFixed(3);
    // The single largest shift: the first element it moved, its score and
    // time. perf-cls-unsized-image says when an image without dimensions
    // caused it.
    const shift = cwv.clsShift;
    const target = cwv.clsLargestShiftTarget ?? shift?.sources[0];
    const details = {
      metric: 'CLS',
      value: cls,
      valueFormatted: clsFormatted,
      threshold: {
        good: CLS_GOOD,
        poor: CLS_POOR,
      },
      ...(target && {
        largestShift: {
          element: target,
          ...(shift && { value: shift.value, time: shift.time, moved: shift.sources }),
        },
      }),
    };
    // Named in the message too: an agent reading findings never sees details
    const moved = target ? `; the largest shift moved ${target}` : '';

    if (cls < CLS_GOOD) {
      return pass('cwv-cls', `CLS is ${clsFormatted} (good, under 0.1)`, details);
    }

    if (cls <= CLS_POOR) {
      return warn('cwv-cls', `CLS is ${clsFormatted} (needs improvement, should be under 0.1)${moved}`, details);
    }

    return fail('cwv-cls', `CLS is ${clsFormatted} (poor, should be under 0.1)${moved}`, details);
  },
});
