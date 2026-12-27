import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { notToldFromLoopback } from '../loopback.js';

/**
 * Rule: the HSTS header covers subdomains and asks for the preload list.
 *
 * `security-hsts` scores the header and its max-age. These two directives are
 * a choice a site makes, not a fault, so what is missing is listed here and
 * never scored.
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

    const directives = new Set(hstsHeader.toLowerCase().split(';').map((directive) => directive.trim()));
    const hasIncludeSubDomains = directives.has('includesubdomains');
    const hasPreload = directives.has('preload');
    const missing = [...(hasIncludeSubDomains ? [] : ['includeSubDomains']), ...(hasPreload ? [] : ['preload'])];
    const details = {
      hstsHeader,
      hasIncludeSubDomains,
      hasPreload,
      hasUpgradeInsecureRequests: (headers['content-security-policy'] ?? '').toLowerCase().includes('upgrade-insecure-requests'),
    };
    if (missing.length === 0) return pass(id, 'HSTS has includeSubDomains and preload', details);
    return warn(id, `The HSTS header has no ${missing.join(' or ')}`, {
      ...details,
      missingDirectives: missing,
      recommendation: `Add ${missing.join(' and ')} to the Strict-Transport-Security header once every subdomain works over HTTPS`,
    });
  },
});
