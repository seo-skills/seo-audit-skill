import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { counted } from '../count.js';

const ID = 'perf-inline-css-size';

/**
 * Inline CSS bytes. No public source gives a limit for inline CSS, so these
 * are SEOmator's hints and the rule is advisory. web.dev, "Extract critical
 * CSS" (https://web.dev/articles/extract-critical-css), recommends inlining
 * only the CSS for the first view, under 14 KB compressed, and warns that
 * inlining "prevents the browser from caching the CSS for reuse on subsequent
 * page loads, so it's best to use it sparingly." The search harm of a heavy
 * HTML file (Googlebot reads its first 2 MB) is htmlval-size-limit's.
 */
const THRESHOLDS = {
  good: 50 * 1024,
  warning: 100 * 1024,
};

function formatKb(bytes: number): string {
  return `${Math.round(bytes / 1024)}KB`;
}

/**
 * Rule: total inline CSS in `<style>` elements (advisory)
 *
 * Measured in UTF-8 bytes, what the HTML carries over the wire before
 * compression.
 */
export const inlineCssSizeRule = defineRule({
  id: ID,
  name: 'Inline CSS Size',
  description: 'Total CSS in <style> elements, which every page load downloads again: over 50KB warns, over 100KB fails',
  category: 'perf',
  weight: 5,
  advisory: true,
  informational: true,
  run: (context: AuditContext) => {
    const { $ } = context;
    let totalBytes = 0;
    let inlineStyleCount = 0;
    $('style').each((_, el) => {
      totalBytes += Buffer.byteLength($(el).html() || '', 'utf8');
      inlineStyleCount++;
    });

    const details = {
      totalBytes,
      inlineStyleCount,
      thresholds: { good: formatKb(THRESHOLDS.good), warning: formatKb(THRESHOLDS.warning) },
    };
    const total = `${formatKb(totalBytes)} of inline CSS in ${counted(inlineStyleCount, '<style> element')}`;

    if (totalBytes > THRESHOLDS.warning) {
      return fail(ID, `${total}: move what the first view does not need into a cached stylesheet`, details);
    }
    if (totalBytes > THRESHOLDS.good) {
      return warn(ID, `${total}: consider moving what the first view does not need into a cached stylesheet`, details);
    }
    return pass(ID, inlineStyleCount === 0 ? 'No inline CSS' : total, details);
  },
});
