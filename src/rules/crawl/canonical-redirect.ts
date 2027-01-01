import { advisedAddress } from '../../shared/advised-address.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { urlServiceFor, type UrlInfo } from '../../net/url-service.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { comparableUrl } from './comparable-url.js';
import { isRefusal } from '../../site/groups.js';
import { registrableDomain } from '../../crawler/scope.js';
import { judgeRobotsTargets, TARGET_AGENT } from '../../crawler/robots.js';
import { lookupPage } from './site-page-utils.js';

/** Most redirects followed, the first included, so `chainLength` stops at 6 */
const MAX_HOPS = 6;

/**
 * One hop, as a status check: HEAD, asked again with GET when HEAD gets no
 * answer or an error. Some servers refuse HEAD outright (405 Method Not
 * Allowed, 501 Not Implemented, or a 403 from a firewall) while serving the
 * page to GET (RFC 9110 §9.3.2: HEAD should answer as GET would, but not all
 * servers do), so a HEAD error alone does not mean the canonical is broken.
 */
function hop(context: AuditContext, url: string): Promise<UrlInfo> {
  return urlServiceFor(context).get(url, { followRedirects: false });
}

/**
 * Check if canonical URL redirects
 * Returns final URL if redirect chain is detected
 */
async function checkCanonicalRedirect(
  context: AuditContext,
  canonicalUrl: string
): Promise<{
  redirects: boolean;
  statusCode: number;
  finalUrl?: string;
  /** What the last address answered; absent while the redirects go on */
  end?: UrlInfo;
  chainLength: number;
  error?: string;
}> {
  const first = await hop(context, canonicalUrl);
  if (first.status === 0) {
    return { redirects: false, statusCode: 0, chainLength: 0, error: first.failure ?? 'network' };
  }
  if (!(first.status >= 300 && first.status < 400 && first.location)) {
    return { redirects: false, statusCode: first.status, chainLength: 0 };
  }
  // The first redirect, then up to five more hops
  let current = first.location;
  let redirectCount = 1;
  let end: UrlInfo | undefined;
  while (redirectCount < MAX_HOPS) {
    const info = await hop(context, current);
    if (!(info.status >= 300 && info.status < 400 && info.location)) {
      end = info;
      break;
    }
    current = info.location;
    redirectCount++;
  }
  return { redirects: true, statusCode: first.status, finalUrl: current, ...(end && { end }), chainLength: redirectCount };
}

/** Why the address the redirects end at is no canonical for this page; undefined when it may be one */
function unfitEnd(context: AuditContext, finalUrl: string, end: UrlInfo | undefined, own: string): string | undefined {
  const type = end?.contentType?.split(';')[0].trim().toLowerCase();
  if (type && !/^(?:text\/html|application\/xhtml\+xml)$/.test(type)) return `is a file (${type}), not a page`;
  if (context.site && lookupPage(context.site, finalUrl)?.noindex) return 'is noindex';
  const robots = context.staging ? undefined : judgeRobotsTargets(context, [finalUrl], TARGET_AGENT);
  if (robots?.kind === 'judged' && robots.blocked.length > 0) return 'is disallowed by robots.txt';
  const [to, from] = [finalUrl, own].map((url) => new URL(url).hostname);
  if ((registrableDomain(to) ?? to) !== (registrableDomain(from) ?? from)) return 'is on another site';
  return undefined;
}

/**
 * Rule: Canonical Redirect Chain
 *
 * Checks if the canonical URL redirects to another URL.
 * Canonical URLs should point directly to the final destination. Where that is
 * no page to index (an error, a file, a noindex page, another site), the advice
 * is another. An address that gives no answer, or refuses the one who asks
 * (401, 403, 429), could not be verified and is not called broken.
 * A page without a canonical has nothing to check here.
 */
export const canonicalRedirectRule = defineRule({
  id: 'crawl-canonical-redirect',
  name: 'Canonical Redirect Chain',
  description: 'Checks that canonical URLs do not redirect',
  category: 'crawl',
  weight: 15,
  run: async (context: AuditContext) => {
    const { $ } = context;
    // A canonical naming the URL that served the page is self-referencing
    const url = finalUrlOf(context);

    // Get canonical URL
    const canonical = $('link[rel="canonical"]').attr('href');

    // A missing canonical is core-canonical-present's finding, not this one's
    if (!canonical) {
      return notMeasured(
        'crawl-canonical-redirect',
        'The page has no canonical to follow',
        { hasCanonical: false },
        'not-applicable'
      );
    }

    // Resolve relative canonical to absolute URL
    let absoluteCanonical: string;
    try {
      absoluteCanonical = new URL(canonical, baseUrlOf(context)).href;
    } catch {
      return fail(
        'crawl-canonical-redirect',
        'Canonical URL is malformed',
        { canonical, error: 'Could not parse URL' }
      );
    }

    // Check if canonical is self-referencing
    const normalizedUrl = comparableUrl(url);
    const normalizedCanonical = comparableUrl(absoluteCanonical);
    const isSelfReferencing = normalizedUrl === normalizedCanonical;

    // Check if canonical redirects
    const redirectInfo = await checkCanonicalRedirect(context, absoluteCanonical);

    const details = {
      canonical: absoluteCanonical,
      currentUrl: url,
      isSelfReferencing,
      redirects: redirectInfo.redirects,
      statusCode: redirectInfo.statusCode,
      finalUrl: redirectInfo.finalUrl,
      ...(redirectInfo.end && { finalStatus: redirectInfo.end.status }),
      chainLength: redirectInfo.chainLength,
    };

    // Error checking canonical
    if (redirectInfo.error) {
      return notMeasured(
        'crawl-canonical-redirect',
        `Could not verify canonical URL: ${redirectInfo.error}`,
        { ...details, error: redirectInfo.error },
        'could-not-verify'
      );
    }
    if (isRefusal(redirectInfo.statusCode)) {
      return notMeasured(
        'crawl-canonical-redirect',
        `Could not verify canonical URL: the server refused the request (HTTP ${redirectInfo.statusCode})`,
        details,
        'could-not-verify'
      );
    }

    // Canonical returns 4xx/5xx
    if (redirectInfo.statusCode >= 400) {
      return fail(
        'crawl-canonical-redirect',
        `Canonical URL returns HTTP ${redirectInfo.statusCode}`,
        {
          ...details,
          impact: 'Canonical pointing to an error page',
          recommendation: 'Update canonical to point to a valid URL',
        }
      );
    }

    // Canonical redirects (chain detected)
    if (redirectInfo.redirects) {
      const finalUrl = redirectInfo.finalUrl!;
      const endStatus = redirectInfo.end?.status ?? 0;
      if (endStatus >= 400 && !isRefusal(endStatus)) {
        return fail('crawl-canonical-redirect', `Canonical URL redirects to a page that answers HTTP ${endStatus}`, {
          ...details,
          impact: 'The canonical leads to an error page',
          recommendation: `Point the canonical at a page that exists: this page's own address, ${url}, or that of the page it repeats`,
        });
      }
      const unfit = unfitEnd(context, finalUrl, redirectInfo.end, url);
      const recommendation =
        unfit !== undefined
          ? `Do not point the canonical at ${advisedAddress(finalUrl)}, where it leads: that ${unfit}. Name this page's own address, ${url}`
          : comparableUrl(finalUrl) === normalizedUrl
            ? `Update canonical to point directly to ${advisedAddress(finalUrl)}`
            : `Update canonical to point directly to ${advisedAddress(finalUrl)} if this page repeats that one; if not, name this page's own address, ${url}`;
      const severity = redirectInfo.chainLength > 2 ? 'fail' : 'warn';
      const message =
        redirectInfo.chainLength > 1
          ? `Canonical URL has ${redirectInfo.chainLength}-redirect chain`
          : 'Canonical URL redirects to another URL';

      if (severity === 'fail') {
        return fail('crawl-canonical-redirect', message, {
          ...details,
          impact: 'A canonical that redirects sends crawlers through extra hops before the URL you want indexed',
          recommendation,
        });
      }

      return warn('crawl-canonical-redirect', message, {
        ...details,
        recommendation,
      });
    }

    // No redirect - canonical is good
    return pass(
      'crawl-canonical-redirect',
      isSelfReferencing
        ? 'Canonical is self-referencing and does not redirect'
        : 'Canonical URL does not redirect',
      details
    );
  },
});
