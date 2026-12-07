import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { urlServiceFor, type UrlInfo } from '../../net/url-service.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';

/**
 * Normalize URL for comparison (lowercase host, consistent trailing slash)
 */
function normalizeUrl(url: string): string {
  try {
    const urlObj = new URL(url);
    let path = urlObj.pathname;
    if (path.length > 1 && path.endsWith('/')) {
      path = path.slice(0, -1);
    }
    return `${urlObj.protocol}//${urlObj.host.toLowerCase()}${path}${urlObj.search}`;
  } catch {
    return url.toLowerCase().replace(/\/$/, '');
  }
}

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
  while (redirectCount < MAX_HOPS) {
    const info = await hop(context, current);
    if (!(info.status >= 300 && info.status < 400 && info.location)) break;
    current = info.location;
    redirectCount++;
  }
  return { redirects: true, statusCode: first.status, finalUrl: current, chainLength: redirectCount };
}

/**
 * Rule: Canonical Redirect Chain
 *
 * Checks if the canonical URL redirects to another URL.
 * Canonical URLs should point directly to the final destination.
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
    const normalizedUrl = normalizeUrl(url);
    const normalizedCanonical = normalizeUrl(absoluteCanonical);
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
      chainLength: redirectInfo.chainLength,
    };

    // Error checking canonical
    if (redirectInfo.error) {
      return warn(
        'crawl-canonical-redirect',
        `Could not verify canonical URL: ${redirectInfo.error}`,
        { ...details, error: redirectInfo.error }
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
      const severity = redirectInfo.chainLength > 2 ? 'fail' : 'warn';
      const message =
        redirectInfo.chainLength > 1
          ? `Canonical URL has ${redirectInfo.chainLength}-redirect chain`
          : 'Canonical URL redirects to another URL';

      if (severity === 'fail') {
        return fail('crawl-canonical-redirect', message, {
          ...details,
          impact: 'A canonical that redirects sends crawlers through extra hops before the URL you want indexed',
          recommendation: `Update canonical to point directly to ${redirectInfo.finalUrl}`,
        });
      }

      return warn('crawl-canonical-redirect', message, {
        ...details,
        recommendation: `Update canonical to point directly to ${redirectInfo.finalUrl}`,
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
