/**
 * Text and hashes that stay the same between two loads of an unchanged page.
 */
import { createHash } from 'node:crypto';

/** Dates and times: 2026-12-25, 25/12/2026, 12:30:05, 2026-12-25T12:30:05.123Z */
const DATE_TIME =
  /\b\d{4}-\d{2}-\d{2}(?:[t ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2})?)?\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b|\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]m)?\b/g;
/** "3 minutes ago", "an hour ago", "just now" */
const RELATIVE_TIME = /\b(?:\d+|an?|one|a few)\s+(?:second|sec|minute|min|hour|hr|day|week|month|year)s?\s+ago\b|\bjust now\b/g;
/**
 * Build ids, session tokens and nonces: a UUID, 8 or more hex digits, or 16
 * or more letters and digits, each holding both letters and digits. Shorter
 * mixes are product names ("iphone15pro") as often as tokens, so they stay.
 */
const TOKEN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b|\b(?=[a-z0-9_]*\d)(?=[a-z0-9_]*[a-z])[a-z0-9_]{16,}\b/g;

/**
 * Text with what a page changes on its own taken out: dates and times,
 * relative times, tokens that mix letters and digits, case and spacing.
 * Plain numbers stay, so a changed price or count is a change.
 */
export function stableText(text: string): string {
  return text
    .toLowerCase()
    .replace(DATE_TIME, ' ')
    .replace(RELATIVE_TIME, ' ')
    .replace(TOKEN, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Hash of main content's {@link stableText}; undefined when there is none */
export function mainContentHash(mainContent: string): string | undefined {
  const text = stableText(mainContent);
  return text ? createHash('md5').update(text).digest('hex') : undefined;
}
