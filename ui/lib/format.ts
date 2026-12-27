/**
 * Formatting helpers for the dashboard.
 *
 * The score-to-verdict mapping is NOT here: it lives in `src/scoring/verdict.ts` and is
 * shared with every reporter, because three copies of it is how the same score
 * came to be graded D in the terminal and F in the LLM report.
 */

import { sharesMinute } from '@core/shared/shared-minute.js';
import { scoreToVerdict, verdictCssVar } from '@core/scoring/verdict.js';

export function getScoreColor(score: number | null): string {
  if (score === null) return 'var(--color-text-muted)';
  // Derived from the shared verdict, so a score cannot be one colour here and
  // another in the report: ink at 80 and above, amber below, red under 70.
  // Returns a CSS var, never a literal.
  return verdictCssVar(scoreToVerdict(score).colorToken);
}

export function getScoreLabel(score: number): string {
  return scoreToVerdict(score).label;
}

export function formatRuleIdAsName(ruleId: string): string {
  return ruleId
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * When an audit ran: "Dec 27, 2026, 10:15 AM".
 *
 * @param shown - When the audits named beside it ran, itself among them or
 *   not. One that shares its minute with another also shows its seconds, or
 *   the two could not be told apart.
 */
export function formatDate(dateStr: string, shown: ReadonlyArray<string | null | undefined> = []): string {
  return new Date(dateStr).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(sharesMinute(dateStr, shown) && { second: '2-digit' }),
  });
}

/**
 * A URL that is safe to put in an `href`.
 *
 * Page URLs come from the sites we audit. The crawler only queues http(s)
 * URLs, so a `javascript:` or `data:` URL should never reach a stored audit —
 * but "should never" spanning the crawler, the database and the API is not a
 * guarantee this component can check. Making it local costs one function.
 *
 * @returns The URL, or undefined when it is not a web address
 */
export function safeHref(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}
