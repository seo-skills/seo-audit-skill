/**
 * Whether a page that answered 200 shows an error in place of its content:
 * "404 | Shop", "Sunucu Hatası". One reading for every rule that asks.
 * `technical-soft-404` reports the page; a rule that asks a page for content of
 * its own says "not measured" there (`showsErrorPage`), as none runs on an
 * answer of 4xx or 5xx (`error-pages.ts`).
 */
import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../types.js';
import { registrableDomain } from '../crawler/scope.js';
import { finalUrlOf } from '../crawler/url-filter.js';
import { isArticlePage, isDocumentationUrl, isHelpUrl } from '../rules/content/page-kind.js';
import { bodyText } from '../rules/content/utils/visible-text.js';
import { DOCUMENT_TITLE } from '../rules/document-title.js';
import { foldAccents } from '../rules/eeat/fold-accents.js';
import { ERROR_APOLOGY, MISSING_PAGE, SERVER_ERROR_HEADING } from '../rules/local-phrases.js';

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
export function fold(text: string): string {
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

/** The server error one piece of a heading names, or null. A bare "500" is none: it is a product's name too */
function serverPhrase(piece: string): string | null {
  if (SERVER_OWN.test(piece)) return piece;
  const folded = fold(piece);
  return SERVER_HEADINGS.get(folded) ?? SERVER_HEADINGS.get(folded.replace(NUMBER_BEFORE, '')) ?? SERVER_HEADINGS.get(folded.replace(NUMBER_AFTER, '')) ?? null;
}

const missingPhrase = (piece: string): string | null => errorShapedHeading(piece) ?? localErrorHeading(piece)?.phrase ?? null;

/** What may stand beside the phrase and adds nothing: its number, "Error", "Oops" */
const ADDS_NOTHING = /^(?:(?:http )?[45]\d\d|error|oops|ooops|hata|fehler|erreur|errore|erro|fout)$/;

/** The phrase names a page, as a sentence does; "404" and "Not Found" are also what a film, a room or a lesson is called */
const NAMES_A_PAGE = /(?:^|[^\p{L}])(?:page|seite|pagina|sayfa|sayfayi)(?:$|[^\p{L}])/u;

interface Said {
  phrase: string;
  /** What else stands in it is the name of the site, or nothing */
  alone: boolean;
  /** It goes on to a subject after a colon */
  goesOn: boolean;
}

/**
 * The error a title or H1 states, or null. What follows a colon is the subject
 * of an article ("502 Bad Gateway: How to Fix It"); what follows a dash may be
 * that or the site, and is `alone` only when it is the site's name.
 */
export function statedError(text: string, phraseOf: (piece: string) => string | null, isSite: (piece: string) => boolean): Said | null {
  for (const part of text.slice(0, MAX_NORMALIZED_CHARS).split(/\s*[|·]\s*/u)) {
    const said: string[] = [];
    let alone = true;
    let goesOn = false;
    for (const side of part.split(/\s*[–—]\s*|\s+-\s+/u)) {
      for (const [index, piece] of side.split(/\s*:\s+/u).map(normalize).filter(Boolean).entries()) {
        const phrase = phraseOf(piece);
        if (phrase !== null) said.push(phrase);
        else if (!ADDS_NOTHING.test(fold(piece)) && !isSite(piece)) {
          alone = false;
          if (index > 0) goesOn = true;
        }
      }
    }
    if (said.length > 0) return { phrase: said.find((one) => NAMES_A_PAGE.test(fold(one))) ?? said[said.length - 1]!, alone, goesOn };
  }
  return null;
}

const squeezed = (text: string): string => fold(text.toLowerCase()).replace(/[^\p{L}\p{N}]/gu, '');

/** Whether a piece of a title is the site's name: as its host has it ("Shop Online" on shop.test), or as `og:site_name` does */
function siteNameOf({ $, url, finalUrl }: Page): (piece: string) => boolean {
  const address = finalUrlOf({ url, finalUrl });
  const host = URL.canParse(address) ? new URL(address).hostname : '';
  const label = squeezed((registrableDomain(host) ?? host).split('.')[0]);
  const named = squeezed($('meta[property="og:site_name" i]').first().attr('content') ?? '');
  return (piece) => {
    const name = squeezed(piece);
    return name !== '' && ((label !== '' && name.startsWith(label)) || name === named);
  };
}

/** The title and the first H1 of a document, and how many words it shows */
export function headingsOf($: CheerioAPI): { title: string; h1: string; wordCount: number } {
  return { title: $(DOCUMENT_TITLE).first().text().trim(), h1: $('h1').first().text().trim(), wordCount: countWords(bodyText($)) };
}

type Page = Pick<AuditContext, '$' | 'url' | 'finalUrl' | 'statusCode'>;

/** The name of the protocol in running text: who explains an error writes it, who meets one does not */
const EXPLAINS = /(?<![\p{L}\p{N}])http(?!s?:)(?![\p{L}\p{N}])/iu;

const APOLOGIES = Object.values(ERROR_APOLOGY).flat().map((phrase) => phrasePattern(fold(phrase)));
const speaksToVisitor = (text: string): boolean => {
  const said = fold(normalize(text));
  return APOLOGIES.some((pattern) => pattern.test(said));
};

/**
 * The phrase by which a page says that it is an error page, or null. One sign
 * is not enough, as an article or a video can carry the name of an error:
 *
 * - On a page of next to no text, a heading that is a sentence about the page
 *   ("Sayfa bulunamadı"), or a bare name ("404") with such a sentence in the text.
 * - On a longer one, the title and the H1 both. Where one of them is missing or
 *   says more, the page's text or description has to say it too.
 *
 * A server error on a longer page also has to speak to its visitor ("try again
 * later"): its name alone heads a glossary entry too.
 */
function saidByPage(context: Page, phraseOf: (piece: string) => string | null, server: boolean): string | null {
  const { $ } = context;
  const { title, h1, wordCount } = headingsOf($);
  if (wordCount >= MAX_WORDS_WITH_TITLE_SIGNAL) return null;
  const isSite = siteNameOf(context);
  const inTitle = statedError(title, phraseOf, isSite);
  const stated = statedError(h1, phraseOf, isSite);
  // One of them that goes on tells what the other is the short name of
  if (inTitle?.goesOn || stated?.goesOn) return null;
  const inH1 = stated?.alone ? stated : null;
  const said = inH1 ?? (inTitle?.alone ? inTitle : null);
  if (said === null) return null;
  const url = finalUrlOf(context);
  const thin = wordCount < MAX_WORDS_WITH_BODY_SIGNAL;
  if (isHelpUrl(url) || isDocumentationUrl(url) || isArticlePage($, thin ? '' : url)) return null;

  const text = bodyText($);
  const phrase = [inH1, inTitle].find((one) => one && NAMES_A_PAGE.test(fold(one.phrase)))?.phrase;
  if (thin) {
    if (server) return inH1 !== null || h1 === '' ? said.phrase : null;
    // The status line whole, number and name, is no title of anything
    return phrase ?? (said.phrase === '404 not found' || saysPageIsGone(text) || speaksToVisitor(text) ? said.phrase : null);
  }
  if (EXPLAINS.test(text)) return null;
  if (server) return inH1 !== null && inTitle !== null && speaksToVisitor(text) ? said.phrase : null;
  if (phrase === undefined) return null;
  if (inH1 !== null && inTitle?.alone) return phrase;
  const description = $('meta[name="description" i]').first().attr('content') ?? '';
  if (inH1 === null && h1 !== '') return null;
  return saysPageIsGone(description) || speaksToVisitor(text) ? phrase : null;
}

/** Whether a text says that the page is gone, and not only that something was not found */
const saysPageIsGone = (text: string): boolean => {
  const phrase = errorShapedBody(text);
  return phrase !== null && phrase !== 'not found';
};

/** The server error a page that answered 200 shows, or null: "Sunucu Hatası - Shop" */
export function shownServerError(context: Page): string | null {
  return context.statusCode === 200 ? saidByPage(context, serverPhrase, true) : null;
}

/**
 * Whether a page is about the error and does not show it: an H1 that asks what
 * the error is, over a text that names the protocol. "404 - are you lost?"
 * does neither.
 */
export function explainsAnError($: CheerioAPI): boolean {
  const asked = headingsOf($).h1.split(/\s*[|·–—]\s*|\s+-\s+|:\s+|[.!]\s+/u).at(-1)!;
  if (!/[?？]$/.test(asked) || !/[45]\d\d/.test(asked)) return false;
  const text = bodyText($);
  return countWords(text) >= MAX_WORDS_WITH_BODY_SIGNAL && EXPLAINS.test(text);
}

const answers = new WeakMap<CheerioAPI, string | null>();

/**
 * The words by which a page that answered 200 says it is an error page, or null.
 * Stricter than `technical-soft-404`: one sign alone is for that rule to
 * report, and hides nothing.
 */
export function showsErrorPage(context: Page): string | null {
  if (context.statusCode !== 200) return null;
  let answer = answers.get(context.$);
  if (answer === undefined) {
    answer = saidByPage(context, missingPhrase, false) ?? shownServerError(context);
    answers.set(context.$, answer);
  }
  return answer;
}
