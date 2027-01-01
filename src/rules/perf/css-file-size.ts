import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { agree, counted } from '../count.js';
import { baseUrlOf } from '../../crawler/url-filter.js';

/**
 * External stylesheet count thresholds
 * Many CSS files = bundling opportunity
 */
const THRESHOLDS = {
  externalFiles: { good: 3, warning: 6 },
};

/** A font linked as a stylesheet: the browser reads no CSS in it */
const FONT_FILE = /\.(?:woff2?|ttf|otf)$/i;

/** A print style is fetched after everything else, unless a script turns it on for the screen once it is there */
const isForPrintOnly = (media: string, onload: string): boolean => media.trim().toLowerCase() === 'print' && !/media/i.test(onload);

/**
 * Rule: Check how many external stylesheets the page loads
 *
 * Each external stylesheet is a request that blocks rendering. Bundle them
 * (<=3 files ideal). Inline CSS size is a separate, advisory check,
 * perf-inline-css-size, so this verdict means one thing.
 *
 * A print style, a `disabled` link and a font linked as a stylesheet are not
 * counted. A style loaded late with `media="print" onload="this.media='all'"`
 * is: the screen uses it, and bundling saves its request.
 */
export const cssFileSizeRule = defineRule({
  id: 'perf-css-file-size',
  name: 'External Stylesheet Count',
  description: 'Checks how many external stylesheets the page loads: more than 3 warns, more than 6 fails',
  category: 'perf',
  weight: 10,
  run: (context: AuditContext) => {
    const { $ } = context;
    const base = baseUrlOf(context);
    const externalUrls: string[] = [];
    const seen = new Set<string>();
    const fonts = new Set<string>();
    $('link[rel="stylesheet"]').each((_, el) => {
      const href = $(el).attr('href');
      if (!href) return;
      if ($(el).attr('disabled') !== undefined || isForPrintOnly($(el).attr('media') ?? '', $(el).attr('onload') ?? '')) return;
      if (FONT_FILE.test(href.split(/[?#]/)[0]!)) return void fonts.add(href);
      // One file linked twice is downloaded once
      const file = URL.canParse(href, base) ? new URL(href, base).href : href;
      if (!seen.has(file)) externalUrls.push(href);
      seen.add(file);
    });
    const externalCount = externalUrls.length;

    const details = {
      externalCssCount: externalCount,
      externalCssUrls: externalUrls.slice(0, 10),
      hasPreloadCss: $('link[rel="preload"][as="style"]').length > 0,
      ...(fonts.size > 0 && { fontsLinkedAsStylesheets: [...fonts].slice(0, 10) }),
      thresholds: THRESHOLDS,
    };
    const fontNote =
      fonts.size > 0 ? `; ${counted(fonts.size, 'font file')} ${agree(fonts.size, 'is', 'are')} also linked as a stylesheet, which loads no font: use rel="preload" as="font"` : '';

    if (externalCount > THRESHOLDS.externalFiles.warning) {
      return fail(
        'perf-css-file-size',
        `${externalCount} external CSS files (recommended: <=${THRESHOLDS.externalFiles.good}) - bundle them${fontNote}`,
        details
      );
    }

    if (externalCount > THRESHOLDS.externalFiles.good) {
      return warn('perf-css-file-size', `${externalCount} external CSS files - consider bundling${fontNote}`, details);
    }

    return pass(
      'perf-css-file-size',
      (externalCount === 0 ? 'No external CSS files' : counted(externalCount, 'external CSS file')) + fontNote,
      details
    );
  },
});
