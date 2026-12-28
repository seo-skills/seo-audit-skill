import { gzipSync } from 'node:zlib';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';

/** Limits on the HTML as downloaded, in bytes */
const THRESHOLDS = {
  /** Up to 100 KB passes */
  good: 100 * 1024,
  /** Over 300 KB fails */
  warning: 300 * 1024,
};

/**
 * Format bytes as a human-readable string
 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)}KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)}MB`;
}

/**
 * What the HTML weighs compressed, which is what a visitor downloads: the
 * render's own reading when it received the document compressed, else the
 * HTML gzipped here. A server that sends it uncompressed is
 * `perf-text-compression`'s finding and is not charged here again.
 */
function transferSize(context: AuditContext): { bytes: number; measured: boolean } {
  const { transferBytes, decodedBytes } = context.resourceLedger?.document ?? {};
  if (transferBytes && decodedBytes && transferBytes < decodedBytes) return { bytes: transferBytes, measured: true };
  return { bytes: gzipSync(context.html).length, measured: false };
}

/**
 * Rule: Check HTML document size (page weight)
 *
 * Judges the HTML as it is downloaded, compressed. The uncompressed size is
 * reported beside it and not judged: every one of 400 real pages was over
 * 100 KB uncompressed, light and heavy alike, so a limit there told nothing
 * apart. What the whole page downloads is `perf-download-weight`'s (with a
 * render), how much of the HTML Googlebot reads `htmlval-size-limit`'s, and
 * how much there is to parse `perf-dom-size`'s.
 */
export const pageWeightRule = defineRule({
  id: 'perf-page-weight',
  name: 'Page Weight',
  description: 'Checks the compressed size of the HTML document against recommended thresholds',
  category: 'perf',
  weight: 8,
  run: (context: AuditContext) => {
    const { $, html } = context;
    const htmlBytes = Buffer.byteLength(html, 'utf8');
    const transfer = transferSize(context);

    // Count external resource references for informational purposes
    const externalScripts = $('script[src]').length;
    const externalStylesheets = $('link[rel="stylesheet"]').length;
    const imageCount = $('img').length;

    const details: Record<string, unknown> = {
      htmlBytes,
      htmlSize: formatBytes(htmlBytes),
      transferBytes: transfer.bytes,
      transferSize: formatBytes(transfer.bytes),
      transferMeasured: transfer.measured,
      externalScripts,
      externalStylesheets,
      imageCount,
      thresholds: {
        good: formatBytes(THRESHOLDS.good),
        warning: formatBytes(THRESHOLDS.warning),
      },
    };
    const size = transfer.measured
      ? `HTML document is ${formatBytes(transfer.bytes)} compressed, ${formatBytes(htmlBytes)} uncompressed`
      : `HTML document is an estimated ${formatBytes(transfer.bytes)} compressed (gzipped here, not measured on the network), ${formatBytes(htmlBytes)} uncompressed`;

    if (transfer.bytes > THRESHOLDS.warning) {
      return fail(
        'perf-page-weight',
        `${size} (recommended: at most ${formatBytes(THRESHOLDS.good)} compressed) — consider reducing inline content, splitting pages, or lazy loading`,
        details
      );
    }

    if (transfer.bytes > THRESHOLDS.good) {
      return warn(
        'perf-page-weight',
        `${size} (recommended: at most ${formatBytes(THRESHOLDS.good)} compressed) — consider externalizing inline resources`,
        details
      );
    }

    return pass('perf-page-weight', `${size} — within optimal range`, details);
  },
});
