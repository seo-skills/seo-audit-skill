import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';

/**
 * Valid X-Frame-Options values
 */
const VALID_X_FRAME_OPTIONS = ['deny', 'sameorigin'];

/**
 * The different values of the header. A header sent twice arrives joined by a
 * comma, and a browser reads the values as a set (WHATWG HTML, "check a
 * navigation response's adherence to `X-Frame-Options`"), so the same one twice
 * is one.
 */
export function frameOptions(header: string | undefined): string[] {
  return [...new Set((header ?? '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean))];
}

/**
 * The sources each enforced policy's `frame-ancestors` directive lists, or
 * an empty list when no policy has the directive. Several policies arrive
 * joined by commas, and each is enforced on its own.
 */
function frameAncestorsPolicies(csp: string | undefined): string[][] {
  if (!csp) return [];
  const policies: string[][] = [];
  for (const policy of csp.split(',')) {
    for (const directive of policy.split(';')) {
      const [name, ...sources] = directive.trim().split(/\s+/);
      if (name?.toLowerCase() === 'frame-ancestors') policies.push(sources.map((source) => source.toLowerCase()));
    }
  }
  return policies;
}

/**
 * A host source whose host is the bare wildcard: `*`, `https://*`,
 * `http://*:443` or `*:*`, with at most a `/` after it. CSP's host-part `*`
 * matches every host (CSP Level 3, "host-source" and "Does url match
 * expression in origin with redirect count?",
 * https://www.w3.org/TR/CSP3/#match-url-to-source-expression), so a port
 * still leaves every site. A longer path is compared with the framing
 * page's origin, whose path is `/`, so it is not counted here. Only `http`
 * and `https` (or no scheme) match the pages that frame others.
 */
const ANY_HOST_SOURCE = /^(?:https?:\/\/)?\*(?::(?:\d+|\*))?\/?$/;

/**
 * Whether a frame-ancestors source list lets any site frame the page: `*`,
 * a bare scheme such as `https:`, which matches every origin on it (MDN,
 * CSP frame-ancestors), or a wildcard host such as `https://*`.
 */
function allowsAnyAncestor(sources: string[]): boolean {
  return sources.some((source) => ANY_HOST_SOURCE.test(source) || /^[a-z][a-z0-9+.-]*:$/.test(source));
}

/**
 * Rule: Check X-Frame-Options header (advisory)
 *
 * Clickjacking harms pages that carry actions a framed click could trigger;
 * on most pages the harm cannot be judged from the page. Lighthouse's
 * `clickjacking-mitigation` audit is informative, with weight 0, and Google
 * says page experience aspects beyond Core Web Vitals do not help ranking.
 * So the finding is reported, not scored. MDN, X-Frame-Options
 * (https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Frame-Options):
 * DENY or SAMEORIGIN, or CSP `frame-ancestors`; `ALLOW-FROM` "is an obsolete
 * directive". A `frame-ancestors` that allows every site is no protection,
 * and browsers then ignore X-Frame-Options.
 */
export const xFrameRule = defineRule({
  id: 'security-x-frame-options',
  name: 'X-Frame-Options',
  description: 'Checks that X-Frame-Options header is set to DENY or SAMEORIGIN to prevent clickjacking',
  category: 'security',
  weight: 5,
  advisory: true,
  informational: true,
  run: (context: AuditContext) => {
    const { headers, url } = context;

    const xFrameOptions = headers['x-frame-options'];

    // Also check CSP frame-ancestors as it's the modern replacement
    const ancestorPolicies = frameAncestorsPolicies(headers['content-security-policy']);
    const hasFrameAncestors = ancestorPolicies.length > 0;
    // One policy that restricts framing is enough: every policy is enforced
    const restrictsFraming = ancestorPolicies.some((sources) => !allowsAnyAncestor(sources));

    const details = {
      url,
      xFrameOptions: xFrameOptions || null,
      hasFrameAncestors,
    };

    if (hasFrameAncestors && !restrictsFraming) {
      return fail(
        'security-x-frame-options',
        'CSP frame-ancestors allows any site to frame this page, and browsers ignore X-Frame-Options when frame-ancestors is set.',
        { ...details, frameAncestors: ancestorPolicies }
      );
    }

    // If neither header is present
    if (!xFrameOptions && !hasFrameAncestors) {
      return fail(
        'security-x-frame-options',
        'Neither X-Frame-Options nor CSP frame-ancestors is set. Site is vulnerable to clickjacking.',
        details
      );
    }

    // If CSP frame-ancestors is set but X-Frame-Options is not
    if (!xFrameOptions && hasFrameAncestors) {
      return pass(
        'security-x-frame-options',
        'CSP frame-ancestors directive is set (modern replacement for X-Frame-Options)',
        details
      );
    }

    // X-Frame-Options is present - validate its value
    const values = frameOptions(xFrameOptions);
    const normalizedValue = values.join(', ');

    // A frame-ancestors that restricts framing decides: browsers then ignore
    // X-Frame-Options (WHATWG HTML, "check a navigation response's adherence
    // to `X-Frame-Options`"), so an obsolete or invalid value does no harm
    if (restrictsFraming && !VALID_X_FRAME_OPTIONS.includes(normalizedValue)) {
      return pass(
        'security-x-frame-options',
        `CSP frame-ancestors restricts framing, so browsers ignore the X-Frame-Options value "${xFrameOptions}"`,
        { ...details, value: xFrameOptions }
      );
    }

    // Check for ALLOW-FROM which is deprecated and not widely supported
    if (normalizedValue.startsWith('allow-from')) {
      return warn(
        'security-x-frame-options',
        'X-Frame-Options ALLOW-FROM is deprecated and not supported in modern browsers. Use CSP frame-ancestors instead.',
        { ...details, value: xFrameOptions }
      );
    }

    // Check for valid values
    if (!VALID_X_FRAME_OPTIONS.includes(normalizedValue)) {
      return fail(
        'security-x-frame-options',
        `X-Frame-Options has invalid value "${xFrameOptions}". Should be DENY or SAMEORIGIN.`,
        { ...details, value: xFrameOptions }
      );
    }

    return pass(
      'security-x-frame-options',
      `X-Frame-Options is set to ${normalizedValue.toUpperCase()}${xFrameOptions.includes(',') ? ', in a header sent more than once' : ''}`,
      { ...details, value: xFrameOptions }
    );
  },
});
