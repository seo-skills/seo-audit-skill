/**
 * Performance Rules
 *
 * This module exports all performance audit rules and registers them.
 * Includes:
 * - Core Web Vitals (LCP, CLS, INP, FCP, TTFB)
 * - Static performance hints (DOM size, CSS, fonts, preconnect, render-blocking)
 * - Compression (text compression, Brotli, per-asset compression)
 * - Caching (cache policy, per-asset cache policy)
 * - Minification (inline CSS, inline JS, external asset heuristics)
 * - Network (response time, HTTP/2+)
 * - Page weight (HTML size, inline JS size)
 * - Media (image encoding, video for animations)
 */

import { registerRule } from '../registry.js';

// Core Web Vitals
import { lcpRule } from './lcp.js';
import { clsRule } from './cls.js';
import { inpRule } from './inp.js';
import { ttfbRule } from './ttfb.js';
import { fcpRule } from './fcp.js';
import { lcpSubpartsRule } from './lcp-subparts.js';
import { clsUnsizedImageRule } from './cls-unsized-image.js';
import { downloadWeightRule } from './download-weight.js';
import { privateStaticCacheRule } from './private-static-cache.js';
import { preconnectUnusedRule } from './preconnect-unused.js';

// Performance hints
import { domSizeRule } from './dom-size.js';
import { cssFileSizeRule } from './css-file-size.js';
import { fontLoadingRule } from './font-loading.js';
import { preconnectRule } from './preconnect.js';
import { renderBlockingRule } from './render-blocking.js';
import { lazyAboveFoldRule } from './lazy-above-fold.js';
import { lcpHintsRule } from './lcp-hints.js';

// Compression
import { textCompressionRule } from './text-compression.js';
import { brotliRule } from './brotli.js';
import { assetCompressionRule } from './asset-compression.js';

// Caching
import { cachePolicyRule } from './cache-policy.js';
import { assetCachePolicyRule } from './asset-cache-policy.js';

// Minification
import { minifyCssRule } from './minify-css.js';
import { minifyJsRule } from './minify-js.js';

// Network
import { responseTimeRule } from './response-time.js';
import { http2Rule } from './http2.js';

// Page weight
import { pageWeightRule } from './page-weight.js';
import { jsFileSizeRule } from './js-file-size.js';
import { inlineCssSizeRule } from './inline-css-size.js';

// Media
import { legacyJavascriptRule } from './legacy-javascript.js';
import { videoForAnimationsRule } from './video-for-animations.js';
import { imageEncodingRule } from './image-encoding.js';
import { duplicateJsRule } from './duplicate-js.js';
import { sourceMapsRule } from './source-maps.js';
import { unusedJsRule, unusedCssRule } from './unused-code.js';

// Export all rules
export {
  // Core Web Vitals
  lcpRule,
  clsRule,
  inpRule,
  ttfbRule,
  fcpRule,
  lcpSubpartsRule,
  clsUnsizedImageRule,
  // Network facts from the render's resource ledger
  downloadWeightRule,
  privateStaticCacheRule,
  preconnectUnusedRule,
  // Performance hints
  domSizeRule,
  cssFileSizeRule,
  fontLoadingRule,
  preconnectRule,
  renderBlockingRule,
  lazyAboveFoldRule,
  lcpHintsRule,
  // Compression
  textCompressionRule,
  brotliRule,
  assetCompressionRule,
  // Caching
  cachePolicyRule,
  assetCachePolicyRule,
  // Minification
  minifyCssRule,
  minifyJsRule,
  // Network
  responseTimeRule,
  http2Rule,
  // Page weight
  pageWeightRule,
  jsFileSizeRule,
  inlineCssSizeRule,
  // Media
  videoForAnimationsRule,
  legacyJavascriptRule,
  imageEncodingRule,
  duplicateJsRule,
  sourceMapsRule,
};

// Register all rules
registerRule(lcpRule);
registerRule(clsRule);
registerRule(inpRule);
registerRule(ttfbRule);
registerRule(fcpRule);
registerRule(lcpSubpartsRule);
registerRule(clsUnsizedImageRule);
registerRule(downloadWeightRule);
registerRule(privateStaticCacheRule);
registerRule(preconnectUnusedRule);
registerRule(domSizeRule);
registerRule(cssFileSizeRule);
registerRule(fontLoadingRule);
registerRule(preconnectRule);
registerRule(renderBlockingRule);
registerRule(lazyAboveFoldRule);
registerRule(lcpHintsRule);
registerRule(textCompressionRule);
registerRule(brotliRule);
registerRule(assetCompressionRule);
registerRule(cachePolicyRule);
registerRule(assetCachePolicyRule);
registerRule(minifyCssRule);
registerRule(minifyJsRule);
registerRule(responseTimeRule);
registerRule(http2Rule);
registerRule(pageWeightRule);
registerRule(jsFileSizeRule);
registerRule(inlineCssSizeRule);
registerRule(videoForAnimationsRule);
registerRule(legacyJavascriptRule);
registerRule(imageEncodingRule);
registerRule(duplicateJsRule);
registerRule(sourceMapsRule);
registerRule(unusedJsRule);
registerRule(unusedCssRule);
