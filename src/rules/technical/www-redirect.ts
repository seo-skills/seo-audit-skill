import type { AuditContext } from '../../types.js';
import { noAnswer, isPassingFailure } from '../no-answer.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { redirectChain, urlServiceFor } from '../../net/url-service.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { notToldFromLoopback } from '../loopback.js';
import { registrableDomain } from '../../crawler/scope.js';

/**
 * Gets the www and non-www versions of a URL
 */
function getWwwVariants(url: string): { wwwUrl: string; nonWwwUrl: string } | null {
  try {
    const urlObj = new URL(url);
    const hostname = urlObj.hostname;

    let wwwHostname: string;
    let nonWwwHostname: string;

    if (hostname.startsWith('www.')) {
      wwwHostname = hostname;
      nonWwwHostname = hostname.substring(4);
    } else {
      wwwHostname = `www.${hostname}`;
      nonWwwHostname = hostname;
    }

    // Create URLs with swapped hostnames
    const wwwUrl = new URL(url);
    wwwUrl.hostname = wwwHostname;

    const nonWwwUrl = new URL(url);
    nonWwwUrl.hostname = nonWwwHostname;

    return {
      wwwUrl: wwwUrl.href,
      nonWwwUrl: nonWwwUrl.href,
    };
  } catch {
    return null;
  }
}

/**
 * Determines the canonical hostname from the page
 */
function getCanonicalHostname(context: AuditContext): string | null {
  const { $ } = context;
  const canonicalLink = $('link[rel="canonical"]').attr('href');

  if (canonicalLink) {
    try {
      const canonicalUrl = new URL(canonicalLink);
      return canonicalUrl.hostname;
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Where one form of the host leads: the status, 0 for no answer, and the host
 * that gave it. `unknown` says why the request tells nothing: it timed out,
 * was cut short, or was one too many for the host.
 */
async function follow(context: AuditContext, url: string): Promise<{ status: number; host: string; unknown?: unknown }> {
  try {
    const end = await redirectChain(context, url);
    const at = { status: end.statusCode, host: new URL(end.finalUrl).hostname };
    if (at.status === 429) return { ...at, unknown: 'HTTP 429, too many requests' };
    if (at.status !== 0) return at;
    const { status, failure } = await urlServiceFor(context).firstHop(end.finalUrl);
    // A status here means the chain was longer than the walk
    if (status !== 0) return { ...at, unknown: 'too many redirects' };
    return isPassingFailure(failure) ? { ...at, unknown: failure } : at;
  } catch (error) {
    rethrowIfAborted(error, context.signal);
    return { status: 0, host: '', unknown: error };
  }
}

/**
 * Rule: Check www and non-www redirect to one canonical version
 *
 * Whether the two names lead to one host belongs to the site, not to a page:
 * a crawl asks both once, at the audited URL's path
 * (`UrlService.originUrl`), and every page reads those answers beside its
 * own canonical.
 */
export const wwwRedirectRule = defineRule({
  id: 'technical-www-redirect',
  name: 'WWW Redirect',
  description:
    'Checks that www and non-www versions redirect to one canonical version',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    // The host that served the page. A bare name that redirects to www. is
    // the www. site, and a canonical naming www. agrees with it
    const url = finalUrlOf(context);
    const local = notToldFromLoopback('technical-www-redirect', context, 'it cannot show whether www. and the bare name of the live site lead to one host');
    if (local) return local;
    const variants = getWwwVariants(urlServiceFor(context).originUrl(url));

    if (!variants) {
      return warn(
        'technical-www-redirect',
        'Could not determine www/non-www variants for this URL',
        { url }
      );
    }

    const { wwwUrl, nonWwwUrl } = variants;
    const currentHostname = new URL(url).hostname;
    const isWww = currentHostname.startsWith('www.');

    // Check canonical link
    const canonicalHostname = getCanonicalHostname(context);
    // A canonical on another site says nothing about the two names of this one
    const bareName = (host: string) => host.replace(/^www\./, '');
    const namesThisSite = canonicalHostname !== null && bareName(canonicalHostname) === bareName(currentHostname);

    // Check if both www and non-www are accessible
    const www = await follow(context, wwwUrl);
    const nonWww = await follow(context, nonWwwUrl);
    const results = { wwwStatus: www.status, nonWwwStatus: nonWww.status };

    const details = {
      url,
      wwwUrl,
      nonWwwUrl,
      currentIsWww: isWww,
      wwwStatus: results.wwwStatus,
      nonWwwStatus: results.nonWwwStatus,
      canonicalHostname,
    };

    // The host that served the page is there, so its silence is ours too
    const own = isWww ? www : nonWww;
    if (own.status === 0) own.unknown ??= 'no connection';
    if (www.unknown !== undefined) return noAnswer('technical-www-redirect', wwwUrl, www.unknown, details);
    if (nonWww.unknown !== undefined) return noAnswer('technical-www-redirect', nonWwwUrl, nonWww.unknown, details);

    // A status of 0 is no answer at all (no DNS, refused, no valid certificate). It is
    // not a redirect: the walk follows redirects, so a redirecting host
    // answers with its target's status. A host that does not respond cannot
    // serve a duplicate, so this passes, for that reason.
    if (results.wwwStatus === 0 || results.nonWwwStatus === 0) {
      const silentHost = new URL(results.wwwStatus === 0 ? wwwUrl : nonWwwUrl).hostname;
      const accessibleVersion = results.wwwStatus !== 0 ? 'www' : 'non-www';

      return pass(
        'technical-www-redirect',
        `${silentHost} does not respond over ${new URL(url).protocol.slice(0, -1)} (no DNS entry, connection or valid certificate), so only the ${accessibleVersion} version serves the site`,
        details
      );
    }

    // If canonical is set, use that to verify
    if (namesThisSite) {
      const canonicalIsWww = canonicalHostname.startsWith('www.');
      const canonicalMatchesCurrent =
        (canonicalIsWww && isWww) || (!canonicalIsWww && !isWww);

      if (canonicalMatchesCurrent) {
        return pass(
          'technical-www-redirect',
          `Canonical URL is set to ${canonicalIsWww ? 'www' : 'non-www'} version`,
          { ...details, canonicalMatchesCurrent }
        );
      } else {
        return warn(
          'technical-www-redirect',
          `Current page is ${isWww ? 'www' : 'non-www'} but canonical points to ${canonicalIsWww ? 'www' : 'non-www'}`,
          { ...details, canonicalMatchesCurrent }
        );
      }
    }

    // No canonical, but one name redirects to the other: one version serves
    // the site
    if (www.host === nonWww.host) {
      return pass('technical-www-redirect', `www and non-www both lead to ${www.host}`, details);
    }

    // One of the names leads to a third host: the site is not served twice, but
    // half of who types its address ends up somewhere else
    const [away, asked] = [
      [www, wwwUrl],
      [nonWww, nonWwwUrl],
    ].map(([end, asked]) => [end, asked] as [typeof www, string]).find(([end]) => end.status === 200 && bareName(end.host) !== bareName(currentHostname)) ?? [];
    if (away && asked) {
      const askedHost = new URL(asked).hostname;
      return fail('technical-www-redirect', `${askedHost} leads to ${away.host}, not to ${currentHostname}`, {
        ...details,
        leadsTo: away.host,
        recommendation: `Redirect https://${askedHost} to https://${currentHostname}`,
      });
    }

    // Both accessible, no canonical - this is a problem
    if (results.wwwStatus === 200 && results.nonWwwStatus === 200) {
      return fail(
        'technical-www-redirect',
        'Both www and non-www versions are accessible (should redirect to one canonical version)',
        details
      );
    }

    // Only a registered domain has a www. people try: nobody publishes or types
    // www.blog.example.com, so an error there loses no visitor
    const bareHost = new URL(nonWwwUrl).hostname;
    if (!isWww && results.wwwStatus >= 400 && registrableDomain(bareHost) !== bareHost) {
      return pass(
        'technical-www-redirect',
        `${bareHost} is a subdomain, and its www. form serves no page (HTTP ${results.wwwStatus})`,
        details
      );
    }

    // One returns non-200 status
    return warn(
      'technical-www-redirect',
      `WWW version returned ${results.wwwStatus}, non-www returned ${results.nonWwwStatus}`,
      details
    );
  },
});
