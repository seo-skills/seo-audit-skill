import type { CheerioAPI } from 'cheerio';
import type { AnyNode } from 'domhandler';
import { oncePerDocument } from '../../../pages/page-document.js';

/** Elements that are not the page's main content: code, chrome, hidden copy */
export const NON_CONTENT_SELECTOR =
  'script, style, noscript, nav, footer, header, aside, ' +
  '[role="navigation"], [role="banner"], [role="contentinfo"], ' +
  '[aria-hidden="true"], .nav, .navigation, .footer, .header, .sidebar';

/**
 * The body's text without the elements `selector` matches, with a space
 * around every block element. The page is read in place: copying a body to cut
 * elements out of the copy cost more than the whole walk.
 */
/** Elements a browser puts on a line or in a cell of their own */
const BLOCK = new Set(
  ('address article aside blockquote br button dd details dialog div dl dt fieldset figcaption figure footer form ' +
    'h1 h2 h3 h4 h5 h6 header hr li main nav ol option p pre section summary table tbody td tfoot th thead tr ul').split(' ')
);

export function bodyTextWithout($: CheerioAPI, selector: string): string {
  const dropped = new Set<AnyNode>($(selector).get());
  const parts: string[] = [];
  const walk = (nodes: AnyNode[]): void => {
    for (const node of nodes) {
      if (dropped.has(node)) continue;
      if (node.type === 'text') parts.push(node.data);
      else if ('children' in node) {
        // Two cells or list items are two words, though no space divides them
        const block = 'name' in node && BLOCK.has(node.name);
        if (block) parts.push(' ');
        walk(node.children);
        if (block) parts.push(' ');
      }
    }
  };
  for (const body of $('body').get()) walk(body.children);
  return parts.join('');
}

/**
 * Extract readable text content from page body
 * Excludes: scripts, styles, navigation, headers, footers.
 * Read once per document: six rules and the score caps ask for it.
 */
export const extractMainContent = oncePerDocument(($: CheerioAPI): string => bodyTextWithout($, NON_CONTENT_SELECTOR).trim());

/**
 * Matches URLs, bare domains and email addresses.
 *
 * Tokenizing these produces meaningless fragments: "dailyadvent.com" becomes
 * ["dailyadvent", "com"], which inflates "com" into a top keyword on any page
 * that prints its own domain a few times.
 */
const URL_PATTERN =
  /\bhttps?:\/\/\S+|\bwww\.\S+|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|co|ai|app|dev|tv|me|info|biz|edu|gov|mil|int|eu|uk|de|fr|es|it|nl|ru|jp|cn|br|in|au|ca|ch|se|no|fi|dk|pl|tr)\b(?:\/\S*)?/gi;

const EMAIL_PATTERN = /\b[^\s@]+@[^\s@]+\.[a-z]{2,}\b/gi;

/**
 * Remove URLs, bare domains and emails from text.
 *
 * Only used for keyword frequency analysis — word counts and readability
 * scores still count URLs as text, which is the correct behaviour there.
 */
export function stripUrls(text: string): string {
  return text.replace(EMAIL_PATTERN, ' ').replace(URL_PATTERN, ' ');
}

/**
 * Tokenize text into words
 *
 * A word is a run of letters, combining marks, digits or `_`, in any script.
 * `\w` is ASCII-only in JavaScript, so the old `[^\w\s]` deleted every
 * Cyrillic letter and cut accented words in two: a 400-word Russian page
 * counted as 18 words (issue #17). Plain ASCII text tokenizes exactly as before.
 */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 0);
}

/** The page's declared language (`<html lang>`), lowercased, or null */
export function declaredLanguage($: CheerioAPI): string | null {
  const lang = ($('html').attr('lang') ?? '').trim().toLowerCase();
  return lang || null;
}

/** Share of words below which a page is not read as English */
const ENGLISH_ASCII_SHARE = 0.9;

/**
 * Whether measures calibrated for English apply to this page: the Flesch
 * reading-ease formula and the English stopword list.
 *
 * A declared language other than English (`ru`, `es`, `pt-BR`) settles it.
 * Otherwise the words decide: English text is almost entirely ASCII, so a page
 * is read as English when at least 90% of its words are. That also catches a
 * Russian page whose template says `lang="en"`.
 */
export function readsAsEnglish($: CheerioAPI, words: string[]): boolean {
  const lang = declaredLanguage($);
  if (lang && lang !== 'en' && !lang.startsWith('en-')) return false;
  if (words.length === 0) return true;
  const ascii = words.filter((word) => /^[\x00-\x7f]+$/.test(word)).length;
  return ascii / words.length >= ENGLISH_ASCII_SHARE;
}

/**
 * Count words in text
 */
export function countWords(text: string): number {
  return tokenize(text).length;
}

/**
 * Count sentences in text
 * Splits on sentence-ending punctuation
 */
export function countSentences(text: string): number {
  const sentences = text.split(/[.!?]+/).filter((s) => s.trim().length > 0);
  return Math.max(1, sentences.length);
}

/**
 * Calculate word frequency map
 * Returns map of word -> count
 */
export function getWordFrequency(words: string[]): Map<string, number> {
  const frequency = new Map<string, number>();
  for (const word of words) {
    const count = frequency.get(word) || 0;
    frequency.set(word, count + 1);
  }
  return frequency;
}
