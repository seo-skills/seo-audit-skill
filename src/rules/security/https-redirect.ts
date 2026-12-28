import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn, fail } from '../define-rule.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { urlServiceFor } from '../../net/url-service.js';
import { notToldFromLoopback } from '../loopback.js';
import { noAnswer } from '../no-answer.js';

/**
 * What `url` answers first: the status and the Location. The run's first-hop
 * check, so an http URL the crawl already asked is not asked again.
 */
async function checkRedirect(
  context: AuditContext,
  url: string
): Promise<{ statusCode: number; location: string | null }> {
  const info = await urlServiceFor(context).firstHop(url);
  return { statusCode: info.status, location: info.headers['location'] ?? info.location ?? null };
}

/**
 * Rule: Check that HTTP redirects to HTTPS
 *
 * The redirect belongs to the origin, not to a page, so a crawl asks it once,
 * at the audited URL's path (`UrlService.originUrl`), and every page reads
 * that answer.
 */
export const httpsRedirectRule = defineRule({
  id: 'security-https-redirect',
  name: 'HTTP to HTTPS Redirect',
  description: 'Checks that HTTP requests redirect to HTTPS',
  category: 'security',
  weight: 8,
  run: async (context: AuditContext) => {
    const { url } = context;
    const local = notToldFromLoopback('security-https-redirect', context, 'it cannot show whether the live site sends http:// to https://');
    if (local) return local;

    try {
      const urlObj = new URL(urlServiceFor(context).originUrl(url));

      // If current URL is already HTTP, that's a separate issue
      // This rule focuses on whether HTTP would redirect to HTTPS
      const httpUrl = `http://${urlObj.host}${urlObj.pathname}${urlObj.search}`;
      const expectedHttpsUrl = `https://${urlObj.host}${urlObj.pathname}${urlObj.search}`;

      const { statusCode, location } = await checkRedirect(context, httpUrl);

      const details = {
        httpUrl,
        expectedHttpsUrl,
        statusCode,
        redirectLocation: location,
      };

      if (statusCode === 0) {
        // A closed port 80 serves nothing unencrypted, and a slow network looks the same
        return notMeasured(
          'security-https-redirect',
          'The http:// address gave no answer, so there is no redirect to check',
          details,
          'could-not-verify'
        );
      }

      if (statusCode === 429) return noAnswer('security-https-redirect', httpUrl, 'HTTP 429, too many requests', details);

      // Check if it's a redirect status
      if (statusCode >= 300 && statusCode < 400) {
        if (location) {
          try {
            const locationUrl = new URL(location, httpUrl);
            if (locationUrl.protocol === 'https:') {
              return pass(
                'security-https-redirect',
                `HTTP redirects to HTTPS (${statusCode} -> ${location})`,
                details
              );
            } else {
              return fail(
                'security-https-redirect',
                `HTTP redirects to another HTTP URL instead of HTTPS (${statusCode} -> ${location})`,
                details
              );
            }
          } catch {
            return warn(
              'security-https-redirect',
              `HTTP redirects but location header is invalid: ${location}`,
              details
            );
          }
        }

        return warn(
          'security-https-redirect',
          `HTTP returns redirect status ${statusCode} but no Location header`,
          details
        );
      }

      // If HTTP returns 200, that's a problem
      if (statusCode === 200) {
        return fail(
          'security-https-redirect',
          'HTTP version is accessible without redirecting to HTTPS',
          details
        );
      }

      // Other status codes (4xx, 5xx) - might mean HTTP is blocked
      return warn(
        'security-https-redirect',
        `HTTP version returns status ${statusCode} (expected 301/302 redirect to HTTPS)`,
        details
      );
    } catch (error) {
      rethrowIfAborted(error, context.signal);
      return noAnswer('security-https-redirect', url.replace(/^https:/, 'http:'), error);
    }
  },
});
