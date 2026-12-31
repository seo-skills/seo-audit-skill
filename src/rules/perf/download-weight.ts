import type { AuditContext, ResourceTypeTotals, RuleResult } from '../../types.js';
import { defineRule, pass, warn, notMeasured, notRecorded } from '../define-rule.js';
import { decodedSize, GOOGLEBOT_FILE_LIMIT_BYTES, GOOGLEBOT_LIMITED_TYPES, isSuccess, seenByLedger } from '../../site/resources.js';
import { pageFiles } from '../../site/page-files.js';
import { agree, counted } from '../count.js';

/**
 * Bytes a page downloads in all, over which it is heavy: 4,000 KiB, the
 * median Lighthouse's `total-byte-weight` audit scores against (Lighthouse,
 * "Avoid enormous network payloads",
 * https://developer.chrome.com/docs/lighthouse/performance/total-byte-weight).
 */
const TOTAL_TRANSFER_BYTES = 4000 * 1024;

/** Types whose totals the details break out */
const BROKEN_OUT = ['script', 'stylesheet', 'font', 'image'] as const;

/** How many large files to name */
const MAX_LISTED = 5;

const kib = (bytes: number): string => `${Math.round(bytes / 1024).toLocaleString('en-US')} KiB`;
const mb = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** The files past the point where Googlebot stops reading, largest first, in a clause */
function oversizedClause(files: ReadonlyArray<{ url: string; size: number; atLeast?: boolean }>): string {
  const listed = files.slice(0, MAX_LISTED).map((f) => `${f.url} (${f.atLeast ? 'at least ' : ''}${mb(f.size)})`);
  const more = files.length > MAX_LISTED ? `, and ${files.length - MAX_LISTED} more` : '';
  return `${counted(files.length, 'file')} ${agree(files.length, 'is', 'are')} over 2 MB decoded, past the point where Googlebot stops reading: ${listed.join(', ')}${more}`;
}

const largestFirst = (a: { size: number }, b: { size: number }): number => b.size - a.size;

/**
 * Without the browser's count: the scripts and stylesheets the run asked for
 * itself have a size too, so the one that is too large is still found. What the
 * whole page downloads stays unknown, so there is no pass. The HTML's own size
 * is `htmlval-size-limit`'s, which reads it on every page.
 */
function withoutLedger(context: AuditContext): RuleResult {
  const answers = context.fileCheck?.results;
  const sized = answers
    ? pageFiles(context).flatMap(({ url, kind }) => {
        const answer = kind === 'image' ? undefined : answers.get(url);
        return answer?.check === 'ok' && answer.bytes !== null ? [{ url, size: answer.bytes, ...(answer.bytesAtLeast && { atLeast: true }) }] : [];
      })
    : [];
  const oversized = sized.filter((f) => f.size > GOOGLEBOT_FILE_LIMIT_BYTES).sort(largestFirst);
  const details = {
    filesChecked: sized.length,
    thresholds: { fileDecodedBytes: GOOGLEBOT_FILE_LIMIT_BYTES },
    ...(oversized.length > 0 && { oversized: oversized.map((f) => ({ url: f.url, decodedBytes: f.size, ...(f.atLeast && { atLeast: true }) })) }),
  };
  if (oversized.length > 0) return warn('perf-download-weight', oversizedClause(oversized), details);

  const checked =
    sized.length === 0 ? '' : `. Of the ${counted(sized.length, 'script or stylesheet', 'scripts and stylesheets')} whose size is known, none is over 2 MB decoded`;
  const known = sized.length === 0 ? undefined : details;
  if (context.renderedHtml !== undefined) return notMeasured('perf-download-weight', `${notRecorded('request sizes')}${checked}`, known, 'unsupported');
  const { renderProblem } = context;
  return renderProblem
    ? notMeasured('perf-download-weight', `${renderProblem.message}${checked}`, known, 'could-not-verify')
    : notMeasured('perf-download-weight', `What the page downloads in all needs a browser render: rerun with --render${checked}`, known, 'needs-render');
}

/**
 * Rule: Download size (advisory)
 *
 * Adds up every request the render made and warns when the page downloads
 * more than 4,000 KiB, or when the page itself or one of its scripts or
 * stylesheets is over 2 MB once decoded: Googlebot stops reading a file at
 * 2 MB, so content or code past that point is not seen. A file whose decoded
 * size the render did not report cannot be cleared, so the rule then takes
 * no reading rather than pass.
 *
 * Only delivered files (2xx) are judged: Playwright reports each redirect
 * hop's response as a row of its own, and a hop has no body. Files loaded
 * by a web worker or inside a frame from another site are outside the
 * network count (see `seenByLedger`): they are left out and counted.
 *
 * A page that was not rendered is still judged by the 2 MB limit, from the
 * sizes the run read itself: `withoutLedger`.
 */
export const downloadWeightRule = defineRule({
  id: 'perf-download-weight',
  name: 'Download Size',
  description:
    'Warns when a page downloads over 4,000 KiB in all, or when the page or one of its scripts or stylesheets is over 2 MB decoded',
  category: 'perf',
  weight: 3,
  advisory: true,
  run: (context: AuditContext) => {
    const ledger = context.resourceLedger;
    if (!ledger) return withoutLedger(context);

    const byType: Record<string, ResourceTypeTotals> = {};
    for (const type of BROKEN_OUT) {
      if (ledger.byType[type]) byType[type] = ledger.byType[type];
    }

    // The page itself and its scripts and stylesheets, against Googlebot's limit
    const delivered = (context.assets ?? []).filter(
      (a) => GOOGLEBOT_LIMITED_TYPES.has(a.resourceType) && /^https?:/.test(a.url) && isSuccess(a)
    );
    const uncounted = delivered.filter((a) => !seenByLedger(a)).length;
    const files = [
      ...(ledger.document ? [{ url: ledger.document.url, size: ledger.document.decodedBytes ?? null }] : []),
      ...delivered.filter(seenByLedger).map((a) => ({ url: a.url, size: decodedSize(a) })),
    ];
    const oversized = files
      .filter((f): f is { url: string; size: number } => f.size !== null && f.size > GOOGLEBOT_FILE_LIMIT_BYTES)
      .sort(largestFirst);
    const unsized = files.filter((f) => f.size === null);

    const details: Record<string, unknown> = {
      requests: ledger.totals.requests,
      transferBytes: ledger.totals.transferBytes,
      decodedBytes: ledger.totals.decodedBytes,
      byType,
      thresholds: { totalTransferBytes: TOTAL_TRANSFER_BYTES, fileDecodedBytes: GOOGLEBOT_FILE_LIMIT_BYTES },
      ...(oversized.length > 0 && { oversized: oversized.map((f) => ({ url: f.url, decodedBytes: f.size })) }),
      ...(unsized.length > 0 && { unsizedFiles: unsized.length }),
      ...(uncounted > 0 && { uncountedFiles: uncounted }),
    };
    const outside =
      uncounted > 0
        ? ` (${counted(uncounted, 'script or stylesheet file')} loaded by a web worker or in a frame from another site ${agree(uncounted, 'was', 'were')} not counted)`
        : '';

    const problems: string[] = [];
    if (ledger.totals.transferBytes > TOTAL_TRANSFER_BYTES) {
      problems.push(
        `the page downloads ${kib(ledger.totals.transferBytes)} in ${ledger.totals.requests} requests (over ${kib(TOTAL_TRANSFER_BYTES)})`
      );
    }
    if (oversized.length > 0) {
      problems.push(oversizedClause(oversized));
    }
    if (problems.length > 0) {
      const text = problems.join('; ');
      return warn('perf-download-weight', text[0].toUpperCase() + text.slice(1), details);
    }

    if (unsized.length > 0) {
      return notMeasured(
        'perf-download-weight',
        `The page downloads ${kib(ledger.totals.transferBytes)}, but the render did not report the decoded size of ${counted(unsized.length, 'file')}, which cannot be said to be under 2 MB${outside}`,
        details,
        'could-not-verify'
      );
    }
    return pass(
      'perf-download-weight',
      `The page downloads ${kib(ledger.totals.transferBytes)} in ${ledger.totals.requests} requests, and no file is over 2 MB decoded${outside}`,
      details
    );
  },
});
