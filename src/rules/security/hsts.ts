import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { notToldFromLoopback } from '../loopback.js';

/**
 * The policy a browser reads from the header. A header sent twice arrives
 * joined by a comma, and only the first counts (RFC 6797, 8.1).
 */
export function firstHstsPolicy(header: string): string {
  return /^(?:[^,"]|"[^"]*"?)*/.exec(header)![0].trim();
}

/** Whether the header was sent more than once */
export const isHstsRepeated = (header: string): boolean => firstHstsPolicy(header).length < header.trim().length;

/**
 * Parse HSTS header value and extract directives
 */
function parseHstsHeader(value: string): {
  maxAge: number | null;
  includeSubDomains: boolean;
  preload: boolean;
} {
  const result = {
    maxAge: null as number | null,
    includeSubDomains: false,
    preload: false,
  };

  const directives = value.split(';').map((d) => d.trim().toLowerCase());

  for (const directive of directives) {
    if (directive.startsWith('max-age=')) {
      const ageValue = directive.substring(8);
      const parsed = parseInt(ageValue, 10);
      if (!Number.isNaN(parsed)) {
        result.maxAge = parsed;
      }
    } else if (directive === 'includesubdomains') {
      result.includeSubDomains = true;
    } else if (directive === 'preload') {
      result.preload = true;
    }
  }

  return result;
}

/**
 * Minimum recommended max-age: one year in seconds. Lighthouse's `has-hsts`
 * audit flags a max-age below 31536000 and recommends "a rollout in stages,
 * starting with a low max-age", so a short max-age warns rather than fails;
 * MDN's Strict-Transport-Security page uses the same year.
 */
const RECOMMENDED_MAX_AGE = 31536000;

/**
 * Rule: Check Strict-Transport-Security header is present
 *
 * Only HTTPS pages are judged. Browsers ignore the header on a response sent
 * over HTTP (MDN, Strict-Transport-Security,
 * https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security),
 * and a page served over HTTP is security-https's finding, so it is not
 * charged a second time here.
 */
export const hstsRule = defineRule({
  id: 'security-hsts',
  name: 'HSTS Header',
  description: 'Checks that Strict-Transport-Security header is present with appropriate settings',
  category: 'security',
  weight: 6,
  run: (context: AuditContext) => {
    const { headers } = context;
    // The header comes from the response that served the page, after redirects
    const url = finalUrlOf(context);

    // Frameworks leave the header out on localhost on purpose; one that is sent is read
    const local = headers['strict-transport-security'] && url.startsWith('https://')
      ? null
      : notToldFromLoopback('security-hsts', context, 'it cannot show whether the live site sends a Strict-Transport-Security header');
    if (local) return local;

    // HSTS only applies to HTTPS
    try {
      const urlObj = new URL(url);
      if (urlObj.protocol !== 'https:') {
        return notMeasured(
          'security-hsts',
          'HSTS applies only to pages served over HTTPS; security-https reports this HTTP page',
          { url, protocol: urlObj.protocol },
          'not-applicable'
        );
      }
    } catch {
      // Continue with check even if URL parsing fails
    }

    const hstsHeader = headers['strict-transport-security'];

    if (!hstsHeader) {
      return fail(
        'security-hsts',
        'Strict-Transport-Security header is missing',
        { url }
      );
    }

    const parsed = parseHstsHeader(firstHstsPolicy(hstsHeader));
    const details = {
      url,
      headerValue: hstsHeader,
      ...(isHstsRepeated(hstsHeader) && { sentMoreThanOnce: true }),
      ...parsed,
      recommendedMaxAge: RECOMMENDED_MAX_AGE,
    };

    if (parsed.maxAge === null) {
      return fail(
        'security-hsts',
        'HSTS header is present but max-age directive is missing or invalid',
        details
      );
    }

    // RFC 6797, 6.1.1: "A max-age value of zero ... signals the UA to cease
    // regarding the host as a Known HSTS Host"
    if (parsed.maxAge === 0) {
      return fail(
        'security-hsts',
        'HSTS is switched off: max-age=0 tells browsers to forget the policy',
        details
      );
    }

    if (parsed.maxAge < RECOMMENDED_MAX_AGE) {
      return warn(
        'security-hsts',
        `HSTS max-age is ${parsed.maxAge} seconds (recommended: ${RECOMMENDED_MAX_AGE} seconds / 1 year)`,
        details
      );
    }

    // Build a detailed pass message
    const features = ['max-age=' + parsed.maxAge];
    if (parsed.includeSubDomains) features.push('includeSubDomains');
    if (parsed.preload) features.push('preload');

    return pass(
      'security-hsts',
      `HSTS is properly configured: ${features.join('; ')}`,
      details
    );
  },
});
