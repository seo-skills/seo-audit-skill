import type { AuditContext } from '../../types.js';
import { defineRule, fail, pass } from '../define-rule.js';
import { collectVisibleText } from './utils/visible-text.js';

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

const isMojibake = (text: string): boolean =>
  MOJIBAKE.test(text) || CAPITAL.test(text) || (text.match(OTHER_LETTERS)?.length ?? 0) >= 2;

/**
 * Sequences produced when UTF-8 bytes are decoded as Latin-1 or Windows-1252.
 * A curly apostrophe (UTF-8 E2 80 99) comes back as U+00E2 U+20AC U+2122.
 * é (UTF-8 C3 A9) comes back as U+00C3 U+00A9.
 */
const MOJIBAKE =
  /\u00E2\u20AC[\u0098-\u009D\u0152\u0153\u0178\u02DC\u2018\u2019\u201C\u201D\u2122]|\u00C3[\u00A0-\u00FF]|\u00C2[\u00A0-\u00BF]|\u00EF\u00BF\u00BD|\uFFFD/;

const SAMPLE_LIMIT = 3;

/**
 * Rule: Mojibake in visible text
 *
 * A page that shows â€™ or Ã© was saved in a different encoding than the one
 * it declares: so does one that shows Ä°letiÅŸim or Ã–ffnungszeiten. The check reads visible text only, so a script or a code
 * sample discussing the sequences does not fail the page.
 */
export const mojibakeRule = defineRule({
  id: 'content-mojibake',
  name: 'Mojibake In Visible Text',
  description:
    'Checks visible text for UTF-8 bytes that were decoded as Latin-1 or Windows-1252',
  category: 'content',
  weight: 8,
  run: (context: AuditContext) => {
    const samples: string[] = [];

    for (const chunk of collectVisibleText(context.$)) {
      if (!isMojibake(chunk)) continue;
      samples.push(chunk.replace(/\s+/g, ' ').trim().slice(0, 120));
      if (samples.length >= SAMPLE_LIMIT) break;
    }

    if (samples.length === 0) {
      return pass('content-mojibake', 'No mojibake in visible text', {
        samples: [],
      });
    }

    return fail(
      'content-mojibake',
      `Visible text contains encoding corruption (${samples.length} sample${samples.length === 1 ? '' : 's'})`,
      {
        samples,
        recommendation:
          'Serve the HTML as UTF-8 and re-save the source as UTF-8. Typical corruption is a curly quote or accented letter decoded as Latin-1.',
      }
    );
  },
});
