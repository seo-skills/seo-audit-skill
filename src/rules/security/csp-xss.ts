import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';

/**
 * Parse a CSP header into directive name -> source list.
 */
function parseDirectives(header: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of header.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    const name = tokens.shift()?.toLowerCase();
    if (name) directives.set(name, tokens);
  }
  return directives;
}

const REPORT_ONLY = 'The Content-Security-Policy is report-only, so it stops no script';

/** Addresses of script-src a message names */
const MAX_NAMED = 3;

/**
 * Rule: Grade Content-Security-Policy strength against XSS
 *
 * Separate from `security-csp`, which only asks whether a policy exists. A CSP
 * carrying 'unsafe-inline' without a nonce, or a wildcard script source, blocks
 * nothing in practice — presence alone is not protection.
 *
 * A policy sent as Content-Security-Policy-Report-Only alone blocks nothing
 * whatever it says (MDN). It is graded as what it would do once enforced, and
 * every message says so; that it is not enforced is security-csp's finding.
 */
export const cspXssRule = defineRule({
  id: 'security-csp-xss',
  name: 'CSP Strength Against XSS',
  description:
    'Checks that the Content-Security-Policy actually constrains script execution',
  category: 'security',
  weight: 6,
  run: (context: AuditContext) => {
    const { headers, url } = context;

    const header =
      headers['content-security-policy'] ?? headers['content-security-policy-report-only'];

    // Absence is already reported by security-csp; grading it again would
    // penalise the same gap twice.
    if (!header) {
      return notMeasured('security-csp-xss', 'No Content-Security-Policy to grade', { url }, 'not-applicable');
    }

    const directives = parseDirectives(header);
    const scriptSrc = directives.get('script-src') ?? directives.get('default-src') ?? directives.get('script-src-elem') ?? [];

    // A policy about framing or upgrades alone has no word on scripts, the same
    // as no policy: security-csp lists the script directives it lacks
    if (!directives.has('script-src') && !directives.has('script-src-elem') && !directives.has('default-src')) {
      return notMeasured(
        'security-csp-xss',
        'The Content-Security-Policy sets no rules for scripts, so there is none to grade; security-csp lists the missing directives',
        { url, directives: [...directives.keys()] },
        'not-applicable'
      );
    }

    const sources = scriptSrc.map((s) => s.toLowerCase());

    const hasNonceOrHash = sources.some(
      (s) => s.startsWith("'nonce-") || s.startsWith("'sha256-") || s.startsWith("'sha384-") || s.startsWith("'sha512-")
    );
    const hasStrictDynamic = sources.includes("'strict-dynamic'");

    const critical: string[] = [];
    const advisory: string[] = [];

    // A nonce or hash makes 'unsafe-inline' inert in browsers that support CSP2+,
    // so it is only a real hole when nothing else constrains inline script.
    if (sources.includes("'unsafe-inline'") && !hasNonceOrHash && !hasStrictDynamic) {
      critical.push("script-src allows 'unsafe-inline' with no nonce or hash");
    }
    // Browsers that know 'strict-dynamic' ignore every host and scheme beside
    // it; a strict policy lists them for the browsers that do not (web.dev,
    // "Mitigate XSS with a strict Content Security Policy")
    const trusted = hasStrictDynamic ? [] : scriptSrc.filter((s) => !s.startsWith("'"));
    // `<script src="data:text/javascript,...">` carries its code in the address,
    // so whoever can add a tag can run anything
    const addresses = trusted.filter((s) => s.toLowerCase() !== 'data:');
    if (addresses.length < trusted.length) critical.push('script-src allows data: URLs');
    if (addresses.some((s) => ['*', 'http:', 'https:'].includes(s.toLowerCase()))) {
      critical.push('script-src allows any host');
    } else if (addresses.length > 0) {
      // Most lists of hosts can be bypassed, by a JSONP endpoint or an old
      // library one of them serves (Lighthouse, "Ensure CSP is effective")
      const named = addresses.slice(0, MAX_NAMED).join(', ') + (addresses.length > MAX_NAMED ? ` and ${addresses.length - MAX_NAMED} more` : '');
      advisory.push(`script-src trusts scripts by address (${named}); use nonces or hashes with 'strict-dynamic'`);
    }
    if (sources.includes("'unsafe-eval'")) {
      advisory.push("script-src allows 'unsafe-eval'");
    }
    if (!directives.has('object-src') && !directives.has('default-src')) {
      advisory.push("no object-src directive (plugins can execute; set object-src 'none')");
    }
    if (!directives.has('base-uri')) {
      advisory.push("no base-uri directive (a <base> injection can redirect relative scripts)");
    }

    const reportOnly = !headers['content-security-policy'];
    const details = {
      url,
      reportOnly,
      scriptSrc,
      critical,
      advisory,
    };

    if (critical.length > 0) {
      return fail(
        'security-csp-xss',
        `${reportOnly ? `${REPORT_ONLY}, and enforced as it is it would not effectively restrict them` : 'Content-Security-Policy does not effectively restrict scripts'}: ${critical.join('; ')}`,
        details
      );
    }

    if (advisory.length > 0) {
      return warn(
        'security-csp-xss',
        `${reportOnly ? `${REPORT_ONLY}; tighten it before you enforce it` : 'Content-Security-Policy restricts scripts but could be tightened'}: ${advisory.join('; ')}`,
        details
      );
    }

    return pass(
      'security-csp-xss',
      reportOnly ? `${REPORT_ONLY}; enforced as it is, it would meaningfully restrict them` : 'Content-Security-Policy meaningfully restricts script execution',
      details
    );
  },
});
