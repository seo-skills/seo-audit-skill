import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { counted } from '../count.js';

/**
 * Inline JavaScript size thresholds in bytes
 */
const THRESHOLDS = {
  /** Inline JS < 50KB is optimal */
  good: 50 * 1024,
  /** Inline JS 50-150KB is acceptable */
  warning: 150 * 1024,
};

/**
 * A script that only hands the page's data to its framework: React Server
 * Components' payload (Next.js) and the loader data React Router and Remix
 * stream. It differs from page to page, so no file could hold it, and
 * splitting a bundle does not make it smaller.
 */
const PAGE_DATA =
  /^\s*\(?\s*(?:self|window)\.(?:__next_f\b|__(?:reactRouter|remix)Context\.streamController\.enqueue\()/;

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
 * Rule: Check total inline JavaScript size (advisory)
 *
 * Large amounts of inline JavaScript increase HTML document size,
 * prevent caching of script code, and block parsing. Inline scripts
 * cannot be cached independently by the browser, so every page load
 * re-downloads the same code. Consider externalizing large scripts.
 *
 * Data a framework sends with the page in a script is counted in the total and
 * also apart: it cannot move to a file, only be made less.
 *
 * No public source gives a limit for inline JavaScript, so the 50/150 KB
 * bands are SEOmator's hints and the rule is advisory. The search harm of a
 * heavy HTML file, past the first 2 MB Googlebot reads (Google Search
 * Central, "Googlebot",
 * https://developers.google.com/search/docs/crawling-indexing/googlebot),
 * is scored by htmlval-size-limit.
 */
export const jsFileSizeRule = defineRule({
  id: 'perf-js-file-size',
  name: 'Inline JS Size',
  description: 'Checks total inline JavaScript size across all <script> tags',
  category: 'perf',
  weight: 5,
  advisory: true,
  informational: true,
  run: (context: AuditContext) => {
    const { $ } = context;

    let totalBytes = 0;
    let inlineScriptCount = 0;
    let largestScriptBytes = 0;
    let pageDataBytes = 0;
    let pageDataScriptCount = 0;

    $('script:not([src])').each((_, el) => {
      const content = $(el).html() || '';
      // Skip non-JS script types (JSON-LD, templates, etc.)
      const type = $(el).attr('type') || '';
      if (type && type !== 'text/javascript' && type !== 'module' && type !== 'application/javascript') {
        return;
      }
      if (content.trim().length > 0) {
        const bytes = Buffer.byteLength(content, 'utf8');
        totalBytes += bytes;
        inlineScriptCount++;
        if (PAGE_DATA.test(content)) {
          pageDataBytes += bytes;
          pageDataScriptCount++;
        }
        if (bytes > largestScriptBytes) {
          largestScriptBytes = bytes;
        }
      }
    });

    const details: Record<string, unknown> = {
      totalBytes,
      totalSize: formatBytes(totalBytes),
      inlineScriptCount,
      largestScriptBytes,
      largestScriptSize: formatBytes(largestScriptBytes),
      pageDataBytes,
      pageDataSize: formatBytes(pageDataBytes),
      pageDataScriptCount,
      thresholds: {
        good: formatBytes(THRESHOLDS.good),
        warning: formatBytes(THRESHOLDS.warning),
      },
    };

    const total = `Total inline JavaScript is ${formatBytes(totalBytes)} across ${counted(inlineScriptCount, 'script')} (recommended: <${formatBytes(THRESHOLDS.good)})`;
    const ofData = `${formatBytes(pageDataBytes)} of it is page data the framework sends for the browser, which no file can hold`;
    // What is left without that data decides whether moving scripts out is advice at all
    const codeIsLarge = totalBytes - pageDataBytes > THRESHOLDS.good;
    const advice = (toMove: string): string => {
      if (pageDataBytes === 0) return toMove;
      return codeIsLarge ? `${toMove}; ${ofData}` : `${ofData}: pass less data to client components or from loaders`;
    };

    if (totalBytes > THRESHOLDS.warning) {
      return fail(
        'perf-js-file-size',
        `${total} — ${advice('externalize large scripts for caching')}`,
        details
      );
    }

    if (totalBytes > THRESHOLDS.good) {
      return warn(
        'perf-js-file-size',
        `${total} — ${advice('consider externalizing')}`,
        details
      );
    }

    return pass(
      'perf-js-file-size',
      inlineScriptCount === 0
        ? 'No inline JavaScript found'
        : `Inline JavaScript is ${formatBytes(totalBytes)} across ${counted(inlineScriptCount, 'script')} — within optimal range`,
      details
    );
  },
});
