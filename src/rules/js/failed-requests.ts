import type { AuditContext, FailedRequestInfo } from '../../types.js';
import { defineRule, pass, warn, fail, renderRecordMissing } from '../define-rule.js';
import { agree, counted } from '../count.js';

/**
 * Resource types whose failure can change what a crawler indexes.
 *
 * A broken script may never write the content it was responsible for, and a
 * broken stylesheet can leave content visually hidden. A broken tracking pixel
 * or font is a real bug but not an indexing one, so it is reported without
 * being treated as severe.
 */
const INDEXING_CRITICAL_TYPES = new Set(['script', 'stylesheet', 'document', 'fetch', 'xhr']);

/** Group failures by resource type for a readable summary */
function countByType(requests: FailedRequestInfo[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const request of requests) {
    counts[request.resourceType] = (counts[request.resourceType] ?? 0) + 1;
  }
  return counts;
}

/** What the failed requests were for, named in the message: a fetch is neither a script nor a stylesheet */
function criticalNoun(requests: FailedRequestInfo[]): string {
  const code = requests.some((request) => ['script', 'stylesheet'].includes(request.resourceType));
  const data = requests.some((request) => ['fetch', 'xhr'].includes(request.resourceType));
  const frame = requests.some((request) => request.resourceType === 'document');
  return `${[code && 'script/stylesheet', data && 'data', frame && 'document'].filter(Boolean).join(' or ')} request`;
}

/** Compact one failure into a single reportable line */
function describe(request: FailedRequestInfo): string {
  return `${request.resourceType} ${request.failure}: ${request.url}`;
}

/**
 * Rule: Failed Resource Requests
 *
 * Reports subresources that failed to load while the page rendered - both
 * network-level failures (DNS, connection refused) and error statuses on
 * requests that completed.
 *
 * A 404 on a script is invisible to a static HTML audit: the tag is present
 * and well-formed, and only a real fetch reveals that nothing came back.
 *
 * The listed failures stop at a cap; when the render reported a resource
 * ledger, its count of every failed request is given beside them.
 */
export const failedRequestsRule = defineRule({
  id: 'js-failed-requests',
  name: 'Failed Resource Requests',
  description:
    'Reports scripts, stylesheets and other subresources that failed to load while rendering',
  category: 'js',
  weight: 8,
  requiresRender: true,
  run: (context: AuditContext) => {
    const diagnostics = context.renderDiagnostics;

    if (!diagnostics) {
      return renderRecordMissing(
        'js-failed-requests',
        context,
        'failed requests',
        'Rendered DOM not available - run with --cwv to capture failed resource requests'
      );
    }

    const failures = diagnostics.failedRequests;
    // Requests the network policy did not let the browser make say nothing of
    // the page's own files: counted beside the failures, never among them
    const notRequested = diagnostics.blockedRequests ?? [];
    const critical = failures.filter((request) =>
      INDEXING_CRITICAL_TYPES.has(request.resourceType)
    );

    // The list is capped; the ledger counts every request
    const total = context.resourceLedger?.failedRequests;
    const beyondList = total !== undefined && total > failures.length ? total : undefined;
    const details = {
      failedCount: failures.length,
      ...(beyondList !== undefined && { totalFailedRequests: beyondList }),
      indexingCriticalCount: critical.length,
      byResourceType: countByType(failures),
      failures: failures.slice(0, 10).map(describe),
      ...(notRequested.length > 0 && { notRequestedCount: notRequested.length, notRequested: notRequested.slice(0, 10).map(describe) }),
    };

    if (failures.length === 0) {
      return pass(
        'js-failed-requests',
        notRequested.length > 0
          ? `No page resource failed to load; ${counted(notRequested.length, 'request')} ${agree(notRequested.length, 'was', 'were')} not made under the network policy`
          : 'All page resources loaded successfully',
        details
      );
    }

    if (critical.length > 0) {
      return fail(
        'js-failed-requests',
        `${counted(critical.length, criticalNoun(critical))} failed while rendering: ${describe(critical[0])}`,
        {
          ...details,
          impact: critical.some((request) => ['script', 'stylesheet'].includes(request.resourceType))
            ? 'A script that never loads cannot render the content it is responsible for, and a missing stylesheet can leave content hidden from a rendering crawler.'
            : 'What a script would have built from this answer may be missing for a rendering crawler.',
        }
      );
    }

    return warn(
      'js-failed-requests',
      `${counted(beyondList ?? failures.length, 'non-critical resource request')} failed while rendering: ${describe(failures[0])}`,
      details
    );
  },
});
