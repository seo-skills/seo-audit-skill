import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';

/** Valid Referrer-Policy values */
const VALID_POLICIES = [
  'no-referrer',
  'no-referrer-when-downgrade',
  'origin',
  'origin-when-cross-origin',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
  'unsafe-url',
];

/** Recommended secure policies */
const RECOMMENDED_POLICIES = [
  'no-referrer',
  'strict-origin',
  'strict-origin-when-cross-origin',
  'same-origin',
];

/**
 * Rule: Referrer-Policy
 *
 * Checks that a Referrer-Policy is set by header or meta tag.
 * Controls how much referrer information is passed to other sites.
 */
export const referrerPolicyRule = defineRule({
  id: 'security-referrer-policy',
  name: 'Referrer-Policy',
  description: 'Checks that a Referrer-Policy is set by header or meta tag',
  category: 'security',
  weight: 2,
  run: (context: AuditContext) => {
    const { headers, $, url } = context;

    // Check header first
    let policy = headers['referrer-policy'];
    let source: 'header' | 'meta' = 'header';

    // Fall back to meta tag
    if (!policy) {
      const metaReferrer = $('meta[name="referrer" i]').attr('content');
      if (metaReferrer) {
        policy = metaReferrer;
        source = 'meta';
      }
    }

    if (!policy) {
      return warn(
        'security-referrer-policy',
        'Referrer-Policy is not set. Consider adding to control referrer information.',
        { url }
      );
    }

    // A header may list several for older browsers: the last known one applies (W3C Referrer Policy, 8.1). A meta tag holds one
    const known = source === 'header' ? policy.split(',').map((one) => one.trim()).filter((one) => VALID_POLICIES.includes(one.toLowerCase())) : [];
    const applied = known.at(-1) ?? policy;
    const normalizedPolicy = applied.toLowerCase().trim();

    // Invalid policy value
    if (!VALID_POLICIES.includes(normalizedPolicy)) {
      return warn(
        'security-referrer-policy',
        `Invalid Referrer-Policy value: "${policy}"`,
        {
          url,
          policy,
          source,
          validPolicies: VALID_POLICIES,
        }
      );
    }

    // unsafe-url leaks full URL to all origins
    if (normalizedPolicy === 'unsafe-url') {
      return warn(
        'security-referrer-policy',
        'Referrer-Policy "unsafe-url" leaks full URL to all origins. Consider a stricter policy.',
        {
          url,
          policy,
          ...(applied !== policy && { applied }),
          source,
          recommendation: 'strict-origin-when-cross-origin',
        }
      );
    }

    const isRecommended = RECOMMENDED_POLICIES.includes(normalizedPolicy);

    return pass(
      'security-referrer-policy',
      `Referrer-Policy is set to "${applied}"${isRecommended ? ' (recommended)' : ''}`,
      {
        url,
        policy,
        ...(applied !== policy && { applied }),
        source,
        isRecommended,
      }
    );
  },
});
