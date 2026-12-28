import type { AuditContext, LcpParts } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { LCP_GOOD } from './lcp.js';
import { describeReadings, slowByFirstByteAlone } from './two-readings.js';

/**
 * A sub-part this long is worth working on by itself: a fifth of the 2.5 s
 * budget for a good LCP (web.dev, "Largest Contentful Paint",
 * https://web.dev/articles/lcp).
 */
const PART_MS = 500;

/**
 * The four sub-parts of LCP and what each one means, as web.dev's
 * "Optimize LCP" (https://web.dev/articles/optimize-lcp) splits it: time to
 * first byte, resource load delay, resource load duration and element render
 * delay. Each has its own fixes, so naming the largest says where to start.
 */
const PARTS: Record<keyof LcpParts, string> = {
  ttfb: 'time to first byte: the connection and server answering the page request',
  loadDelay: 'load delay: the wait before the browser starts fetching the LCP resource',
  loadTime: 'load time: downloading the LCP resource',
  renderDelay: 'render delay: the wait between the resource arriving and the element being drawn',
};

const seconds = (ms: number): string => `${(ms / 1000).toFixed(2)}s`;

/**
 * Rule: Slowest part of LCP
 *
 * When LCP is 2.5 s or more (not good, as `cwv-lcp` draws the line) and one
 * of its sub-parts is over 500 ms, names the largest sub-part. Advisory: it
 * explains `cwv-lcp`, which scores the total.
 */
export const lcpSubpartsRule = defineRule({
  id: 'perf-lcp-subparts',
  name: 'Slowest Part of LCP',
  description: 'When LCP is slow, names which of its four sub-parts takes the longest',
  category: 'perf',
  weight: 3,
  advisory: true,
  requiresRender: true,
  run: (context: AuditContext) => {
    const { cwv } = context;
    const lcp = cwv.lcp;
    if (lcp === undefined) {
      return notMeasured('perf-lcp-subparts', 'LCP was not measured in this render', undefined, 'probe-failed');
    }
    const base = {
      lcp,
      ...(cwv.lcpElement && { element: cwv.lcpElement }),
      ...(cwv.lcpResourceUrl && { resourceUrl: cwv.lcpResourceUrl }),
      thresholds: { lcp: LCP_GOOD, part: PART_MS },
    };
    if (lcp < LCP_GOOD) {
      return pass('perf-lcp-subparts', `LCP is ${seconds(lcp)}, under 2.5s`, { ...base, ...(cwv.lcpParts && { parts: cwv.lcpParts }) });
    }
    const parts = cwv.lcpParts;
    // cwv-lcp does not judge this value: there is no slow LCP to explain
    const disagreement = slowByFirstByteAlone(context, lcp, LCP_GOOD);
    if (disagreement) {
      return notMeasured('perf-lcp-subparts', `LCP was ${seconds(lcp)}, but ${describeReadings(disagreement)}`, {
        ...base,
        ...(parts && { parts }),
        ...disagreement,
      }, 'could-not-verify');
    }
    if (!parts) {
      return notMeasured(
        'perf-lcp-subparts',
        `LCP is ${seconds(lcp)}, but this render did not report its sub-parts`,
        base,
        'probe-failed'
      );
    }

    const [largest, ms] = (Object.entries(parts) as Array<[keyof LcpParts, number]>).reduce((top, entry) =>
      entry[1] > top[1] ? entry : top
    );
    const details = { ...base, parts, largest, largestMs: ms };
    if (ms <= PART_MS) {
      return pass(
        'perf-lcp-subparts',
        `LCP is ${seconds(lcp)}, but no sub-part is over 0.5s; the time is spread across all four`,
        details
      );
    }
    const element = cwv.lcpElement ? ` (LCP element: ${cwv.lcpElement})` : '';
    return warn(
      'perf-lcp-subparts',
      `LCP is ${seconds(lcp)} and its largest part is ${PARTS[largest]}, ${seconds(ms)}${element}`,
      details
    );
  },
});
