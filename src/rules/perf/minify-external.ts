import type { RuleResult } from '../../types.js';
import type { ResourceCoverage } from '../../render/coverage.js';
import { notMeasured, warn } from '../define-rule.js';

/**
 * Judging external scripts and stylesheets from their own text.
 *
 * When the render collected coverage, each file's text was read while the
 * page was in memory and only the characters minifying it would remove were
 * kept (`minifiableBytes`, see `render/minify-estimate.ts`). A file is called
 * unminified when that saving is over 2 KiB and over a share of the file:
 * 10% for scripts, 5% for stylesheets, the limits Lighthouse's
 * `unminified-javascript` and `unminified-css` audits ignore savings below.
 */

/** Savings under this many bytes are not worth reporting */
export const MIN_SAVINGS_BYTES = 2048;

/** Share of the file a saving must reach, by kind */
export const MIN_SAVINGS_SHARE = { js: 0.1, css: 0.05 } as const;

/** How many files to name in the message */
const MAX_LISTED = 5;

/**
 * Combine the inline verdict with the external files' own text.
 *
 * @param ruleId - `perf-minify-js` or `perf-minify-css`
 * @param kind - Which share threshold applies
 * @param noun - 'script' or 'stylesheet', for messages
 * @param inline - The inline half's result
 * @param files - The render's coverage for this kind of file
 */
export function judgeExternalFromText(
  ruleId: string,
  kind: 'js' | 'css',
  noun: string,
  inline: RuleResult,
  files: ResourceCoverage[]
): RuleResult {
  const read = files.filter((f) => f.minifiableBytes !== undefined);
  const unread = files.filter((f) => f.minifiableBytes === undefined);
  const unminified = read
    .filter((f) => f.minifiableBytes! > MIN_SAVINGS_BYTES && f.minifiableBytes! > f.totalBytes * MIN_SAVINGS_SHARE[kind])
    .sort((a, b) => b.minifiableBytes! - a.minifiableBytes!);

  const details: Record<string, unknown> = {
    ...inline.details,
    externalChecked: read.length,
    ...(unread.length > 0 && { externalTooLargeToRead: unread.map((f) => f.url) }),
    externalThresholds: { minSavingsBytes: MIN_SAVINGS_BYTES, minSavingsShare: MIN_SAVINGS_SHARE[kind] },
  };

  if (unminified.length > 0) {
    const savings = unminified.reduce((sum, f) => sum + f.minifiableBytes!, 0);
    const listed = unminified.slice(0, MAX_LISTED).map((f) => `${f.url} (~${f.minifiableBytes} bytes)`);
    const more = unminified.length > MAX_LISTED ? `, and ${unminified.length - MAX_LISTED} more` : '';
    const message =
      `${unminified.length} external ${noun}(s) are not minified; removing comments and whitespace ` +
      `would save ~${savings} bytes: ${listed.join(', ')}${more}`;
    const withDetails = {
      ...details,
      externalUnminified: unminified.map((f) => ({ url: f.url, totalBytes: f.totalBytes, minifiableBytes: f.minifiableBytes })),
    };
    return inline.status === 'pass'
      ? warn(ruleId, message, withDetails)
      : warn(ruleId, `${inline.message} — additionally, ${message}`, withDetails);
  }

  // A file too large to read is one this audit did not judge: a pass would
  // vouch for it
  if (unread.length > 0 && inline.status === 'pass') {
    return notMeasured(
      ruleId,
      `Could not check ${unread.length} external ${noun}(s) too large to read in memory. ${inline.message}`,
      details
    );
  }
  return { ...inline, details };
}
