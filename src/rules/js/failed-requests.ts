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

/** What a script asks for or sends once it runs, as opposed to a file the page is built from */
const DATA_TYPES = new Set(['fetch', 'xhr', 'ping']);

/** Hosts that only count visits, or record them and their errors: nothing a page shows comes from there */
const MEASUREMENT_HOST =
  /(?:^|\.)(?:google-analytics\.com|analytics\.google\.com|googletagmanager\.com|doubleclick\.net|clarity\.ms|hotjar\.(?:com|io)|connect\.facebook\.net|mxpnl\.com|mixpanel\.com|segment\.(?:com|io)|mc\.yandex\.(?:ru|com)|bat\.bing\.com|analytics\.tiktok\.com|ingest(?:\.[a-z]+)?\.sentry\.io)$/i;

/**
 * Whether a request only measures the visit: it goes to a measurement host, or
 * is Google Analytics' `/g/collect` sent through the site's own address, as a
 * first-party tag gateway does. Its property id tells it from a path of the site.
 */
function isMeasurement({ url }: FailedRequestInfo): boolean {
  if (!URL.canParse(url)) return false;
  const { hostname, pathname, searchParams } = new URL(url);
  return MEASUREMENT_HOST.test(hostname) || (pathname.endsWith('/g/collect') && /^G-/.test(searchParams.get('tid') ?? ''));
}

/**
 * A request the page or the browser called off before its answer came. No
 * server refused it: an analytics beacon still under way when the render ends
 * is recorded this way on every page. A file the page is built from counts
 * here only when nothing was lost: the same address loaded afterwards, or the
 * frame that asked for it was replaced. One that never came stays a failure.
 */
function isCancelled(request: FailedRequestInfo): boolean {
  if (request.failure !== 'net::ERR_ABORTED') return false;
  // A player stops a download itself once it has enough of the video
  if (request.resourceType === 'media') return true;
  return request.cancelled !== undefined || DATA_TYPES.has(request.resourceType) || isMeasurement(request);
}

/**
 * Requests that say nothing of the site when they fail:
 * - an address that is no web address, such as `chrome-extension://`: nothing
 *   was asked of a server;
 * - a `ping`, which only reports a visit and whose answer nobody reads;
 * - `/cdn-cgi/rum`, where Cloudflare's own measuring script reports;
 * - the 401 of a Turnstile challenge's `/pat/` address, which Cloudflare
 *   documents as expected: it asks for a Private Access Token few browsers
 *   have, and goes on without one;
 * - what the same challenge asks of a host under `challenges.cloudflare.com`,
 *   a test of the visitor's connection to a name that may not resolve.
 * A widget that does not load fails on its script, which is reported.
 */
function isNotTheSites({ url, resourceType, statusCode }: FailedRequestInfo): boolean {
  if (resourceType === 'ping') return true;
  if (!URL.canParse(url)) return false;
  const { protocol, hostname, pathname } = new URL(url);
  if (protocol !== 'http:' && protocol !== 'https:') return true;
  if (pathname === '/cdn-cgi/rum') return true;
  if (!pathname.startsWith('/cdn-cgi/challenge-platform/')) return false;
  if (hostname === 'challenges.cloudflare.com') return statusCode === 401 && pathname.includes('/pat/');
  return hostname.endsWith('.challenges.cloudflare.com') && DATA_TYPES.has(resourceType);
}

/** Hosts whose stylesheets only declare fonts: without one, the text shows in a fallback font */
const FONT_CSS_HOST = /^(?:fonts\.googleapis\.com|fonts\.bunny\.net|use\.typekit\.net|p\.typekit\.net)$/i;

function isFontStylesheet({ url, resourceType }: FailedRequestInfo): boolean {
  return resourceType === 'stylesheet' && URL.canParse(url) && FONT_CSS_HOST.test(new URL(url).hostname);
}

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
 * A cancelled request, and one that is not the site's own (`isNotTheSites`),
 * is counted apart. A request to an analytics host or for a font never fails
 * the page: neither changes what a crawler reads.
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

    const notTheSites = diagnostics.failedRequests.filter(isNotTheSites);
    const theSites = diagnostics.failedRequests.filter((request) => !isNotTheSites(request));
    const cancelled = theSites.filter(isCancelled);
    const failures = theSites.filter((request) => !isCancelled(request));
    // Requests the network policy did not let the browser make say nothing of
    // the page's own files: counted beside the failures, never among them
    const notRequested = diagnostics.blockedRequests ?? [];
    const critical = failures.filter(
      (request) => INDEXING_CRITICAL_TYPES.has(request.resourceType) && !isMeasurement(request) && !isFontStylesheet(request)
    );

    // The list is capped; the ledger counts every request
    const total = context.resourceLedger?.failedRequests;
    const beyondList = total !== undefined && total > diagnostics.failedRequests.length ? total - cancelled.length - notTheSites.length : undefined;
    const details = {
      failedCount: failures.length,
      ...(beyondList !== undefined && { totalFailedRequests: beyondList }),
      indexingCriticalCount: critical.length,
      byResourceType: countByType(failures),
      failures: failures.slice(0, 10).map(describe),
      ...(cancelled.length > 0 && { cancelledCount: cancelled.length, cancelled: cancelled.slice(0, 10).map(describe) }),
      ...(notTheSites.length > 0 && { notTheSitesCount: notTheSites.length, notTheSites: notTheSites.slice(0, 10).map(describe) }),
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
