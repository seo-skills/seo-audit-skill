import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';

/**
 * External stylesheet count thresholds
 * Many CSS files = bundling opportunity
 */
const THRESHOLDS = {
  externalFiles: { good: 3, warning: 6 },
};

/**
 * Rule: Check how many external stylesheets the page loads
 *
 * Each external stylesheet is a request that blocks rendering. Bundle them
 * (<=3 files ideal). Inline CSS size is a separate, advisory check,
 * perf-inline-css-size, so this verdict means one thing.
 */
export const cssFileSizeRule = defineRule({
  id: 'perf-css-file-size',
  name: 'External Stylesheet Count',
  description: 'Checks how many external stylesheets the page loads: more than 3 warns, more than 6 fails',
  category: 'perf',
  weight: 10,
  // perf-render-blocking scores stylesheets that hold back the page; their
  // number alone costs little over HTTP/2
  advisory: true,
  run: (context: AuditContext) => {
    const { $ } = context;
    const externalUrls: string[] = [];
    $('link[rel="stylesheet"]').each((_, el) => {
      const href = $(el).attr('href');
      if (href) externalUrls.push(href);
    });
    const externalCount = externalUrls.length;

    const details = {
      externalCssCount: externalCount,
      externalCssUrls: externalUrls.slice(0, 10),
      hasPreloadCss: $('link[rel="preload"][as="style"]').length > 0,
      thresholds: THRESHOLDS,
    };

    if (externalCount > THRESHOLDS.externalFiles.warning) {
      return fail(
        'perf-css-file-size',
        `${externalCount} external CSS files (recommended: <=${THRESHOLDS.externalFiles.good}) - bundle them`,
        details
      );
    }

    if (externalCount > THRESHOLDS.externalFiles.good) {
      return warn('perf-css-file-size', `${externalCount} external CSS files - consider bundling`, details);
    }

    return pass(
      'perf-css-file-size',
      externalCount === 0 ? 'No external CSS files' : `${externalCount} external CSS file(s)`,
      details
    );
  },
});
