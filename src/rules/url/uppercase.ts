import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { lowerCaseAddress, pathText, uppercaseLetters } from '../url-text.js';
import { isHreflangCode } from '../i18n/language-tag.js';
import { keptNames, type KeptNames } from './kept-names.js';
import { counted } from '../count.js';
import { finalUrlOf } from '../../crawler/url-filter.js';

/**
 * A folder that names a language and a region or script, in the case BCP 47
 * writes them: `/en-US/`, `/zh-Hant/`, `/pt_BR/`. Its capitals are part of the
 * code, and every page of the site carries them.
 */
const LOCALE_CASE = /^[a-z]{2}(?:[-_][A-Z][a-z]{3})?(?:[-_][A-Z]{2})?$/;

function isLocaleSegment(segment: string): boolean {
  return LOCALE_CASE.test(segment) && isHreflangCode(segment.replace(/_/g, '-'));
}

const hasUppercase = (segments: string[]): boolean => segments.some((segment) => !isLocaleSegment(segment) && uppercaseLetters(segment).length > 0);

/** What to do about the capitals: nothing more than the links when the server already leads to the lowercase address, and nothing for a user name or an identifier */
function advice(context: AuditContext, segments: string[], { kept, rewrite }: KeptNames): string {
  const finalUrl = finalUrlOf(context);
  if (finalUrl !== context.url && !hasUppercase(pathText(new URL(finalUrl)).split('/'))) {
    return `This URL already redirects to the lowercase address ${finalUrl}: name that one in the links, the sitemap and the canonical`;
  }
  const left = kept.filter((name) => uppercaseLetters(name).length > 0);
  // The folder of a language keeps its case too
  const lower = rewrite(lowerCaseAddress).split('/').map((segment, i) => (isLocaleSegment(segments[i]!) ? segments[i] : segment)).join('/');
  return `Change URL to lowercase: ${lower}${left.length > 0 ? ` (leave ${left.join(', ')} as written: in a name or an identifier the case may count)` : ''}`;
}

/**
 * Rule: Check if URL path contains uppercase letters
 *
 * Search engines may treat URLs with different casing as separate pages,
 * potentially causing duplicate content issues. Lowercase URLs are the
 * established convention and avoid ambiguity.
 *
 * The letters are those of the address as written, in any script: `/Ürün` has
 * one. The hex digits of its percent-encoding (`%C3%BC`) are not letters of it.
 * Those of a user name or an identifier are, and can be written no other way.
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
      const segments = address.split('/');
      const names = keptNames(context, address);
      const uppercaseChars = names.words.split('/').filter((_, i) => !isLocaleSegment(segments[i]!)).flatMap(uppercaseLetters);

      if (uppercaseChars.length === 0) {
        const left = names.kept.filter((name) => uppercaseLetters(name).length > 0);
        const but = left.length > 0 ? `${left.join(', ')}, a name or an identifier that stays as it is` : 'its language folder';
        return pass('url-uppercase', uppercaseLetters(address).length === 0 ? 'URL path is all lowercase' : `URL path is all lowercase but for ${but}`, {
          url,
          path: pathname,
          ...(left.length > 0 && { keptNames: left }),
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
          fix: advice(context, segments, names),
        }
      );
    } catch {
      return pass('url-uppercase', 'Could not parse URL', { url });
    }
  },
});
