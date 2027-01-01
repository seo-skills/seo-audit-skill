/**
 * Whether a page that answered 200 shows an error in place of its content:
 * "404 | Shop", "Sunucu Hatası". One reading for every rule that asks.
 * `technical-soft-404` reports the page; a rule that asks a page for content of
 * its own says "not measured" there (`showsErrorPage`), as none runs on an
 * answer of 4xx or 5xx (`error-pages.ts`).
 */
import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../types.js';
import { finalUrlOf } from '../crawler/url-filter.js';
import { isArticlePage, isDocumentationUrl, isHelpUrl } from '../rules/content/page-kind.js';
import { bodyText } from '../rules/content/utils/visible-text.js';
import { DOCUMENT_TITLE } from '../rules/document-title.js';
import { foldAccents } from '../rules/eeat/fold-accents.js';
import { MISSING_PAGE, SERVER_ERROR_HEADING } from '../rules/local-phrases.js';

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
export const MAX_WORDS_WITH_TITLE_SIGNAL = 500;
export const MAX_WORDS_WITH_BODY_SIGNAL = 100;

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

/** A clause that only names a case, to its end: "fixed a crash when the cache dir does not exist" */
const CONDITION = /(?<![\p{L}\p{N}])(?:when|if|whether|unless)\s.*?(?=[.!?,;:]\s|\s[\u2013\u2014-]\s|$)/gisu;

/**
 * The body phrase found on word boundaries, or null
 *
 * @param blocks - The text by paragraph and list item: a condition ends with its own, full stop or not
 */
export function errorShapedBody(text: string, extraPhrases: readonly string[] = [], blocks: readonly string[] = [text]): string | null {
  const normalized = normalize(text);
  const outright = normalize(blocks.map((block) => block.replace(CONDITION, ' | ')).join(''));
  for (const [phrase, pattern] of BODY_PATTERNS) {
    if (pattern.test(outright)) return phrase;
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

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

const SERVER_HEADINGS = byFold(Object.values(SERVER_ERROR_HEADING).flat());

/** The number a server error is given with, before or after its name: "500 - ", "HTTP Error 503.", " (502)" */
const NUMBER_BEFORE = /^(?:http\s*)?(?:error\s*)?5\d\d[\s,.!]+/;
const NUMBER_AFTER = /[\s,.(]+5\d\d\)?$/;
/** What a server's own page is headed with: "Error 500", "Server Error in '/' Application" */
const SERVER_OWN = /^(?:(?:http )?error 5\d\d|(?:http )?5\d\d error|server error in '.*' application)$/;

/** The server error a title or H1 names as a whole segment, or null. A bare "500" is none: it is a product's name too */
export function serverErrorHeading(text: string): string | null {
  for (const segment of titleSegments(text)) {
    if (SERVER_OWN.test(segment)) return segment;
    const piece = fold(segment);
    const phrase = SERVER_HEADINGS.get(piece) ?? SERVER_HEADINGS.get(piece.replace(NUMBER_BEFORE, '')) ?? SERVER_HEADINGS.get(piece.replace(NUMBER_AFTER, ''));
    if (phrase) return phrase;
  }
  return null;
}

/** The title and the first H1 of a document, and how many words it shows */
export function headingsOf($: CheerioAPI): { title: string; h1: string; wordCount: number } {
  return { title: $(DOCUMENT_TITLE).first().text().trim(), h1: $('h1').first().text().trim(), wordCount: countWords(bodyText($)) };
}

type Page = Pick<AuditContext, '$' | 'url' | 'finalUrl' | 'statusCode'>;

/**
 * The phrase a page's headings say with one voice, or null. An H1 that goes on
 * ("What is a 500 Internal Server Error?") is a page about the error, and so
 * may be an article, a manual or a help page that is headed by its name: only
 * one with next to no text counts.
 */
function saidByHeadings(context: Page, phraseOf: (text: string) => string | null): string | null {
  const { title, h1, wordCount } = headingsOf(context.$);
  if (wordCount >= MAX_WORDS_WITH_TITLE_SIGNAL) return null;
  const [inTitle, inH1] = [phraseOf(title), phraseOf(h1)];
  if (wordCount < MAX_WORDS_WITH_BODY_SIGNAL) return inTitle ?? inH1;
  if (inH1 === null && (inTitle === null || h1 !== '')) return null;
  const url = finalUrlOf(context);
  if (isHelpUrl(url) || isDocumentationUrl(url) || isArticlePage(context.$, '')) return null;
  return inH1 ?? inTitle;
}

/** The server error a page that answered 200 shows, or null: "Sunucu Hatası - Shop" */
export function shownServerError(context: Page): string | null {
  return context.statusCode === 200 ? saidByHeadings(context, serverErrorHeading) : null;
}

const answers = new WeakMap<CheerioAPI, string | null>();

/**
 * The words by which a page that answered 200 says it is an error page, or null.
 * Stricter than `technical-soft-404`: text alone, and a title the H1 does not
 * agree with, are for that rule to report and hide nothing.
 */
export function showsErrorPage(context: Page): string | null {
  if (context.statusCode !== 200) return null;
  let answer = answers.get(context.$);
  if (answer === undefined) {
    answer = saidByHeadings(context, (text) => errorShapedHeading(text) ?? localErrorHeading(text)?.phrase ?? serverErrorHeading(text));
    answers.set(context.$, answer);
  }
  return answer;
}
