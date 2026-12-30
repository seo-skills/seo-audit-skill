import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { counted } from '../count.js';

/**
 * Rule: Check for non-ASCII characters in URL path
 *
 * They are sent percent-encoded, so a copied address is long and hard to read,
 * and a tool that does not encode them asks for another address. They are no
 * mistake: Google advises words in the audience's own language in a URL, and
 * asks that characters outside ASCII are percent-encoded where they are linked
 * ("URL structure best practices for Google Search"). So the advice is about
 * how the address is written, never to change one that is published.
 */
export const nonAsciiRule = defineRule({
  id: 'url-non-ascii',
  name: 'Non-ASCII Characters in URL',
  description:
    'Checks for non-ASCII characters in the URL path, which have to be percent-encoded wherever the address is written',
  category: 'url',
  weight: 4,
  run: async (context: AuditContext) => {
    const { url } = context;

    try {
      const urlObj = new URL(url);
      const pathname = urlObj.pathname;

      // Decode percent-encoded sequences to reveal actual characters
      let decodedPath: string;
      try {
        decodedPath = decodeURIComponent(pathname);
      } catch {
        // If decoding fails, the URL has malformed encoding
        return warn(
          'url-non-ascii',
          'URL contains malformed percent-encoding',
          { url, path: pathname }
        );
      }

      // Match characters outside basic ASCII printable range (0x20-0x7E),
      // excluding common URL characters already handled by the URL parser
      const nonAsciiChars = decodedPath.match(/[^\x20-\x7E]/gu);

      if (!nonAsciiChars || nonAsciiChars.length === 0) {
        return pass('url-non-ascii', 'URL path contains only ASCII characters', {
          url,
          path: pathname,
        });
      }

      const uniqueNonAscii = [...new Set(nonAsciiChars)];

      return warn(
        'url-non-ascii',
        `URL path contains ${counted(nonAsciiChars.length, 'non-ASCII character')}: ${uniqueNonAscii.join(', ')}`,
        {
          url,
          path: pathname,
          decodedPath,
          nonAsciiCharacters: uniqueNonAscii,
          nonAsciiCount: nonAsciiChars.length,
          fix: 'Letters of the page\'s own language may stay: write the address percent-encoded in links, the canonical and the sitemap, and do not change one that is already published. Remove symbols, emoji and invisible characters from new addresses',
        }
      );
    } catch {
      return pass('url-non-ascii', 'Could not parse URL', { url });
    }
  },
});
