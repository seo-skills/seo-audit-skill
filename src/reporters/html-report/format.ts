/**
 * Escaping, score colours, status marks and page labels of the HTML report.
 */
import type { RuleResult, RuleStatus, AuditResult } from '../../types.js';
import { verdictStyle } from '../../scoring/verdict.js';
import { isNotMeasured } from '../../rules/define-rule.js';
import { coversSeveralHosts, pageLabel } from '../../pages/page-label.js';

/**
 * How a result is presented, which is not the same as the status it carries.
 *
 * A check that took no reading is stored as `warn` with weight 0 (see
 * `notMeasured()`), because there is no fourth `RuleResult` status. Painting it
 * amber alongside real warnings is what produced a report advertising 52
 * warnings when 28 were real, and offering "how to fix" advice for a metric
 * nobody measured. The reporter splits it back out for display only.
 */
export type DisplayStatus = 'fail' | 'warn' | 'pass' | 'notmeasured';

/** A count as the app writes it, whatever the machine's own language: 6,762 */
export const number = (value: number): string => value.toLocaleString('en-US');

/** One glyph per display status, so icon and status can never drift apart. */
export const STATUS_ICONS: Record<DisplayStatus, string> = {
  pass: '✓',
  warn: '!',
  fail: '✕',
  notmeasured: '–',
};

/**
 * Resolve the display status for a result. Weight 0 is the marker, exactly as
 * `scoring.ts` and the terminal reporter read it.
 */
export function toDisplayStatus(result: RuleResult): DisplayStatus {
  // `isNotMeasured` covers the new status and both legacy encodings, so the
  // remaining values really are the three measured ones.
  return isNotMeasured(result) ? 'notmeasured' : (result.status as Exclude<DisplayStatus, 'notmeasured'>);
}

/**
 * Which pages a finding covers, as indices into the report's page list.
 *
 * This was the full URL list, repeated verbatim on the table row and again on
 * the rule card: `data-urls="https://…/page-0,https://…/page-1,…"`. On a
 * 1,000-page crawl that came to 20.6MB across 350 attributes — for data the
 * page already carries once, used only to drive a dropdown filter.
 *
 * Indices instead, and `*` when a finding covers every page, which is the case
 * that produced the blowup. The URLs themselves are emitted once, in the script
 * the filter already needs.
 */
export function encodePages(pages: string[], indexOf: Map<string, number>, total: number): string {
  if (pages.length === 0) return '';
  if (pages.length >= total) return '*';
  const seen = new Set<number>();
  for (const url of pages) {
    const i = indexOf.get(url);
    if (i !== undefined) seen.add(i);
  }
  if (seen.size >= total) return '*';
  return [...seen].sort((a, b) => a - b).join(',');
}

/**
 * How many affected pages a rule lists before it just counts the rest.
 *
 * A rule that fails on every page of a 1,000-page crawl produced 1,000 anchors
 * inside one card. Multiplied across 340 rules that was 48MB of a 69MB file —
 * all of it inside a closed `<details>`, so it was never even read.
 */
export const MAX_LISTED_PAGES = 10;

/** The inverse of `toDisplayStatus`, for the ranker's benefit. */
export function fromDisplayStatus(status: DisplayStatus): RuleStatus {
  return status === 'notmeasured' ? 'not-measured' : status;
}

/** A status as DESIGN.md draws it: a 10px shape, colour on the shape only, then its word */
export function statusHtml(status: DisplayStatus): string {
  const shape =
    status === 'fail'
      ? '<rect x="0.5" y="0.5" width="9" height="9" fill="var(--color-fail)" stroke="var(--color-fail)"/>'
      : status === 'warn'
        ? '<rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="var(--color-warn)"/><rect x="0.5" y="5" width="9" height="4.5" fill="var(--color-warn)"/>'
        : '<rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="var(--color-text-muted)"/>';
  const word = status === 'fail' ? 'Fails' : status === 'warn' ? 'Warning' : status === 'pass' ? 'Passes' : 'Not measured';
  return `<span class="fb-status"><svg viewBox="0 0 10 10" aria-hidden="true">${shape}</svg><span>${word}</span></span>`;
}

/**
 * Colour for a score, from the one shared bucket set.
 *
 * This used to carry its own 90/70/50 thresholds, so a score of 85 drew green
 * in the terminal and the dashboard (verdict bucket B) and amber here. The
 * scale lives in `src/scoring/verdict.ts` and nowhere else.
 */
export function getScoreColor(score: number | null): string {
  return verdictStyle(score).color;
}

/**
 * Paired background for a score badge. Never build this by appending an alpha
 * suffix to `getScoreColor()` — that yields `var(--color-pass)20`, which is
 * dropped silently and leaves the badge with no background at all.
 */
export function getScoreBackground(score: number | null): string {
  return verdictStyle(score).backgroundColor;
}

/**
 * Get score label
 */

/**
 * Escape HTML special characters
 */
export function escapeHtml(text: string | null | undefined): string {
  if (text == null) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * How this report shortens a page's URL: its path, after its host when the
 * audit covered several.
 *
 * The root of a single site renders as "Homepage" rather than "/". A lone slash is the
 * shortest possible label and the least readable one: readers scanning a
 * report could not tell that it meant the page they had just audited.
 */
export function shortUrlsOf(result: AuditResult): (url: string) => string {
  const withHost = coversSeveralHosts(result);
  return (url) => pageLabel(url, withHost, { home: 'Homepage' });
}

/**
 * Generate HTML report for audit result
 * @param result - Audit result to render
 * @returns Complete HTML string
 */

/** Hostname for display, falling back to the raw string a stored audit may hold */
export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
