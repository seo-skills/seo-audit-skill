import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { counted } from '../count.js';
import { frameOptions } from './x-frame.js';

/**
 * Parse CSP header and extract directive names
 */
function parseCspDirectives(value: string): string[] {
  const directives: string[] = [];
  const parts = value.split(';');

  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed) {
      // Extract directive name (first word before space)
      const directiveName = trimmed.split(/\s+/)[0]?.toLowerCase();
      if (directiveName) {
        directives.push(directiveName);
      }
    }
  }

  return directives;
}

/** Directives a policy in a `<meta>` tag cannot set (CSP Level 3, "The <meta> element") */
const HEADER_ONLY = ['frame-ancestors', 'report-uri', 'sandbox'];

/** Directives of the policies the page sets itself, in `<meta http-equiv="Content-Security-Policy">` in its head */
function metaDirectives($: AuditContext['$']): string[] {
  const written = $('head meta[http-equiv="content-security-policy" i]').toArray().flatMap((el) => parseCspDirectives($(el).attr('content') ?? ''));
  return [...new Set(written)].filter((directive) => !HEADER_ONLY.includes(directive));
}

/** Fetch directives that fall back to default-src when absent (CSP Level 3) */
const FETCH_DIRECTIVES = new Set(['script-src', 'style-src', 'img-src']);

// Important CSP directives to check for
const RECOMMENDED_DIRECTIVES = [
  'default-src',
  'script-src',
  'style-src',
  'img-src',
  'frame-ancestors',
];

/**
 * Rule: Check Content-Security-Policy header is present
 */
export const cspRule = defineRule({
  id: 'security-csp',
  name: 'Content-Security-Policy',
  description: 'Checks that Content-Security-Policy header is present',
  category: 'security',
  weight: 4,
  run: (context: AuditContext) => {
    const { headers, url } = context;

    // Check for CSP header (also check for report-only variant)
    const cspHeader = headers['content-security-policy'];
    const cspReportOnlyHeader = headers['content-security-policy-report-only'];

    const inMeta = metaDirectives(context.$);
    const meta = inMeta.length > 0 ? { metaDirectives: inMeta } : {};

    if (!cspHeader && !cspReportOnlyHeader && inMeta.length > 0) {
      return warn(
        'security-csp',
        'The Content-Security-Policy is set only in a <meta> tag, where frame-ancestors, report-uri and sandbox do nothing',
        { url, ...meta, recommendation: 'Send the same policy in the Content-Security-Policy response header, and add frame-ancestors there, with each site that may show the page in a frame' }
      );
    }

    // No CSP at all
    if (!cspHeader && !cspReportOnlyHeader) {
      return warn(
        'security-csp',
        'Content-Security-Policy header is missing. Consider adding CSP to prevent XSS attacks.',
        { url }
      );
    }

    // Only report-only mode
    if (!cspHeader && cspReportOnlyHeader) {
      const directives = parseCspDirectives(cspReportOnlyHeader);
      return warn(
        'security-csp',
        'Content-Security-Policy is in report-only mode. Consider enforcing the policy.',
        {
          url,
          mode: 'report-only',
          ...meta,
          headerValue: cspReportOnlyHeader,
          directives,
        }
      );
    }

    // CSP is present
    const directives = parseCspDirectives(cspHeader);
    // frame-ancestors does not fall back to default-src, but X-Frame-Options
    // DENY or SAMEORIGIN blocks the same framing (security-x-frame-options
    // accepts either).
    const xfo = frameOptions(headers['x-frame-options']);
    const framingBlocked = xfo.length === 1 && (xfo[0] === 'deny' || xfo[0] === 'sameorigin');
    const missingRecommended = RECOMMENDED_DIRECTIVES.filter((d) => {
      if (directives.includes(d)) return false;
      if (FETCH_DIRECTIVES.has(d) && directives.includes('default-src')) return false;
      if (d === 'frame-ancestors' && framingBlocked) return false;
      return true;
    });

    const details = {
      url,
      headerValue: cspHeader,
      directives,
      missingRecommended,
      hasReportOnly: !!cspReportOnlyHeader,
      ...meta,
    };
    const elsewhere = missingRecommended.filter((d) => inMeta.includes(d) || (FETCH_DIRECTIVES.has(d) && inMeta.includes('default-src')));

    if (missingRecommended.length > 0) {
      return warn(
        'security-csp',
        `Content-Security-Policy is present but missing recommended directives: ${missingRecommended.join(', ')}${
          elsewhere.length > 0 ? ` (the policy in the page's <meta> tag covers ${elsewhere.join(', ')})` : ''
        }`,
        {
          ...details,
          recommendation: `Keep the policy you send and add ${missingRecommended.join(', ')} to it${
            missingRecommended.includes('script-src') ? '; without script-src or default-src it does not limit scripts' : ''
          }. A list that leaves out a host the page uses stops it, so send the new directives as Content-Security-Policy-Report-Only first`,
        }
      );
    }

    return pass(
      'security-csp',
      // How strict its sources are is security-csp-xss's to say
      `Content-Security-Policy is set and covers the recommended directives with ${counted(directives.length, 'directive')}`,
      details
    );
  },
});
