import type { AuditContext, ResourceTypeTotals } from '../../types.js';
import { defineRule, pass, warn, notMeasured, notRecorded } from '../define-rule.js';
import { decodedSize, GOOGLEBOT_FILE_LIMIT_BYTES, GOOGLEBOT_LIMITED_TYPES, isSuccess, seenByLedger } from '../../site/resources.js';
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
 */
export const downloadWeightRule = defineRule({
  id: 'perf-download-weight',
  name: 'Download Size',
  description:
    'Warns when a page downloads over 4,000 KiB in all, or when the page or one of its scripts or stylesheets is over 2 MB decoded',
  category: 'perf',
  weight: 3,
  advisory: true,
  requiresRender: true,
  run: (context: AuditContext) => {
    const ledger = context.resourceLedger;
    if (!ledger) {
      return notMeasured(
        'perf-download-weight',
        notRecorded('request sizes'),
        undefined,
        'unsupported'
      );
    }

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
      .filter((f) => f.size !== null && f.size > GOOGLEBOT_FILE_LIMIT_BYTES)
      .sort((a, b) => b.size! - a.size!);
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
      const listed = oversized.slice(0, MAX_LISTED).map((f) => `${f.url} (${mb(f.size!)})`);
      const more = oversized.length > MAX_LISTED ? `, and ${oversized.length - MAX_LISTED} more` : '';
      problems.push(
        `${counted(oversized.length, 'file')} ${agree(oversized.length, 'is', 'are')} over 2 MB decoded, past the point where Googlebot stops reading: ${listed.join(', ')}${more}`
      );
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
