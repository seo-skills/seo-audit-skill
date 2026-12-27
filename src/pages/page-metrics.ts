/**
 * The numbers an audit measures on a page and keeps whether or not the check
 * that measured them passed, so that two crawls can be compared on them: an
 * LCP that went from 1.2 s to 2.4 s passes both times.
 *
 * A rule already returns its reading in its result's `details`; this names
 * which of those fields is a measurement, what it is called in storage and in
 * what unit. Nothing is measured for the sake of this list. A page has no
 * value for a number its rule did not read: the rule was filtered out, or
 * needs a render the run did not make.
 *
 * Names and units are stored and read by other surfaces. Add to the list
 * freely; never rename an entry or change what it means.
 * `page-metrics.test.ts` runs every rule and fails when a field named here is
 * no longer returned.
 *
 * {@link COLUMN_METRICS} are the numbers that have a column of their own in
 * `audit_pages`; {@link PAGE_METRICS} the ones read from rule results, which
 * go to `audit_page_metrics` (all but `dom_nodes`, a column too).
 */
import type { PageMetrics, RuleResult } from '../types.js';
import type { PageRecord } from '../site/page-record.js';

export type MetricUnit = 'count' | 'bytes' | 'ms' | 'seconds' | 'days' | 'px' | 'characters' | 'percent' | 'ratio' | 'score';

export interface PageMetric {
  /** Stable name, as stored */
  name: string;
  unit: MetricUnit;
  /** What it counts, for a page detail or a tooltip */
  label: string;
  /** The rule that reads it */
  ruleId: string;
  /** Where in the rule's `details` it is; the first of several that is there */
  field: string | readonly string[];
  /** Read from the page in a browser: absent without `--render` */
  render?: true;
}

/** Numbers with a column in `audit_pages`; the name is the column's */
export const COLUMN_METRICS = [
  { name: 'lcp_ms', field: 'lcpMs', unit: 'ms', label: 'Largest Contentful Paint' },
  { name: 'cls', field: 'cls', unit: 'score', label: 'Cumulative Layout Shift' },
  { name: 'inp_ms', field: 'inpMs', unit: 'ms', label: 'Interaction to Next Paint (simulated interaction)' },
  { name: 'fcp_ms', field: 'fcpMs', unit: 'ms', label: 'First Contentful Paint' },
  { name: 'ttfb_ms', field: 'ttfbMs', unit: 'ms', label: 'Time to First Byte in the browser' },
  { name: 'tbt_ms', field: 'tbtMs', unit: 'ms', label: 'Total Blocking Time' },
  { name: 'dom_nodes', field: 'domNodes', unit: 'count', label: 'DOM nodes' },
  { name: 'word_count', field: 'wordCount', unit: 'count', label: 'Words of main content' },
  { name: 'response_ms', field: 'responseMs', unit: 'ms', label: 'Response time' },
  { name: 'size_bytes', field: 'sizeBytes', unit: 'bytes', label: 'HTML size, uncompressed' },
  { name: 'images', field: 'images', unit: 'count', label: 'Images' },
  { name: 'depth', field: 'depth', unit: 'count', label: 'Clicks from the start page' },
  { name: 'redirects', field: 'redirects', unit: 'count', label: 'Redirects followed' },
  { name: 'inlinks', field: 'inlinks', unit: 'count', label: 'Pages of the site that link here, each once' },
  { name: 'outlinks', field: 'outlinks', unit: 'count', label: 'Pages of the site it links to' },
  { name: 'external_links', field: 'externalLinks', unit: 'count', label: 'Links to other sites' },
] as const satisfies ReadonlyArray<{ name: string; field: keyof PageRecord; unit: MetricUnit; label: string }>;

const LOADED: ReadonlyArray<[type: string, name: string, label: string]> = [
  ['script', 'js', 'JavaScript'],
  ['stylesheet', 'css', 'CSS'],
  ['image', 'image', 'image'],
  ['font', 'font', 'font'],
];

export const PAGE_METRICS: readonly PageMetric[] = [
  // The document
  { name: 'dom_nodes', unit: 'count', label: 'DOM nodes', ruleId: 'perf-dom-size', field: 'totalNodes' },
  { name: 'dom_depth', unit: 'count', label: 'Deepest DOM nesting', ruleId: 'perf-dom-size', field: 'maxDepth' },
  { name: 'dom_max_children', unit: 'count', label: 'Most children under one element', ruleId: 'perf-dom-size', field: 'maxChildren' },
  { name: 'html_transfer_bytes', unit: 'bytes', label: 'HTML size, compressed', ruleId: 'perf-page-weight', field: 'transferBytes' },
  { name: 'external_scripts', unit: 'count', label: 'External scripts', ruleId: 'perf-page-weight', field: 'externalScripts' },
  { name: 'external_stylesheets', unit: 'count', label: 'External stylesheets', ruleId: 'perf-page-weight', field: 'externalStylesheets' },
  { name: 'inline_js_bytes', unit: 'bytes', label: 'Inline JavaScript', ruleId: 'perf-js-file-size', field: 'totalBytes' },
  { name: 'inline_css_bytes', unit: 'bytes', label: 'Inline CSS', ruleId: 'perf-inline-css-size', field: 'totalBytes' },
  { name: 'inline_svgs', unit: 'count', label: 'Inline SVGs', ruleId: 'images-inline-svg-size', field: ['svgCount', 'totalSvgCount'] },
  { name: 'broken_images', unit: 'count', label: 'Images that do not load', ruleId: 'images-broken', field: 'brokenCount' },
  { name: 'largest_image_bytes', unit: 'bytes', label: 'Largest image file, as its server states', ruleId: 'images-size', field: 'largestBytes' },
  { name: 'image_file_bytes', unit: 'bytes', label: 'All image files, as their servers state', ruleId: 'images-size', field: 'statedBytes' },
  { name: 'json_ld_blocks', unit: 'count', label: 'JSON-LD blocks', ruleId: 'schema-present', field: 'jsonLdCount' },
  { name: 'cache_max_age_s', unit: 'seconds', label: 'Cache lifetime of the HTML', ruleId: 'perf-cache-policy', field: 'maxAgeSeconds' },
  { name: 'cookies', unit: 'count', label: 'Cookies the response set', ruleId: 'security-cookie-flags', field: 'cookieCount' },
  { name: 'cert_days_left', unit: 'days', label: 'Days left on the TLS certificate', ruleId: 'security-ssl-expiry', field: 'daysLeft' },

  // Title, description and content
  { name: 'title_length', unit: 'characters', label: 'Title length', ruleId: 'core-title-length', field: 'length' },
  { name: 'title_words', unit: 'count', label: 'Words in the title', ruleId: 'core-title-length', field: 'words' },
  { name: 'title_px', unit: 'px', label: 'Title width in search results (estimated)', ruleId: 'content-title-pixel-width', field: 'estimatedWidth' },
  { name: 'description_length', unit: 'characters', label: 'Description length', ruleId: 'core-description-length', field: 'length' },
  { name: 'description_px', unit: 'px', label: 'Description width in search results (estimated)', ruleId: 'content-description-pixel-width', field: 'estimatedWidth' },
  { name: 'h1_count', unit: 'count', label: 'H1 headings', ruleId: 'core-h1-present', field: 'count' },
  { name: 'headings', unit: 'count', label: 'Headings, H1 to H6', ruleId: 'content-heading-hierarchy', field: 'headingCount' },
  { name: 'text_length', unit: 'characters', label: 'Visible text', ruleId: 'content-text-html-ratio', field: 'textLength' },
  { name: 'text_html_percent', unit: 'percent', label: 'Text share of the HTML', ruleId: 'content-text-html-ratio', field: 'ratio' },
  { name: 'reading_ease', unit: 'score', label: 'Flesch reading ease (English pages)', ruleId: 'content-reading-level', field: 'score' },
  { name: 'words_per_sentence', unit: 'ratio', label: 'Average words per sentence (English pages)', ruleId: 'content-reading-level', field: 'avgWordsPerSentence' },
  { name: 'links_per_100_words', unit: 'ratio', label: 'Links per 100 words of content', ruleId: 'content-article-links', field: 'linksPer100Words' },
  { name: 'similar_pages', unit: 'count', label: 'Near-duplicate pages', ruleId: 'content-duplicate-near', field: 'similarCount' },
  { name: 'highest_similarity', unit: 'ratio', label: 'Similarity to the closest page (0 to 1)', ruleId: 'content-duplicate-near', field: 'highestSimilarity' },

  // Links and the URL
  { name: 'internal_links', unit: 'count', label: 'Internal links, repeats included', ruleId: 'links-internal-present', field: 'internalLinkCount' },
  { name: 'external_domains', unit: 'count', label: 'Other sites linked to', ruleId: 'links-external-count', field: 'uniqueDomains' },
  { name: 'followed_inbound_links', unit: 'count', label: 'Followed links from the site, repeats included', ruleId: 'links-inbound-mixed-follow', field: 'followedCount' },
  { name: 'url_length', unit: 'characters', label: 'URL length', ruleId: 'url-length', field: 'length' },
  { name: 'url_parameters', unit: 'count', label: 'Query parameters', ruleId: 'url-parameters', field: 'parameterCount' },

  // What the browser loaded
  { name: 'requests', unit: 'count', label: 'Requests', ruleId: 'perf-download-weight', field: 'requests', render: true },
  { name: 'transfer_bytes', unit: 'bytes', label: 'Page weight, transferred', ruleId: 'perf-download-weight', field: 'transferBytes', render: true },
  { name: 'decoded_bytes', unit: 'bytes', label: 'Page weight, decoded', ruleId: 'perf-download-weight', field: 'decodedBytes', render: true },
  ...LOADED.flatMap(([type, name, label]): PageMetric[] => [
    { name: `${name}_requests`, unit: 'count', label: `Requests for ${label} files`, ruleId: 'perf-download-weight', field: `byType.${type}.requests`, render: true },
    { name: `${name}_transfer_bytes`, unit: 'bytes', label: `Transferred for ${label} files`, ruleId: 'perf-download-weight', field: `byType.${type}.transferBytes`, render: true },
  ]),
  { name: 'unused_js_bytes', unit: 'bytes', label: 'JavaScript loaded and not run', ruleId: 'perf-unused-js', field: 'unusedBytes', render: true },
  { name: 'unused_css_bytes', unit: 'bytes', label: 'CSS loaded and not used', ruleId: 'perf-unused-css', field: 'unusedBytes', render: true },
  { name: 'lcp_load_delay_ms', unit: 'ms', label: 'LCP: wait before its resource loads', ruleId: 'cwv-lcp', field: 'parts.loadDelay', render: true },
  { name: 'lcp_load_ms', unit: 'ms', label: 'LCP: loading its resource', ruleId: 'cwv-lcp', field: 'parts.loadTime', render: true },
  { name: 'lcp_render_delay_ms', unit: 'ms', label: 'LCP: wait before it is drawn', ruleId: 'cwv-lcp', field: 'parts.renderDelay', render: true },

  // What the browser showed
  { name: 'rendered_text_length', unit: 'characters', label: 'Visible text after JavaScript', ruleId: 'js-rendered-content', field: 'renderedContentLength', render: true },
  { name: 'links_added_by_js', unit: 'count', label: 'Links only JavaScript adds', ruleId: 'js-rendered-links', field: 'addedByJs', render: true },
  { name: 'js_errors', unit: 'count', label: 'Uncaught JavaScript errors', ruleId: 'js-console-errors', field: 'pageErrorCount', render: true },
  { name: 'console_errors', unit: 'count', label: 'Console errors', ruleId: 'js-console-errors', field: 'consoleErrorCount', render: true },
  { name: 'failed_requests', unit: 'count', label: 'Requests that failed', ruleId: 'js-failed-requests', field: ['totalFailedRequests', 'failedCount'], render: true },
  { name: 'tap_targets', unit: 'count', label: 'Tap targets', ruleId: 'a11y-touch-targets', field: 'checked', render: true },
  { name: 'tap_targets_small', unit: 'count', label: 'Tap targets under the minimum size', ruleId: 'a11y-touch-targets', field: 'undersized', render: true },
  { name: 'legible_text_percent', unit: 'percent', label: 'Text large enough to read on a phone', ruleId: 'mobile-font-size', field: 'legiblePercent', render: true },
  { name: 'mobile_content_width_px', unit: 'px', label: 'Content width on a phone', ruleId: 'mobile-horizontal-scroll', field: 'contentWidth', render: true },
  { name: 'mobile_word_ratio', unit: 'ratio', label: 'Words on mobile against desktop', ruleId: 'mobile-parity-content', field: 'ratio', render: true },
  { name: 'mobile_link_ratio', unit: 'ratio', label: 'Links on mobile against desktop', ruleId: 'mobile-parity-links', field: 'ratio', render: true },
];

/** The metrics a page's results hold, by name */
export type PageMetricValues = Record<string, number>;

const byRule = new Map<string, Array<{ name: string; paths: string[][] }>>();
for (const { name, ruleId, field } of PAGE_METRICS) {
  const entry = { name, paths: (typeof field === 'string' ? [field] : field).map((path) => path.split('.')) };
  const list = byRule.get(ruleId);
  if (list) list.push(entry);
  else byRule.set(ruleId, [entry]);
}

function numberAt(details: unknown, path: readonly string[]): number | undefined {
  let value = details;
  for (const key of path) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Read the metrics out of a page's results, whatever each check's verdict, into `into` */
export function collectMetrics(results: Iterable<RuleResult>, into: PageMetricValues = {}): PageMetricValues {
  for (const result of results) {
    if (!result.details) continue;
    for (const { name, paths } of byRule.get(result.ruleId) ?? []) {
      for (const path of paths) {
        const value = numberAt(result.details, path);
        if (value === undefined) continue;
        into[name] = value;
        break;
      }
    }
  }
  return into;
}

/** Every number measured on a page, by name, as a report lists them */
export function pageMetricsOf(page: PageRecord): PageMetrics {
  const metrics: PageMetricValues = {};
  for (const { name, field } of COLUMN_METRICS) {
    const value = page[field];
    if (typeof value === 'number') metrics[name] = value;
  }
  return { url: page.url, render: page.render, metrics: Object.assign(metrics, page.metrics) };
}
