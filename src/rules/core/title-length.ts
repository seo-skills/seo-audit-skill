import type { AuditContext } from '../../types.js';
import { declaredLanguage } from '../content/utils/text-extractor.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { DOCUMENT_TITLE } from '../document-title.js';
import { visibleText } from '../a11y/visible-text.js';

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

/** One hiragana character on its own: a Japanese particle such as の or は */
const LONE_HIRAGANA = /^\p{Script=Hiragana}$/u;

/** Languages that write "privacy policy" as one word ("Datenschutzbestimmungen"), and the letters from which a word counts as two */
const COMPOUNDING = /^(?:de|nl|sv|da|nb|nn|no|fi|is|hu)(?:-|$)/;
const COMPOUND = 16;

/**
 * Count a title's words, approximately. The segmenter's words are letters
 * and digits, so symbols are not counted ("C++" is the word C) and a hyphen
 * splits a word in two ("e-commerce" is two). In Japanese, the segmenter
 * returns each particle as a word of its own; a single hiragana character
 * is not counted, so 東京の天気予報 is 東京, 天気 and 予報, but a longer
 * particle such as から still counts. Good enough to tell a one- or two-word
 * title from a descriptive one, which is all this advisory rule asks.
 */
function countTitleWords(title: string, compounds: boolean): number {
  let words = 0;
  // Unicode word breaking keeps letters joined by a colon together
  // ("Wikipedia:Contents"); in a title a colon separates words
  for (const segment of WORDS.segment(title.replace(/[:\uFF1A]/g, ' '))) {
    if (segment.isWordLike && !LONE_HIRAGANA.test(segment.segment)) words += compounds && segment.segment.length >= COMPOUND ? 2 : 1;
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
  informational: true,
  run: async (context: AuditContext) => {
    const { $ } = context;
    const titleElement = $(DOCUMENT_TITLE);
    const titleText = titleElement.length > 0 ? visibleText(titleElement.first().text()) : '';

    if (!titleText) {
      return notMeasured(
        ID,
        'No title to measure; core-title-present reports a missing or empty title',
        { found: titleElement.length > 0 },
        'not-applicable'
      );
    }

    const length = titleText.length;
    const words = countTitleWords(titleText, COMPOUNDING.test(declaredLanguage($) ?? ''));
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
