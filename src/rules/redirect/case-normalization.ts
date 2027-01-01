import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { addressText, lowerCaseAddress } from '../url-text.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';

/**
 * Rule: URL Case Normalization
 *
 * Checks if the canonical URL differs from the current URL only
 * by letter casing. This indicates the server is not performing
 * case normalization redirects, which can lead to duplicate content
 * issues when the same page is accessible via different URL casings.
 */
export const caseNormalizationRule = defineRule({
  id: 'redirect-case-normalization',
  name: 'URL Case Normalization',
  description: 'Checks that URLs are properly normalized by case to avoid duplicate content',
  category: 'redirect',
  weight: 8,
  run: (context: AuditContext) => {
    const { $, redirectChain } = context;
    // Judge the URL the server actually served. A requested case variant that
    // 301s to the canonical is the normalization this rule asks for, not a
    // reason to ask for it.
    const url = redirectChain?.at(-1)?.url ?? finalUrlOf(context);

    const canonicalElement = $('link[rel="canonical"]');

    if (canonicalElement.length === 0) {
      return pass('redirect-case-normalization', 'No canonical URL to compare');
    }

    const canonicalHref = canonicalElement.first().attr('href')?.trim();

    if (!canonicalHref) {
      return pass('redirect-case-normalization', 'Canonical tag has no href value');
    }

    // Normalize both URLs for comparison
    let normalizedUrl: string;
    let normalizedCanonical: string;

    try {
      normalizedUrl = new URL(url).href;
      normalizedCanonical = new URL(canonicalHref, baseUrlOf(context)).href;
    } catch {
      return pass('redirect-case-normalization', 'Could not parse URLs for comparison');
    }

    // `%c3` and `%C3` are one escape, and `%C3%9C` (Ü) is the upper case of
    // `%C3%BC` (ü): the letters are compared, not their encoding
    const urlText = addressText(normalizedUrl);
    const canonicalText = addressText(normalizedCanonical);

    // Exact match - no issue
    if (urlText === canonicalText) {
      return pass('redirect-case-normalization', 'Current URL matches canonical URL', {
        url: normalizedUrl,
        canonical: normalizedCanonical,
      });
    }

    // Case-insensitive match but case-sensitive difference
    if (lowerCaseAddress(urlText) === lowerCaseAddress(canonicalText)) {
      // The server sends the canonical's own spelling here: a redirect the other way would loop
      const sentFromCanonical = [context.url, ...(redirectChain ?? []).slice(0, -1).map((hop) => hop.url)].some((asked) => URL.canParse(asked) && addressText(new URL(asked).href) === canonicalText);
      if (sentFromCanonical) {
        return warn('redirect-case-normalization', 'The canonical names an address that redirects to this one, which differs only by letter casing', {
          url: normalizedUrl,
          canonical: normalizedCanonical,
          recommendation: 'Write the canonical tag with the address the server serves, in the same letter case.',
        });
      }
      return warn(
        'redirect-case-normalization',
        'Canonical URL differs from current URL only by letter casing; add a case-normalization redirect',
        {
          url: normalizedUrl,
          canonical: normalizedCanonical,
          recommendation: 'Redirect this address to the canonical one, and link to that; where the server serves this letter case and not the other, write the canonical in it instead',
        }
      );
    }

    // URLs differ by more than case - not this rule's concern
    return pass('redirect-case-normalization', 'URL and canonical differ by more than case (handled by other rules)', {
      url: normalizedUrl,
      canonical: normalizedCanonical,
    });
  },
});
