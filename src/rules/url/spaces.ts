import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { pathText } from '../url-text.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { readCanonical } from '../../pages/indexability.js';

/**
 * Rule: Check for spaces in URL
 *
 * Spaces in URLs get encoded as `%20` or `+`, making URLs ugly, harder to
 * share, and potentially problematic for crawlers. Hyphens should be used
 * as word separators instead.
 *
 * A space in the query string is a parameter's value, not a word of the path,
 * so no other path is suggested for it, and it passes when the canonical names
 * an address without one.
 */
export const spacesRule = defineRule({
  id: 'url-spaces',
  name: 'Spaces in URL',
  description:
    'Checks for encoded spaces (%20) or literal spaces in the URL',
  category: 'url',
  weight: 6,
  run: async (context: AuditContext) => {
    const { url } = context;

    try {
      const urlObj = new URL(url);
      const pathname = urlObj.pathname;
      const search = urlObj.search;
      const fullPath = pathname + search;

      // Check for encoded spaces (%20) in the raw URL path
      const hasEncodedSpaces = fullPath.includes('%20');

      // Check for literal spaces (unusual but possible in malformed URLs)
      const hasLiteralSpaces = /%20| /.test(pathname);

      if (hasEncodedSpaces && !hasLiteralSpaces) {
        const { $, headers } = context;
        const canonical = readCanonical({ $, headers, url, finalUrl: finalUrlOf(context), baseUrl: baseUrlOf(context) });
        const details = { url, path: pathname, hasEncodedSpaces, hasLiteralSpaces, inQuery: true };
        if (canonical && !canonical.includes('%20')) {
          return pass('url-spaces', 'URL path contains no spaces; the query string has one, and the canonical names an address without it', {
            ...details,
            canonicalUrl: canonical,
          });
        }
        return fail('url-spaces', 'URL contains spaces in its query string, not in its path', {
          ...details,
          fix: 'Write the parameter value without spaces, or point the canonical at the address without this parameter',
        });
      }

      if (hasLiteralSpaces) {
        const suggestedPath = pathText(urlObj).replace(/(?:%20|\s)+/g, '-');

        return fail(
          'url-spaces',
          'URL contains spaces; use hyphens as word separators',
          {
            url,
            path: pathname,
            hasEncodedSpaces,
            hasLiteralSpaces,
            fix: `Replace spaces with hyphens: ${suggestedPath}`,
          }
        );
      }

      return pass('url-spaces', 'URL contains no spaces', {
        url,
        path: pathname,
      });
    } catch {
      return pass('url-spaces', 'Could not parse URL', { url });
    }
  },
});
