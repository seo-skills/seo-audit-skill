import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { notToldFromLoopback } from '../loopback.js';
import { counted } from '../count.js';

/**
 * Rule: Password Input on HTTP
 *
 * Detects pages served over plain HTTP that contain password input fields.
 * Browsers display prominent "Not Secure" warnings when users interact with
 * password fields on non-HTTPS pages, and credentials are transmitted in
 * plaintext, making them vulnerable to interception.
 *
 * This is a critical security issue that directly impacts user trust and
 * is flagged by all modern browsers.
 */
export const passwordHttpRule = defineRule({
  id: 'security-password-http',
  name: 'Password Input on HTTP',
  description: 'Checks if password inputs are served over insecure HTTP',
  category: 'security',
  weight: 10,
  run: (context: AuditContext) => {
    const { $ } = context;
    // The protocol the page was served over, after redirects
    const url = finalUrlOf(context);

    const count = $('input[type="password"]').length;

    // If page is served over HTTPS, password fields are safe
    if (url.startsWith('https://')) {
      return pass(
        'security-password-http',
        count === 0
          ? 'No password input fields found on this HTTPS page'
          : `The page and its ${counted(count, 'password input')} are served over HTTPS`,
        { isHttps: true, passwordInputCount: count }
      );
    }

    if (count === 0) {
      return pass(
        'security-password-http',
        'No password input fields found on this HTTP page',
        { isHttps: false, passwordInputCount: 0 }
      );
    }

    const local = notToldFromLoopback('security-password-http', context, 'it cannot show whether the live site sends passwords over HTTPS');
    if (local) return local;

    return fail(
      'security-password-http',
      `Found ${counted(count, 'password input')} on an HTTP page; credentials will be transmitted in plaintext`,
      {
        isHttps: false,
        passwordInputCount: count,
        recommendation: 'Migrate the page to HTTPS to protect user credentials from interception',
      }
    );
  },
});
