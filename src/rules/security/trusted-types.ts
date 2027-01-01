import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';

/**
 * Rule: Check for Trusted Types enforcement in CSP
 *
 * Only graded on sites that already ship a CSP. Trusted Types is a hardening
 * step for policies that exist; reporting it against sites with no CSP at all
 * would repeat what `security-csp` already says.
 */
export const trustedTypesRule = defineRule({
  id: 'security-trusted-types',
  name: 'Trusted Types',
  description:
    'Checks that the Content-Security-Policy requires Trusted Types for DOM XSS sinks',
  category: 'security',
  weight: 2,
  run: (context: AuditContext) => {
    const { headers, url } = context;

    const enforced = headers['content-security-policy'];
    const header = enforced ?? headers['content-security-policy-report-only'];
    const reportOnly = enforced === undefined;

    if (!header) {
      return notMeasured(
        'security-trusted-types',
        'No Content-Security-Policy, so Trusted Types cannot be enforced yet',
        { url },
        'not-applicable'
      );
    }

    const normalized = header.toLowerCase();
    if (!/(?:^|;)\s*(?:script-src|default-src|require-trusted-types-for)/.test(normalized)) {
      return notMeasured(
        'security-trusted-types',
        'The Content-Security-Policy sets no rules for scripts yet; security-csp lists the missing directives',
        { url },
        'not-applicable'
      );
    }
    const requiresTrustedTypes = normalized.includes('require-trusted-types-for');
    const details = {
      url,
      requiresTrustedTypes,
      hasTrustedTypesDirective: normalized.includes('trusted-types'),
      ...(reportOnly && { reportOnly }),
    };

    if (!requiresTrustedTypes) {
      return warn(
        'security-trusted-types',
        reportOnly
          ? 'The Content-Security-Policy is report-only, so it blocks nothing; nor does it set require-trusted-types-for'
          : "Content-Security-Policy does not set require-trusted-types-for 'script', which would block DOM-based XSS sinks.",
        details
      );
    }

    return pass(
      'security-trusted-types',
      reportOnly
        ? 'The Content-Security-Policy asks for Trusted Types, but it is report-only, so nothing is enforced yet'
        : 'Content-Security-Policy requires Trusted Types for script sinks',
      details
    );
  },
});
