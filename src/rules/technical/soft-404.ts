import type { AuditContext, RuleOptionValues } from '../../types.js';
import { defineRule, pass, fail, readRuleOptions } from '../define-rule.js';
import { DOCUMENT_TITLE } from '../document-title.js';
import { isArticlePage } from '../content/page-kind.js';
import { bodyText as visibleBodyText } from '../content/utils/visible-text.js';
import { foldAccents } from '../eeat/fold-accents.js';
import { MISSING_PAGE } from '../local-phrases.js';

/**
 * Title or H1 text that, as a whole segment, says the page does not exist.
 *
 * Matched against whole segments, never as substrings: "Error Handling in
 * Rust", "Terrorism Studies MA" and "Book Room 404" are real pages, and a
 * substring match failed all three. "error" alone is not on the list; it
 * matches too much.
 */
const TITLE_PHRASES = [
  '404',
  'page not found',
  'not found',
  'error 404',
  '404 not found',
  'this page could not be found',
  "oops! that page can't be found",
];

/**
 * A phrase in another language, spelled one way: no accents, and one i for
 * i, ı, İ and I. "BULUNAMADI" in lower case is "bulunamadi" to JavaScript,
 * and "bulunamadı" to a reader of Turkish.
 */
function fold(text: string): string {
  return foldAccents(text).replace(/ı/g, 'i').replace(/ß/g, 'ss');
}

const byFold = (phrases: string[]): Map<string, string> => new Map(phrases.map((phrase) => [fold(phrase), phrase]));
const LOCAL = Object.values(MISSING_PAGE);
const LOCAL_HEADINGS = byFold(LOCAL.flatMap((language) => language.heading));
const LOCAL_NUMBERS = byFold(LOCAL.flatMap((language) => language.number));

/**
 * Body text that, on a thin page, says the page does not exist.
 * Matched on word boundaries.
 */
const BODY_PHRASES = [
  'not found',
  "doesn't exist",
  'does not exist',
  'no longer available',
  'page removed',
  'page has been removed',
  'page has been deleted',
  'could not be found',
  'cannot be found',
];

/**
 * How thin a page must be for each signal to count.
 *
 * An error-shaped title or H1 is a strong signal, so it needs only a page
 * shorter than a real article. A body phrase alone is weak ("not found" is
 * ordinary prose in a FAQ), so it needs a nearly empty page.
 */
const MAX_WORDS_WITH_TITLE_SIGNAL = 500;
const MAX_WORDS_WITH_BODY_SIGNAL = 100;

/** Characters trimmed from the end of a segment */
const TRAILING = new Set([' ', '.', '!', '?', '\u2026', ':', ';', ',']);

/** Longest text normalised: a heading or a thin page's text is far shorter */
const MAX_NORMALIZED_CHARS = 10_000;

/**
 * Lower-case, straighten curly apostrophes and trim trailing punctuation,
 * so "Oops! That page can\u2019t be found." compares equal to the phrase.
 *
 * Trimmed with a loop, not an end-anchored regex: a pattern like `[.!?]+$`
 * backtracks quadratically over a long run of punctuation that is not at
 * the end, and page text is whatever the audited site serves.
 */
function normalize(text: string): string {
  const collapsed = text
    .slice(0, MAX_NORMALIZED_CHARS)
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  let end = collapsed.length;
  while (end > 0 && TRAILING.has(collapsed[end - 1])) end--;
  return collapsed.slice(0, end);
}

/**
 * Split a title into the segments a site name is joined with.
 *
 * "404 - Page Not Found | Shop" is three segments: "404", "Page Not Found"
 * and "Shop". A hyphen separates only when spaced, so "e-commerce" stays
 * whole; a colon separates when a space follows it, as in "404: This page
 * could not be found".
 */
export function titleSegments(text: string): string[] {
  return text
    .slice(0, MAX_NORMALIZED_CHARS)
    .split(/\s*[|·–—]\s*|\s+-\s+|:\s+/u)
    .map(normalize)
    .filter((segment) => segment.length > 0);
}

/** The phrase a title or H1 matches as a whole segment, or null */
export function errorShapedHeading(text: string, extraPhrases: readonly string[] = []): string | null {
  const extra = extraPhrases.map(normalize);
  for (const segment of titleSegments(text)) {
    if (TITLE_PHRASES.includes(segment) || extra.includes(segment)) return segment;
  }
  return null;
}

/**
 * The phrase of another language a title or H1 matches, or null.
 *
 * `certain` when that is all the heading says beside a site name: "Sayfa
 * bulunamadı | Mağaza", "404 - Seite nicht gefunden". Articles about the error
 * start the same way and go on after a colon ("Page introuvable : que
 * faire ?"), and a bare "Fehler 404" may head either; those are not certain.
 */
export function localErrorHeading(text: string): { phrase: string; certain: boolean } | null {
  let uncertain: string | null = null;
  for (const part of text.slice(0, MAX_NORMALIZED_CHARS).split(/\s*[|·–—]\s*|\s+-\s+/u)) {
    const pieces = part.split(/\s*:\s+/u).map((piece) => fold(normalize(piece))).filter(Boolean);
    for (const [index, piece] of pieces.entries()) {
      const phrase = LOCAL_HEADINGS.get(piece) ?? LOCAL_HEADINGS.get(piece.replace(/^404[\s,.!]+|[\s,.(]+404\)?$/g, ''));
      if (phrase && index === pieces.length - 1) return { phrase, certain: true };
      uncertain ??= phrase ?? LOCAL_NUMBERS.get(piece) ?? null;
    }
  }
  return uncertain === null ? null : { phrase: uncertain, certain: false };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function phrasePattern(phrase: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(phrase)}(?![\\p{L}\\p{N}])`, 'u');
}

const BODY_PATTERNS = BODY_PHRASES.map((phrase) => [phrase, phrasePattern(phrase)] as const);
const LOCAL_BODY_PATTERNS = LOCAL.flatMap(({ body }) => body.map((phrase) => [phrase, phrasePattern(fold(phrase))] as const));

/** What starts a clause that only names a case: "fixed a crash when the cache dir does not exist" */
const CONDITION = /(?<![\p{L}\p{N}])(?:when|if|whether|unless)\s/u;

/** Whether an English phrase is said outright somewhere, not only of a case */
function isStated(text: string, pattern: RegExp): boolean {
  return [...text.matchAll(new RegExp(pattern, 'gu'))].some(({ index }) => {
    const clause = text.slice(0, index).split(/[.!?,;:]\s/).at(-1)!;
    return !CONDITION.test(clause);
  });
}

/** The body phrase found on word boundaries, or null */
export function errorShapedBody(text: string, extraPhrases: readonly string[] = []): string | null {
  const normalized = normalize(text);
  for (const [phrase, pattern] of BODY_PATTERNS) {
    if (isStated(normalized, pattern)) return phrase;
  }
  for (const phrase of extraPhrases) {
    if (phrasePattern(normalize(phrase)).test(normalized)) return phrase;
  }
  const folded = fold(normalized);
  for (const [phrase, pattern] of LOCAL_BODY_PATTERNS) {
    if (pattern.test(folded)) return phrase;
  }
  return null;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

/**
 * Rule: Detect soft 404 pages
 *
 * A soft 404 is a page that returns HTTP 200 but says the thing it was asked
 * for does not exist. It takes two signals: an error-shaped phrase and a thin
 * page. One alone is ordinary: long articles about 404 errors exist, and so
 * do short pages that say "not found" about something else.
 *
 * Phrases in German, Spanish, French, Italian, Dutch, Portuguese and Turkish
 * are in `local-phrases.ts`. An uncertain one, and any on a page that marks
 * itself up as an article, needs a page as thin as a body phrase does.
 */
export const soft404Rule = defineRule({
  id: 'technical-soft-404',
  name: 'Soft 404 Detection',
  description:
    'Detects pages that return HTTP 200 but display error page content (soft 404)',
  category: 'technical',
  weight: 10,
  options: {
    min_words: {
      type: 'number',
      default: MAX_WORDS_WITH_TITLE_SIGNAL,
      min: 1,
      max: 100000,
      description: 'A page with an error-shaped title or H1 fails only below this many words',
    },
    min_words_body: {
      type: 'number',
      default: MAX_WORDS_WITH_BODY_SIGNAL,
      min: 1,
      max: 100000,
      description: 'A page whose text alone says it is gone fails only below this many words',
    },
    extra_title_phrases: {
      type: 'string[]',
      default: [],
      description: 'More title or H1 segments that mean "this page does not exist", such as your CMS default',
    },
    extra_body_phrases: {
      type: 'string[]',
      default: [],
      description: 'More phrases in the text that mean "this page does not exist"',
    },
  },
  run: async (context: AuditContext, options?: RuleOptionValues) => {
    const { statusCode, $ } = context;
    const opts = readRuleOptions(soft404Rule, options);
    const maxWordsTitle = opts.min_words as number;
    const maxWordsBody = opts.min_words_body as number;
    const extraTitle = opts.extra_title_phrases as readonly string[];
    const extraBody = opts.extra_body_phrases as readonly string[];

    // If the server correctly returns 404, this rule passes
    if (statusCode === 404) {
      return pass('technical-soft-404', 'Page correctly returns 404 status code', { statusCode });
    }

    // Only check for soft 404 when the status code is 200
    if (statusCode !== 200) {
      return pass(
        'technical-soft-404',
        'Page does not return 200 status code; not a soft 404 candidate',
        { statusCode }
      );
    }

    const title = $(DOCUMENT_TITLE).first().text().trim();
    const h1 = $('h1').first().text().trim();
    const bodyText = visibleBodyText($);
    const wordCount = countWords(bodyText);

    const indicators: string[] = [];
    const localHeading = (text: string): string | null => {
      const match = localErrorHeading(text);
      if (!match) return null;
      // Markup only, no address: a post that is gone still has the address of one
      return wordCount < maxWordsBody || (match.certain && !isArticlePage($, '')) ? match.phrase : null;
    };

    if (wordCount < maxWordsTitle) {
      const titleMatch = errorShapedHeading(title, extraTitle) ?? localHeading(title);
      if (titleMatch) indicators.push(`title reads "${titleMatch}"`);
      const h1Match = errorShapedHeading(h1, extraTitle) ?? localHeading(h1);
      if (h1Match) indicators.push(`H1 reads "${h1Match}"`);
    }

    if (wordCount < maxWordsBody) {
      const bodyMatch = errorShapedBody(bodyText, extraBody);
      if (bodyMatch) indicators.push(`the text says "${bodyMatch}"`);
    }

    if (indicators.length > 0) {
      return fail(
        'technical-soft-404',
        `Page returns 200 but appears to be a soft 404: ${indicators.join('; ')}, on a page of ${wordCount} words`,
        {
          statusCode,
          indicators,
          title: title || '(empty)',
          h1: h1 || '(empty)',
          wordCount,
          fix: 'Return a proper 404 status code for pages that do not exist',
        }
      );
    }

    return pass('technical-soft-404', 'Page does not appear to be a soft 404', { statusCode, wordCount });
  },
});
