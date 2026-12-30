import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';

/**
 * Rule: Check X-Content-Type-Options header (advisory)
 *
 * `nosniff` stops a browser from running a response as a script or
 * stylesheet when its MIME type says otherwise (MDN, X-Content-Type-Options,
 * https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Content-Type-Options).
 * A header sent twice arrives as `nosniff, nosniff`; a browser reads the first
 * value (Fetch, "determine nosniff"), so that protects and `foo, nosniff` does not.
 * The harm needs content a user can upload, served with the wrong type,
 * which one page cannot show; Lighthouse has no audit for the header, and
 * Google says page experience aspects beyond Core Web Vitals do not help
 * ranking. So it is reported, not scored.
 */
export const xContentTypeRule = defineRule({
  id: 'security-x-content-type-options',
  name: 'X-Content-Type-Options',
  description: 'Checks that X-Content-Type-Options is set to nosniff to prevent MIME type sniffing',
  category: 'security',
  weight: 4,
  advisory: true,
  informational: true,
  run: (context: AuditContext) => {
    const { headers, url } = context;

    const xContentTypeOptions = headers['x-content-type-options'];

    if (!xContentTypeOptions) {
      return fail(
        'security-x-content-type-options',
        'X-Content-Type-Options header is missing. Add "nosniff" to prevent MIME type sniffing attacks.',
        { url }
      );
    }

    const values = xContentTypeOptions.split(',').map((value) => value.trim());

    if (values[0].toLowerCase() !== 'nosniff') {
      return fail(
        'security-x-content-type-options',
        `X-Content-Type-Options has invalid value "${xContentTypeOptions}". Should be "nosniff".`,
        { url, value: xContentTypeOptions }
      );
    }

    return pass(
      'security-x-content-type-options',
      'X-Content-Type-Options is correctly set to nosniff',
      { url, value: xContentTypeOptions, ...(values.length > 1 && { valuesSent: values.length }) }
    );
  },
});
