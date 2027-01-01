import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { registrableDomain } from '../../crawler/scope.js';
import { notToldFromLoopback } from '../loopback.js';
import { firstHstsPolicy, isHstsRepeated } from './hsts.js';

/**
 * Rule: the HSTS header covers subdomains and asks for the preload list.
 *
 * `security-hsts` scores the header and its max-age. These two directives are
 * a choice a site makes, not a fault, so what is missing is listed here and
 * never scored.
 *
 * Preload is asked of the registered domain only: the list takes
 * `example.com` with everything under it, from a header `example.com` sends
 * (hstspreload.org, "Submission Requirements"), never `www.example.com`.
 */
export const hstsDirectivesRule = defineRule({
  id: 'security-hsts-directives',
  name: 'HSTS Directives',
  description: 'Checks whether Strict-Transport-Security has includeSubDomains and preload',
  category: 'security',
  weight: 2,
  advisory: true,
  run: (context: AuditContext) => {
    const id = 'security-hsts-directives';
    const { headers } = context;
    const hstsHeader = headers['strict-transport-security'];
    const local = hstsHeader && finalUrlOf(context).startsWith('https://')
      ? null
      : notToldFromLoopback(id, context, 'it cannot show whether the live site sends a Strict-Transport-Security header');
    if (local) return local;
    if (!finalUrlOf(context).startsWith('https://')) {
      return notMeasured(
        id,
        'HSTS applies only to pages served over HTTPS; security-https reports this HTTP page',
        undefined,
        'not-applicable'
      );
    }
    if (!hstsHeader) {
      return notMeasured(
        id,
        'No HSTS header on an HTTPS page to read directives from; security-hsts reports a missing one',
        undefined,
        'not-applicable'
      );
    }

    const policy = firstHstsPolicy(hstsHeader);
    if (/(?:^|;)\s*max-age\s*=\s*"?0+"?\s*(?:;|$)/i.test(policy)) {
      return notMeasured(
        id,
        'The HSTS header switches HSTS off (max-age=0), so its directives do nothing; security-hsts reports it',
        { hstsHeader },
        'not-applicable'
      );
    }

    const directives = new Set(policy.toLowerCase().split(';').map((directive) => directive.trim()));
    const hasIncludeSubDomains = directives.has('includesubdomains');
    const hasPreload = directives.has('preload');
    const host = new URL(finalUrlOf(context)).hostname;
    const domain = registrableDomain(host);
    const canPreload = domain === host;
    const missing = [...(hasIncludeSubDomains ? [] : ['includeSubDomains']), ...(hasPreload || !canPreload ? [] : ['preload'])];
    const repeated = isHstsRepeated(hstsHeader);
    const twice = repeated ? '; the header is sent more than once, and browsers read the first only' : '';
    const details = {
      hstsHeader,
      ...(repeated && { sentMoreThanOnce: true }),
      hasIncludeSubDomains,
      hasPreload,
      canPreload,
      hasUpgradeInsecureRequests: (headers['content-security-policy'] ?? '').toLowerCase().includes('upgrade-insecure-requests'),
    };
    if (missing.length === 0) {
      return pass(
        id,
        `${canPreload
          ? 'HSTS has includeSubDomains and preload'
          : `HSTS has includeSubDomains; preload is for a registered domain${domain ? ` (${domain})` : ''}, not for this host`}${twice}`,
        details
      );
    }
    return warn(id, `The HSTS header has no ${missing.join(' or ')}${twice}`, {
      ...details,
      missingDirectives: missing,
      recommendation: `Add ${missing.join(' and ')} to the Strict-Transport-Security header once every subdomain works over HTTPS${missing.includes('preload') ? '; put preload in last, and only on the registered domain (example.com, not www.example.com), since browsers keep to it for months after you take it out' : ''}${repeated ? '. Send the header once' : ''}`,
    });
  },
});
