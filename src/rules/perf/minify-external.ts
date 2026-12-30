import type { AssetInfo, ResourceTypeTotals, RuleResult } from '../../types.js';
import type { ResourceCoverage } from '../../render/coverage.js';
import { notMeasured, warn } from '../define-rule.js';
import { sameSite } from '../../site/resources.js';
import { agree } from '../count.js';

/**
 * Judging external scripts and stylesheets from their own text.
 *
 * When the render collected coverage, each file's text was read while the
 * page was in memory and only the characters minifying it would remove were
 * kept (`minifiableBytes`, see `render/minify-estimate.ts`). A file is called
 * unminified when that share of its text is over 10% for a script or 5% for
 * a stylesheet, and the same share of the bytes it took to download is over
 * 2 KiB. These are the limits below which Lighthouse's
 * `unminified-javascript` and `unminified-css` audits ignore a saving, and
 * Lighthouse applies the 2 KiB to the transfer size too (its byte-efficiency
 * audits scale the wasted share by the file's transfer size), so a file sent
 * compressed must waste more text before it counts.
 */

/** Savings under this many transferred bytes are not worth reporting */
export const MIN_SAVINGS_BYTES = 2048;

/** Share of the file a saving must reach, by kind */
export const MIN_SAVINGS_SHARE = { js: 0.1, css: 0.05 } as const;

/** How many files to name in the message */
const MAX_LISTED = 5;

/**
 * The bytes a file's saving amounts to on the network: its removable share
 * of the transfer size the render counted for it. Without one (a file past
 * the row cap, or not counted), the transfer size is estimated from the
 * page's own ratio of transferred to decoded bytes for that kind of file,
 * and failing that taken as the text itself.
 */
function transferSavings(file: ResourceCoverage, transferBytes: number | undefined, typeTotals: ResourceTypeTotals | undefined): number {
  if (file.totalBytes === 0) return 0;
  const share = file.minifiableBytes! / file.totalBytes;
  if (transferBytes !== undefined && transferBytes > 0) return Math.round(transferBytes * share);
  const ratio = typeTotals && typeTotals.decodedBytes > 0 ? Math.min(1, typeTotals.transferBytes / typeTotals.decodedBytes) : 1;
  return Math.round(file.totalBytes * ratio * share);
}

/**
 * Combine the inline verdict with the external files' own text.
 *
 * @param ruleId - `perf-minify-js` or `perf-minify-css`
 * @param kind - Which share threshold applies
 * @param noun - 'script' or 'stylesheet', for messages
 * @param inline - The inline half's result
 * @param covered - The render's coverage for this kind of file
 * @param pageUrl - The page, to tell its own files from another domain's
 * @param rows - The render's asset rows, for each file's transfer size
 * @param typeTotals - The ledger's totals for this kind of file, when a file has no counted row
 */
export function judgeExternalFromText(
  ruleId: string,
  kind: 'js' | 'css',
  noun: string,
  inline: RuleResult,
  covered: ResourceCoverage[],
  pageUrl: string,
  rows: AssetInfo[] = [],
  typeTotals?: ResourceTypeTotals
): RuleResult {
  // Code a script evaluated under a name of its own ("playground:output") is no file
  const files = covered.filter((file) => /^https?:/i.test(file.url));
  const transferByUrl = new Map<string, number>();
  for (const row of rows) {
    if (row.transferBytes !== undefined) transferByUrl.set(row.url, Math.max(transferByUrl.get(row.url) ?? 0, row.transferBytes));
  }
  const read = files.filter((f) => f.minifiableBytes !== undefined);
  const unread = files.filter((f) => f.minifiableBytes === undefined);
  const unminified = read
    .filter((f) => f.minifiableBytes! > f.totalBytes * MIN_SAVINGS_SHARE[kind])
    .map((f) => ({ ...f, transferSavingsBytes: transferSavings(f, transferByUrl.get(f.url), typeTotals) }))
    .filter((f) => f.transferSavingsBytes > MIN_SAVINGS_BYTES)
    .sort((a, b) => b.transferSavingsBytes - a.transferSavingsBytes);

  const details: Record<string, unknown> = {
    ...inline.details,
    externalChecked: read.length,
    ...(unread.length > 0 && { externalTooLargeToRead: unread.map((f) => f.url) }),
    externalThresholds: { minSavingsBytes: MIN_SAVINGS_BYTES, minSavingsShare: MIN_SAVINGS_SHARE[kind] },
  };

  if (unminified.length > 0) {
    const savings = unminified.reduce((sum, f) => sum + f.transferSavingsBytes, 0);
    const text = unminified.reduce((sum, f) => sum + f.minifiableBytes!, 0);
    const listed = unminified.slice(0, MAX_LISTED).map((f) => `${f.url} (~${f.transferSavingsBytes} bytes)`);
    const more = unminified.length > MAX_LISTED ? `, and ${unminified.length - MAX_LISTED} more` : '';
    const others = unminified.filter((f) => !sameSite(f.url, pageUrl)).length;
    const ownersNote =
      others > 0 ? `; ${others === unminified.length ? '' : `${others} of them `}${agree(others, 'comes', 'come')} from another domain, where ${agree(others, 'it is', 'they are')} minified` : '';
    const message =
      `${unminified.length} external ${noun}(s) are not minified; removing comments and whitespace ` +
      `would save ~${savings} bytes of download (~${text} bytes of text): ${listed.join(', ')}${more}${ownersNote}`;
    const withDetails = {
      ...details,
      ...(others > 0 && { otherDomainCount: others }),
      ...(others === unminified.length && inline.status === 'pass' && {
        recommendation: 'The file is not on your own domain. If you run that domain, minify the file there; if not, only its owner can: tell them, or do without the file.',
      }),
      externalUnminified: unminified.map((f) => ({
        url: f.url,
        totalBytes: f.totalBytes,
        minifiableBytes: f.minifiableBytes,
        transferSavingsBytes: f.transferSavingsBytes,
      })),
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
