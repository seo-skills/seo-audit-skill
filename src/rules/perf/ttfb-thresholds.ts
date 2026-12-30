/**
 * Time to first byte, from web.dev, "Time to First Byte (TTFB)"
 * (https://web.dev/articles/ttfb): "Good TTFB values are 0.8 seconds or less,
 * and poor values are greater than 1.8 seconds." PageSpeed Insights uses the
 * same bands ("[0, 800ms] (800ms, 1800ms] over 1800ms",
 * https://developers.google.com/speed/docs/insights/v5/about). TTFB there
 * runs from the request to the first byte and includes redirects, DNS,
 * connection and TLS, which is what both the static fetch and the render
 * measure. One source for both TTFB rules: cwv-ttfb on a render, and
 * perf-response-time when there is none.
 */
export const TTFB_GOOD_MS = 800;
export const TTFB_POOR_MS = 1800;
