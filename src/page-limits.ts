/**
 * The limits checks hold a page's numbers to, so that a page's details can
 * show "3,120 ms, up to 2,500" and not a bare number.
 *
 * The verdict is always the check's own, read from the stored results: these
 * only put its limit in words, and some can be changed in `seomator.toml`.
 * `page-limits.test.ts` runs the checks at each side of their limits and fails
 * when one here is no longer true.
 */

export interface PageLimit {
  /** The check that holds the page to it */
  ruleId: string;
  /** Passes up to and with this */
  max?: number;
  /** `max` itself is already too much: the vitals pass under it */
  under?: true;
  /** Passes from this */
  min?: number;
  /** Fails past this, and warns before it; without it the check only warns */
  fail?: number;
}

const KB = 1024;

export const PAGE_LIMITS: Readonly<Record<string, PageLimit>> = {
  lcp_ms: { ruleId: 'cwv-lcp', max: 2500, under: true, fail: 4000 },
  cls: { ruleId: 'cwv-cls', max: 0.1, under: true, fail: 0.25 },
  inp_ms: { ruleId: 'cwv-inp', max: 200, under: true, fail: 500 },
  fcp_ms: { ruleId: 'cwv-fcp', max: 1800, under: true, fail: 3000 },
  ttfb_ms: { ruleId: 'cwv-ttfb', max: 800, fail: 1800 },
  response_ms: { ruleId: 'perf-response-time', max: 800, fail: 1800 },
  size_bytes: { ruleId: 'htmlval-size-limit', max: 1536 * KB, fail: 2048 * KB },
  html_transfer_bytes: { ruleId: 'perf-page-weight', max: 100 * KB, fail: 300 * KB },
  inline_js_bytes: { ruleId: 'perf-js-file-size', max: 50 * KB, fail: 150 * KB },
  inline_css_bytes: { ruleId: 'perf-inline-css-size', max: 50 * KB, fail: 100 * KB },
  dom_nodes: { ruleId: 'perf-dom-size', max: 800, fail: 1500 },
  dom_depth: { ruleId: 'perf-dom-size', max: 32, fail: 48 },
  dom_max_children: { ruleId: 'perf-dom-size', max: 60 },
  transfer_bytes: { ruleId: 'perf-download-weight', max: 4000 * KB },
  word_count: { ruleId: 'content-word-count', min: 300, fail: 100 },
  title_words: { ruleId: 'core-title-length', min: 3 },
  title_px: { ruleId: 'content-title-pixel-width', max: 580, fail: 620 },
  description_length: { ruleId: 'core-description-length', max: 160 },
  description_px: { ruleId: 'content-description-pixel-width', max: 920, fail: 990 },
  links_per_100_words: { ruleId: 'content-article-links', min: 0.5, max: 5 },
  url_length: { ruleId: 'url-length', max: 75, fail: 200 },
  url_parameters: { ruleId: 'url-parameters', max: 2, fail: 5 },
  depth: { ruleId: 'links-depth', max: 3, fail: 5 },
};

/** Whether a number is outside the limit */
export function isPastLimit(value: number, limit: PageLimit): boolean {
  return (limit.max !== undefined && (limit.under ? value >= limit.max : value > limit.max)) || (limit.min !== undefined && value < limit.min);
}
