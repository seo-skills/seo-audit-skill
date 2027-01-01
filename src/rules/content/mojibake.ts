import type { AuditContext } from '../../types.js';
import { defineRule, fail, pass } from '../define-rule.js';
import { isNamedInTitle } from './utils/others-words.js';
import { bodyText, collectTextBesideComments, collectVisibleText } from './utils/visible-text.js';

/** The bytes 80 to 9F as Latin-1 and Windows-1252 show them, but for those that are punctuation a page can have after a letter */
const ODD = String.raw`\u0080-\u009F\u20AC\u201A\u0192\u201E\u2020\u2021\u02C6\u2030\u0160\u0152\u017D\u02DC\u2122\u0161\u0153\u017E\u0178`;
/** The rest of 80 to 9F: quotes, dashes, a bullet, an ellipsis */
const PUNCTUATION = String.raw`\u2018\u2019\u201C\u201D\u2013\u2014\u2022\u2026\u2039\u203A`;

/**
 * Capitals: Ö (UTF-8 C3 96) comes back as U+00C3 and a dash. Portuguese ends
 * words in Ã, so one after a capital (AMANHÃ”) is a letter, and punctuation
 * counts before a letter alone. U+2019 is left out: it makes a genitive (Ã's).
 */
const CAPITAL = new RegExp(String.raw`(?<!\p{Lu})\u00C3(?:[${ODD}]|[${PUNCTUATION.replace(String.raw`\u2019`, '')}](?=\p{L}))`, 'u');

/**
 * Turkish and Central European letters (C4, C5) and Cyrillic (D0, D1): "ı"
 * comes back as Ä and ±. Ä, Å and Ñ are letters of their own, so it takes two
 * in one text, and what can follow them in one (a quote, a no-break space, the
 * square of an ångström) counts only against a small letter.
 */
const OTHER_LETTERS = new RegExp(
  String.raw`[\u00C4\u00C5\u00D0\u00D1](?:[${ODD}\u00A1-\u00AA\u00AC-\u00B1\u00B4-\u00B6\u00B8-\u00BA\u00BC-\u00BF]|[${PUNCTUATION}\u00A0\u00AB\u00B2\u00B3\u00B7\u00BB](?=\p{Ll}))|(?<=\p{Ll})[\u00C4\u00C5\u00D0\u00D1][${PUNCTUATION}\u00A0\u00AB\u00B2\u00B3\u00B7\u00BB]`,
  'gu'
);

/**
 * Sequences produced when UTF-8 bytes are decoded as Latin-1 or Windows-1252.
 * A curly apostrophe (UTF-8 E2 80 99) comes back as U+00E2 U+20AC U+2122.
 * é (UTF-8 C3 A9) comes back as U+00C3 U+00A9.
 */
const MOJIBAKE =
  /\u00E2\u20AC[\u0098-\u009D\u00A8\u00A6\u0152\u0153\u0178\u02DC\u2018\u2019\u201C\u201D\u2022\u2039\u203A\u2122]|\u00C3[\u00A0-\u00FF]|\u00C2[\u00A0-\u00BF]|\u00EF\u00BF\u00BD/;

/** The sign a decoder writes for bytes it could not read, and one that stands in no word */
const REPLACED = /\uFFFD/;
const LONE = /(?<!\p{L}|\uFFFD)\uFFFD+(?!\p{L}|\uFFFD)/gu;
/** Words of a text about that sign */
const ABOUT_THE_SIGN = /U\+FFFD|replacement character|UTF-8|\\u\{?FFFD/i;
/** What an article on the subject has in its title */
const ABOUT_ENCODING = /\b(?:unicode|utf-?8|mojibake|ascii|(?:character|text|char)[\s-]+(?:encodings?|sets?)|charsets?|karakter\s+(?:seti?|kodlamas?[ıi]?)|zeichens(?:atz|ätze)|zeichenkodierung)(?!\p{L})/iu;
/** Characters around the sign in which its explanation is looked for */
const NEAR = 200;
/** The sign and then an ellipsis: a text cut after so many bytes, in the middle of a letter */
const CUT = /^\uFFFD+\s*(?:\.{3}|\u2026)/;

/** Whether every lone sign of the page stands beside words about it: a manual that shows it on purpose */
function explainsTheSign($: AuditContext['$']): boolean {
  const text = bodyText($);
  return [...text.matchAll(LONE)].every(({ index }) => ABOUT_THE_SIGN.test(text.slice(Math.max(0, index - NEAR), index + NEAR)));
}

/** Where a text is corrupted first, or Infinity */
function corruptedAt(text: string, signIsShown: () => boolean): number {
  const others = [...text.matchAll(OTHER_LETTERS)];
  const read = REPLACED.test(text) && signIsShown() ? text.replace(LONE, (signs) => ' '.repeat(signs.length)) : text;
  const spots = [text.search(MOJIBAKE), text.search(CAPITAL), others.length >= 2 ? others[0]!.index : -1, read.search(REPLACED)];
  return Math.min(...spots.filter((at) => at !== -1), Infinity);
}

/** Characters of a sample before the corrupted spot, and in all */
const BEFORE = 40;
const SAMPLE_LENGTH = 120;

const SAMPLE_LIMIT = 3;

/** White space but the no-break space, which is half of a corrupted sequence: "à" comes back as Ã and one, a no-break space as Â and one */
const SPACES = /[^\S\u00A0]+/g;

/** The first places where a text is corrupted, and whether each is only the rest of a cut letter */
function corruptionIn(text: readonly string[], signIsShown: () => boolean): { samples: string[]; onlyCut: boolean } {
  const samples: string[] = [];
  let onlyCut = true;
  for (const node of text) {
    const chunk = node.replace(SPACES, ' ').replace(/^ | $/g, '');
    const at = corruptedAt(chunk, signIsShown);
    if (at === Infinity) continue;
    if (!CUT.test(chunk.slice(at))) onlyCut = false;
    const from = at < SAMPLE_LENGTH - BEFORE ? 0 : at - BEFORE;
    const sample = chunk.slice(from, from + SAMPLE_LENGTH).trim();
    // A name in a menu and in the text is one text to correct
    if (samples.includes(sample)) continue;
    samples.push(sample);
    if (samples.length >= SAMPLE_LIMIT) break;
  }
  return { samples, onlyCut };
}

/**
 * Rule: Mojibake in visible text
 *
 * A page that shows â€™ or Ã© was saved in a different encoding than the one
 * it declares: so does one that shows Ä°letiÅŸim or Ã–ffnungszeiten. The check reads visible text only, so a script or a code
 * sample discussing the sequences does not fail the page, and neither does a
 * manual that names the replacement character beside the one it shows, or an
 * article whose title names encodings. What readers wrote does not fail it; the details
 * name it. A quotation is read: whoever wrote the words, this page broke their characters.
 */
export const mojibakeRule = defineRule({
  id: 'content-mojibake',
  name: 'Mojibake In Visible Text',
  description:
    'Checks visible text for UTF-8 bytes that were decoded as Latin-1 or Windows-1252',
  category: 'content',
  weight: 8,
  run: (context: AuditContext) => {
    if (isNamedInTitle(context.$, ABOUT_ENCODING)) {
      return pass('content-mojibake', 'The page is about character encoding, so what it shows of it is an example', { samples: [] });
    }

    let shown: boolean | undefined;
    const signIsShown = (): boolean => (shown ??= explainsTheSign(context.$));
    const { samples, onlyCut } = corruptionIn(collectTextBesideComments(context.$), signIsShown);

    if (samples.length === 0) {
      // Theirs to have typed or pasted so, or broken when the comments were moved here: which, the page does not say
      const { samples: byOthers } = corruptionIn(collectVisibleText(context.$), signIsShown);
      return pass(
        'content-mojibake',
        byOthers.length > 0 ? "No mojibake in the page's own text; a reader's comment holds some" : 'No mojibake in visible text',
        { samples: [], ...(byOthers.length > 0 && { byOthers }) }
      );
    }

    return fail(
      'content-mojibake',
      `Visible text contains encoding corruption (${samples.length} sample${samples.length === 1 ? '' : 's'}), unless the page shows it as an example`,
      {
        samples,
        recommendation: onlyCut
          ? 'Cut the text after a whole letter: the sign before the "..." is what is left of one, where a teaser is cut after a number of bytes. Count characters instead.'
          : 'Serve the HTML as UTF-8 and re-save the source as UTF-8. Typical corruption is a curly quote or accented letter decoded as Latin-1.',
      }
    );
  },
});
