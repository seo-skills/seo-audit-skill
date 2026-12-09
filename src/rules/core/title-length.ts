import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { DOCUMENT_TITLE } from '../document-title.js';

const ID = 'core-title-length';

/**
 * A title of this many words or fewer is too generic to say what one page is.
 *
 * MDN, `<title>` (https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/title):
 * "Avoid one- or two-word titles." Google, "Influencing your title links in
 * search results" (https://developers.google.com/search/docs/appearance/title-link)
 * makes the same point as a quality test ("Avoid vague descriptors like
 * 'Home'") and gives no length: "there's no limit on how long a <title>
 * element can be", and the title link is truncated "to fit the device width".
 * That width is what content-title-pixel-width estimates, so this rule counts
 * words and does not judge long titles. Neither source gives a character
 * floor, so none is used.
 */
const MAX_GENERIC_WORDS = 2;

/** Words in any script: CJK and Thai have no spaces, so the segmenter splits them */
const WORDS = new Intl.Segmenter(undefined, { granularity: 'word' });

function countTitleWords(title: string): number {
  let words = 0;
  // Unicode word breaking keeps letters joined by a colon together
  // ("Wikipedia:Contents"); in a title a colon separates words
  for (const segment of WORDS.segment(title.replace(/[:\uFF1A]/g, ' '))) {
    if (segment.isWordLike) words++;
  }
  return words;
}

/**
 * Rule: a title long enough to describe the page (advisory)
 *
 * A missing or empty title is core-title-present's finding, so this rule has
 * nothing to measure there.
 */
export const titleLengthRule = defineRule({
  id: ID,
  name: 'Title Tag Length',
  description: `Warns on a title of ${MAX_GENERIC_WORDS} words or fewer; truncation is estimated by content-title-pixel-width`,
  category: 'core',
  weight: 1,
  advisory: true,
  run: async (context: AuditContext) => {
    const { $ } = context;
    const titleElement = $(DOCUMENT_TITLE);
    const titleText = titleElement.length > 0 ? titleElement.first().text().trim() : '';

    if (!titleText) {
      return notMeasured(
        ID,
        'No title to measure; core-title-present reports a missing or empty title',
        { found: titleElement.length > 0 },
        'not-applicable'
      );
    }

    const length = titleText.length;
    const words = countTitleWords(titleText);
    const details = { length, words, maxGenericWords: MAX_GENERIC_WORDS, title: titleText };

    if (words <= MAX_GENERIC_WORDS) {
      return warn(
        ID,
        `Title has ${words} word${words === 1 ? '' : 's'} ("${titleText}"): a one- or two-word title rarely says what this page is about`,
        details
      );
    }

    return pass(ID, `Title has ${words} words (${length} characters)`, details);
  },
});
