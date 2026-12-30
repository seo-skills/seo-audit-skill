import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { fullAddressText } from '../url-text.js';
import { NOT_SHOWN, shownAddress } from './search-address.js';

/**
 * Threshold for acceptable URL length
 */
const URL_LENGTH_GOOD = 75;

/**
 * Threshold for warning-level URL length
 */
const URL_LENGTH_WARN = 200;

/**
 * Rule: Check full URL length
 *
 * Long URLs are harder to share, may be truncated in search results, and
 * can dilute keyword relevance. Keeping URLs concise improves usability
 * and SEO signal clarity.
 *
 * Counted as the address reads: `ü` is one character, though a request sends
 * it as six (`%C3%BC`). A Cyrillic address of 60 letters is not a long one.
 *
 * Judged is the address a search result shows, the canonical, or
 * where a redirect leads; `length` stays
 * the length of the URL itself.
 */
export const lengthRule = defineRule({
  id: 'url-length',
  name: 'URL Length',
  description:
    'Checks if the full URL length is within recommended limits for SEO',
  category: 'url',
  weight: 5,
  run: async (context: AuditContext) => {
    const { url } = context;
    const ownLength = [...fullAddressText(url)].length;
    const { address, subject = 'URL' } = shownAddress(context) ?? {};
    const length = address === undefined ? ownLength : [...fullAddressText(address)].length;

    const details = {
      url,
      length: ownLength,
      ...(subject === 'Canonical URL' && { canonicalUrl: address, canonicalLength: length }),
      ...(subject === 'Final URL' && { finalUrl: address, finalLength: length }),
      ...(ownLength !== url.length && { encodedLength: url.length }),
      maxRecommended: URL_LENGTH_GOOD,
      maxAcceptable: URL_LENGTH_WARN,
    };

    if (address === undefined) return notMeasured('url-length', NOT_SHOWN, details, 'not-applicable');

    if (length <= URL_LENGTH_GOOD) {
      return pass(
        'url-length',
        `${subject} length is ${length} characters (good, <= ${URL_LENGTH_GOOD})`,
        details
      );
    }

    if (length <= URL_LENGTH_WARN) {
      return warn(
        'url-length',
        `${subject} length is ${length} characters (recommended: <= ${URL_LENGTH_GOOD})`,
        details
      );
    }

    return fail(
      'url-length',
      `${subject} length is ${length} characters (exceeds ${URL_LENGTH_WARN} limit)`,
      details
    );
  },
});
