import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';

/**
 * Rule: Check HTML document size
 *
 * Googlebot reads the first 2 MB of an HTML file, so content and links after
 * that can be missed entirely. How much a large document costs a visitor is
 * perf-page-weight's question, and it scores that.
 */

const WARN_THRESHOLD_BYTES = 1.5 * 1024 * 1024; // 1.5 MB
const CRAWL_CUTOFF_BYTES = 2 * 1024 * 1024; // ~2 MB

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export const sizeLimitRule = defineRule({
  id: 'htmlval-size-limit',
  name: 'HTML Document Size',
  description: 'Checks that the HTML document ends before the size where Googlebot stops reading',
  category: 'htmlval',
  weight: 8,
  run: async (context: AuditContext) => {
    const sizeBytes = Buffer.byteLength(context.html, 'utf8');
    const sizeFormatted = formatBytes(sizeBytes);

    if (sizeBytes > CRAWL_CUTOFF_BYTES) {
      return fail(
        'htmlval-size-limit',
        `HTML document is ${sizeFormatted}, which exceeds the ~2 MB Googlebot crawl cutoff. Googlebot may only crawl and index the first part of the HTML, so content and links near the end of the document may be missed entirely`,
        { sizeBytes, sizeFormatted, threshold: '~2 MB' }
      );
    }

    if (sizeBytes > WARN_THRESHOLD_BYTES) {
      return warn(
        'htmlval-size-limit',
        `HTML document is ${sizeFormatted}, close to the 2 MB where Googlebot stops reading. Keep the main content and links early in the source`,
        { sizeBytes, sizeFormatted, threshold: '1.5 MB' }
      );
    }

    return pass(
      'htmlval-size-limit',
      `HTML document size is ${sizeFormatted}`,
      { sizeBytes, sizeFormatted }
    );
  },
});
