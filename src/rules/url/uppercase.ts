import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { lowerCaseAddress, pathText, uppercaseLetters } from '../url-text.js';
import { counted } from '../count.js';

/**
 * Rule: Check if URL path contains uppercase letters
 *
 * Search engines may treat URLs with different casing as separate pages,
 * potentially causing duplicate content issues. Lowercase URLs are the
 * established convention and avoid ambiguity.
 *
 * The letters are those of the address as written, in any script: `/Ürün` has
 * one. The hex digits of its percent-encoding (`%C3%BC`) are not letters of it.
 */
export const uppercaseRule = defineRule({
  id: 'url-uppercase',
  name: 'Uppercase Letters in URL',
  description:
    'Checks if URL path contains uppercase letters which can cause duplicate content issues',
  category: 'url',
  weight: 5,
  run: async (context: AuditContext) => {
    const { url } = context;

    try {
      const urlObj = new URL(url);
      const pathname = urlObj.pathname;

      const address = pathText(urlObj);
      const uppercaseChars = uppercaseLetters(address);

      if (uppercaseChars.length === 0) {
        return pass('url-uppercase', 'URL path is all lowercase', {
          url,
          path: pathname,
        });
      }

      const uniqueUppercase = [...new Set(uppercaseChars)];

      return warn(
        'url-uppercase',
        `URL path contains ${counted(uppercaseChars.length, 'uppercase character')}: ${uniqueUppercase.join(', ')}`,
        {
          url,
          path: pathname,
          ...(address !== pathname && { decodedPath: address }),
          uppercaseCharacters: uniqueUppercase,
          uppercaseCount: uppercaseChars.length,
          fix: `Change URL to lowercase: ${lowerCaseAddress(address)}`,
        }
      );
    } catch {
      return pass('url-uppercase', 'Could not parse URL', { url });
    }
  },
});
