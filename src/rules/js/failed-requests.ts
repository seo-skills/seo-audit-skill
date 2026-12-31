import type { AuditContext, FailedRequestInfo } from '../../types.js';
import { defineRule, pass, warn, fail, renderRecordMissing } from '../define-rule.js';
import { isAdFile, missingFilesHost } from '../../site/missing-files.js';
import { sameSite } from '../../site/resources.js';
import { agree, counted } from '../count.js';
import { protectionAnswered } from './utils/refresh-page.js';

/**
 * Resource types whose failure can change what a crawler indexes.
 *
 * A broken script may never write the content it was responsible for, and a
 * broken stylesheet can leave content visually hidden. A broken tracking pixel
 * or font is a real bug but not an indexing one, so on a single page it is
 * reported without being treated as severe. Missing on most pages of the site
 * it is severe whatever its type (see `missingAcrossSite`).
 */
const INDEXING_CRITICAL_TYPES = new Set(['script', 'stylesheet', 'document', 'fetch', 'xhr']);

/** What a script asks for or sends once it runs, as opposed to a file the page is built from */
const DATA_TYPES = new Set(['fetch', 'xhr', 'ping']);

/** Hosts that only count visits, or record them and their errors: nothing a page shows comes from there */
export const MEASUREMENT_HOST =
  /(?:^|\.)(?:google-analytics\.com|analytics\.google\.com|googletagmanager\.com|doubleclick\.net|clarity\.ms|hotjar\.(?:com|io)|connect\.facebook\.net|mxpnl\.com|mixpanel\.com|segment\.(?:com|io)|mc\.yandex\.(?:ru|com)|bat\.bing\.com|analytics\.tiktok\.com|ingest(?:\.[a-z]+)?\.sentry\.io)$/i;

/**
 * Whether a request only measures the visit: it goes to a measurement host, or
 * is Google Analytics' `/g/collect`, or its short form `/g/c`, sent through the
 * site's own address, as a first-party tag gateway does. Its property id tells
 * it from a path of the site.
 */
function isMeasurement({ url }: FailedRequestInfo): boolean {
  if (!URL.canParse(url)) return false;
  const { hostname, pathname, searchParams } = new URL(url);
  return MEASUREMENT_HOST.test(hostname) || (/\/g\/c(?:ollect)?$/.test(pathname) && /^G-/.test(searchParams.get('tid') ?? ''));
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
  // "other" is what the browser asks for on its own or a script probes; no part of the page waits for it
  return request.cancelled !== undefined || request.resourceType === 'other' || DATA_TYPES.has(request.resourceType) || isMeasurement(request);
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

/**
 * A host named for measuring, such as `cdn.siteanalytics.example`: a part of
 * the name ends in one of these words.
 */
const NAMED_FOR_MEASURING = /(?:^|\.)[a-z0-9-]*(?:analytics|metrics|telemetry)\./i;

/**
 * Whether the site's own Content-Security-Policy refused a measuring tag of
 * another site. The name alone would not do: a host called analytics can serve
 * a chart the page shows. Nor would the refusal alone: a policy that forgot the
 * host of a library breaks the page. Together they say that the site does not
 * let a tag run that would only have counted the visit.
 */
function isRefusedMeasurement({ url, failure }: FailedRequestInfo, pageUrl: string): boolean {
  return isRefusedByPolicy({ failure }) && URL.canParse(url) && !sameSite(url, pageUrl) && NAMED_FOR_MEASURING.test(new URL(url).hostname);
}

/** The browser did not ask for it, because the page's Content-Security-Policy does not allow the address */
const isRefusedByPolicy = ({ failure }: Pick<FailedRequestInfo, 'failure'>): boolean => failure === 'csp';

/**
 * The end of an address that asks who is visiting, and no one's data by name or
 * number. `profile` counts after what it is the profile of: alone it can be a
 * page's content.
 */
const ASKS_WHO_VISITS = /\/(?:me|whoami|user|session|get-?session|current-?user|user-?info|(?:user|customer|account|member)\/profile)\/?$/;

/**
 * A script's question to its own site whether the visitor is signed in,
 * answered "no". 401 says that no one is signed in (RFC 9110, 15.5.2), which
 * is so for every audit and every crawler. 403 is not taken: it refuses
 * whoever asks, as a firewall does. Nor is a 401 for any other address: content
 * behind a sign-in is missing for a crawler too, and that is the finding.
 */
function isSignedOutAnswer({ url, resourceType, statusCode }: FailedRequestInfo, pageUrl: string): boolean {
  if (statusCode !== 401 || (resourceType !== 'fetch' && resourceType !== 'xhr') || !sameSite(url, pageUrl)) return false;
  // currentUser and current_user are current-user
  const path = new URL(url).pathname.replace(/([a-z])([A-Z])/g, '$1-$2').replace(/_/g, '-').toLowerCase();
  return ASKS_WHO_VISITS.test(path);
}

/**
 * Asked for by the document of another site's embedded frame, such as a
 * booking calendar: that site's file, missing from its part of the page. The
 * page's own text and code do not wait for it.
 */
const isInOthersFrame = ({ frameOrigin }: FailedRequestInfo, pageUrl: string): boolean => frameOrigin !== undefined && !sameSite(frameOrigin, pageUrl);

/** The site's own address broke down (5xx) under a script that asked it for data */
const isOwnServerError = ({ url, resourceType, statusCode }: FailedRequestInfo, pageUrl: string): boolean =>
  (resourceType === 'fetch' || resourceType === 'xhr') && statusCode !== undefined && statusCode >= 500 && sameSite(url, pageUrl);

const FEATURE_MAY_FAIL = "the site's own address answers a script with a server error, so a form or feature that uses it may not work for visitors";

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

/**
 * Of a page's failures, the site's own stylesheets, scripts, images and fonts
 * that do not exist and that most rendered pages of the crawl ask for: one
 * file to put back, not one fault per page. Worst first, each file once.
 */
function missingAcrossSite(context: AuditContext, failures: FailedRequestInfo[]) {
  const missing = context.site?.missingFiles?.get(missingFilesHost(context));
  if (!missing) return [];
  const files = new Map(failures.map((request) => [request.url, request]));
  return [...files.values()]
    .flatMap((request) => {
      const pages = missing.pagesByUrl.get(request.url);
      return pages === undefined ? [] : [{ request, pages, renderedPages: missing.renderedPages }];
    })
    .sort((a, b) => b.pages - a.pages || a.request.url.localeCompare(b.request.url));
}

/** What a page goes without when such a file is missing */
function impactOfMissing(types: Set<string>): string {
  const parts = [
    types.has('script') && 'the content a script writes',
    types.has('stylesheet') && 'the layout a stylesheet sets',
    types.has('font') && 'the typeface of a font (text shows in a fallback font)',
    types.has('image') && 'the image itself',
  ].filter(Boolean);
  return `Every page that asks for a missing file goes without it: ${parts.join(', ')}.`;
}

/** What the page goes without, said of the kinds that failed */
function impactOf(critical: FailedRequestInfo[]): string {
  const types = new Set(critical.map((request) => request.resourceType));
  return [
    types.has('script') && 'A script that never loads cannot render the content it is responsible for.',
    types.has('stylesheet') && 'A missing stylesheet can leave content hidden from a rendering crawler.',
    (types.has('fetch') || types.has('xhr')) && 'What a script would have built from the missing data is not there for a rendering crawler.',
    types.has('document') && 'What the frame would have shown is not on the page.',
    critical.some(isRefusedByPolicy) && REFUSED_BY_POLICY,
  ]
    .filter(Boolean)
    .join(' ');
}

const REFUSED_BY_POLICY = "The page's own Content-Security-Policy refused a request marked csp: allow the address there, or remove the tag.";

/** Compact one failure into a single reportable line */
function describe(request: FailedRequestInfo): string {
  return `${request.resourceType} ${request.failure}: ${request.url}${request.frameOrigin ? ` (in the embedded frame of ${request.frameOrigin})` : ''}`;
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
 * A cancelled request, one that is not the site's own (`isNotTheSites`) and
 * the answer that no visitor is signed in (`isSignedOutAnswer`) are counted
 * apart. A request to an analytics host or for a font never fails
 * the page: neither changes what a crawler reads. Nor does one another site's
 * embedded frame made. The exception is a file of
 * the site's own, a font included, that is missing on most pages of a crawl:
 * that is a fault of the whole site and fails. It is why the rule waits for
 * the crawl to end.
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
        'Rendered DOM not available - run with --render to capture failed resource requests'
      );
    }

    // What a protection service's check asked for is not the page's
    const blocked = protectionAnswered('js-failed-requests', context);
    if (blocked) return blocked;

    const notTheSites = diagnostics.failedRequests.filter(isNotTheSites);
    const theSites = diagnostics.failedRequests.filter((request) => !isNotTheSites(request));
    const cancelled = theSites.filter(isCancelled);
    const signedOut = theSites.filter((request) => isSignedOutAnswer(request, context.url));
    const failures = theSites.filter((request) => !isCancelled(request) && !signedOut.includes(request));
    // Requests the network policy did not let the browser make say nothing of
    // the page's own files: counted beside the failures, never among them
    const notRequested = diagnostics.blockedRequests ?? [];
    const critical = failures.filter(
      (request) => INDEXING_CRITICAL_TYPES.has(request.resourceType) && !isMeasurement(request) && !isAdFile(request.url) && !isRefusedMeasurement(request, context.url) && !isFontStylesheet(request) && !isInOthersFrame(request, context.url)
    );
    // What visitors lose is said first
    critical.sort((a, b) => Number(isOwnServerError(b, context.url)) - Number(isOwnServerError(a, context.url)));
    const inFrames = failures.filter((request) => isInOthersFrame(request, context.url));

    // The list is capped; the ledger counts every request
    const total = context.resourceLedger?.failedRequests;
    const beyondList = total !== undefined && total > diagnostics.failedRequests.length ? total - cancelled.length - notTheSites.length - signedOut.length : undefined;
    const details = {
      failedCount: failures.length,
      ...(beyondList !== undefined && { totalFailedRequests: beyondList }),
      indexingCriticalCount: critical.length,
      ...(inFrames.length > 0 && { inEmbeddedFramesCount: inFrames.length }),
      byResourceType: countByType(failures),
      failures: failures.slice(0, 10).map(describe),
      ...(cancelled.length > 0 && { cancelledCount: cancelled.length, cancelled: cancelled.slice(0, 10).map(describe) }),
      ...(notTheSites.length > 0 && { notTheSitesCount: notTheSites.length, notTheSites: notTheSites.slice(0, 10).map(describe) }),
      ...(signedOut.length > 0 && { signedOutCount: signedOut.length, signedOut: signedOut.slice(0, 10).map(describe) }),
      ...(notRequested.length > 0 && { notRequestedCount: notRequested.length, notRequested: notRequested.slice(0, 10).map(describe) }),
    };

    if (failures.length === 0) {
      return pass(
        'js-failed-requests',
        notRequested.length > 0
          ? `No page resource failed to load; ${counted(notRequested.length, 'request')} ${agree(notRequested.length, 'was', 'were')} not made under the network policy`
          : signedOut.length > 0
            ? `No page resource failed to load; ${counted(signedOut.length, 'request')} asked whether a visitor is signed in and ${agree(signedOut.length, 'was', 'were')} told no (HTTP 401)`
            : 'All page resources loaded successfully',
        details
      );
    }

    const siteWide = missingAcrossSite(context, failures);
    if (siteWide.length > 0) {
      const files = new Set(siteWide.map(({ request }) => request.url));
      const otherCritical = critical.filter((request) => !files.has(request.url));
      const listed = siteWide.slice(0, 5).map(({ request, pages, renderedPages }) => `${describe(request)} (on ${pages} of ${renderedPages} pages rendered)`);
      return fail(
        'js-failed-requests',
        `${counted(siteWide.length, 'file')} of the site's own ${agree(siteWide.length, 'is', 'are')} missing on most of its pages, so broken for the whole site: ${listed.join(', ')}${siteWide.length > listed.length ? `, and ${siteWide.length - listed.length} more` : ''}` +
          (otherCritical.length > 0
            ? `; also ${counted(otherCritical.length, criticalNoun(otherCritical))} failed on this page: ${describe(otherCritical[0])}${isOwnServerError(otherCritical[0], context.url) ? `; ${FEATURE_MAY_FAIL}` : ''}`
            : ''),
        {
          ...details,
          missingAcrossSite: siteWide.map(({ request, pages, renderedPages }) => ({ url: request.url, resourceType: request.resourceType, pages, renderedPages })),
          impact: impactOfMissing(new Set(siteWide.map(({ request }) => request.resourceType))),
        }
      );
    }

    if (critical.length > 0) {
      return fail(
        'js-failed-requests',
        `${counted(critical.length, criticalNoun(critical))} failed while rendering: ${describe(critical[0])}${isOwnServerError(critical[0], context.url) ? `; ${FEATURE_MAY_FAIL}` : ''}`,
        {
          ...details,
          impact: impactOf(critical),
          ...(isOwnServerError(critical[0], context.url) && { recommendation: 'Look up the error in the server log, and try the form or feature on this page yourself: it can be switched off without a sign.' }),
        }
      );
    }

    return warn(
      'js-failed-requests',
      `${counted(beyondList ?? failures.length, 'non-critical resource request')} failed while rendering: ${describe(failures[0])}`,
      {
        ...details,
        ...(failures.some(isRefusedByPolicy)
          ? { impact: REFUSED_BY_POLICY }
          : inFrames.length === failures.length && { impact: "Only what another site's embedded frame asked for failed. That site has to mend it; look whether the frame still does its work on the page." }),
      }
    );
  },
});
