import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { linkHeaderLinks } from '../../indexability.js';

interface LcpCandidate {
  type: 'image' | 'background' | 'video-poster';
  element: string;
  src: string;
  hasPreload: boolean;
  hasFetchPriority: boolean;
  fetchPriority: string | null;
  isLazyLoaded: boolean;
}

interface LcpAnalysis {
  candidate: LcpCandidate | null;
  preloadedImages: string[];
  hasAnyLcpOptimization: boolean;
}

/**
 * Identify likely LCP candidate and check optimizations
 */
function analyzeLcpHints($: AuditContext['$']): LcpAnalysis {
  const preloadedImages: string[] = [];
  let candidate: LcpCandidate | null = null;

  // Collect preloaded images
  $('link[rel="preload"][as="image"]').each((_, el) => {
    const href = $(el).attr('href');
    if (href) {
      preloadedImages.push(href);
    }
  });

  // Heuristics to identify LCP candidate
  // 1. Look for hero image patterns
  const heroSelectors = [
    'img.hero',
    'img.banner',
    '.hero img',
    '.banner img',
    'header img',
    '[class*="hero"] img',
    '[class*="banner"] img',
    'main > img:first-child',
    'main > figure:first-child img',
    'main > section:first-child img',
  ];

  for (const selector of heroSelectors) {
    const $hero = $(selector).first();
    if ($hero.length) {
      const src = $hero.attr('src') || '';
      const fetchPriority = $hero.attr('fetchpriority');
      const loading = $hero.attr('loading');

      candidate = {
        type: 'image',
        element: selector,
        src,
        hasPreload: preloadedImages.includes(src),
        hasFetchPriority: fetchPriority === 'high',
        fetchPriority: fetchPriority || null,
        isLazyLoaded: loading === 'lazy',
      };
      break;
    }
  }

  // 2. Fallback: first large image (likely hero)
  if (!candidate) {
    const $firstImg = $('img').first();
    if ($firstImg.length) {
      const src = $firstImg.attr('src') || '';
      const fetchPriority = $firstImg.attr('fetchpriority');
      const loading = $firstImg.attr('loading');

      // Check for size hints (width/height attributes or class names)
      const width = parseInt($firstImg.attr('width') || '0', 10);
      const height = parseInt($firstImg.attr('height') || '0', 10);
      const isLarge = width > 400 || height > 300;
      const className = $firstImg.attr('class') || '';
      const hasLargeClass = /hero|banner|featured|cover|main/i.test(className);

      if (isLarge || hasLargeClass || !width) {
        // If no size specified, assume first image is LCP
        candidate = {
          type: 'image',
          element: 'img:first',
          src,
          hasPreload: preloadedImages.includes(src),
          hasFetchPriority: fetchPriority === 'high',
          fetchPriority: fetchPriority || null,
          isLazyLoaded: loading === 'lazy',
        };
      }
    }
  }

  // 3. Check for video poster (can be LCP)
  if (!candidate) {
    const $video = $('video[poster]').first();
    if ($video.length) {
      const poster = $video.attr('poster') || '';
      candidate = {
        type: 'video-poster',
        element: 'video[poster]',
        src: poster,
        hasPreload: preloadedImages.includes(poster),
        hasFetchPriority: false,
        fetchPriority: null,
        isLazyLoaded: false,
      };
    }
  }

  const hasAnyLcpOptimization =
    preloadedImages.length > 0 || (candidate?.hasFetchPriority ?? false);

  return {
    candidate,
    preloadedImages,
    hasAnyLcpOptimization,
  };
}

/** A URL as an absolute address without its fragment, or null when it does not parse */
function absolute(url: string, base: string): string | null {
  try {
    const parsed = new URL(url, base);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Every URL in a srcset, without its width or density descriptor. Parsed as
 * WHATWG HTML's "parse a srcset attribute" does: a URL runs to the next
 * whitespace and keeps any comma inside it (image CDNs write
 * `w_800,c_fill`); a comma ends a candidate only at the end of a URL or
 * after its descriptor.
 */
function srcsetUrls(srcset: string | undefined): string[] {
  if (!srcset) return [];
  const urls: string[] = [];
  let at = 0;
  while (at < srcset.length) {
    // Separators before the candidate
    while (at < srcset.length && /[\s,]/.test(srcset[at])) at++;
    const start = at;
    while (at < srcset.length && !/\s/.test(srcset[at])) at++;
    let url = srcset.slice(start, at);
    if (url.endsWith(',')) {
      // A comma at the end of the URL ends the candidate, which has no descriptor
      url = url.replace(/,+$/, '');
    } else {
      // Skip the descriptor, up to a comma outside parentheses
      let depth = 0;
      while (at < srcset.length && (srcset[at] !== ',' || depth > 0)) {
        if (srcset[at] === '(') depth++;
        else if (srcset[at] === ')') depth = Math.max(0, depth - 1);
        at++;
      }
    }
    if (url) urls.push(url);
  }
  return urls;
}

/**
 * Where the initial HTML names the LCP resource: in an image, picture source
 * or video poster the parser sees, or in an image preload, in the HTML or in
 * the HTTP `Link` header that came with it. A resource named in none of them
 * is found only once a script or a stylesheet runs.
 * (web.dev, "Optimize LCP": the LCP resource should be discoverable from the
 * HTML source.)
 */
function findInHtml(context: AuditContext, resourceUrl: string): { inMarkup: boolean; preloadHigh: boolean | null } {
  const { $ } = context;
  // The URL that served the page, with its <base href>: after a redirect
  // (apex to www., /blog to /blog/) the requested URL resolves the HTML's
  // relative references to the wrong place
  const base = baseUrlOf(context);
  // The render cuts a very long URL and marks it with "…"; such a URL is
  // matched by the part it kept
  const cut = resourceUrl.endsWith('…') ? resourceUrl.slice(0, -1) : null;
  const target = cut ?? absolute(resourceUrl, base);
  const matches = (urls: Array<string | undefined>, against = base): boolean =>
    urls.some((url) => {
      if (url === undefined || url === '') return false;
      const resolved = absolute(url, against);
      return resolved !== null && (cut !== null ? resolved.startsWith(cut) : resolved === target);
    });

  let inMarkup = false;
  $('img, picture source, video[poster], input[type="image"]').each((_, el) => {
    const $el = $(el);
    if (matches([$el.attr('src'), $el.attr('poster'), ...srcsetUrls($el.attr('srcset'))])) {
      inMarkup = true;
      return false;
    }
    return undefined;
  });

  // null: no preload for it; otherwise whether a preload asks for high priority
  let preloadHigh: boolean | null = null;
  const preloaded = (fetchPriority: string | undefined): void => {
    preloadHigh = preloadHigh === true || (fetchPriority ?? '').toLowerCase() === 'high';
  };
  $('link[rel~="preload"][as="image"]').each((_, el) => {
    const $el = $(el);
    if (matches([$el.attr('href'), ...srcsetUrls($el.attr('imagesrcset'))])) preloaded($el.attr('fetchpriority'));
  });
  // A Link header's target resolves against the URL of the response, not
  // the document's <base href> (RFC 8288, section 3.2)
  for (const link of linkHeaderLinks(context.headers['link'])) {
    const rel = (link.params['rel'] ?? '').toLowerCase().split(/\s+/);
    if (!rel.includes('preload') || (link.params['as'] ?? '').toLowerCase() !== 'image') continue;
    if (matches([link.target, ...srcsetUrls(link.params['imagesrcset'])], finalUrlOf(context))) {
      preloaded(link.params['fetchpriority']);
    }
  }
  return { inMarkup, preloadHigh };
}

/**
 * Judge the LCP element the render measured, as it was in the page when LCP
 * was reported. The static HTML is read only to say whether its resource
 * was discoverable there.
 */
function judgeMeasured(context: AuditContext): RuleResult | null {
  const { cwv } = context;
  const node = cwv.lcpNode;
  if (cwv.lcp === undefined || !node) return null;

  const label = cwv.lcpElement ? `<${node.tag}> ${cwv.lcpElement}` : `<${node.tag}>`;
  const resourceUrl = cwv.lcpResourceUrl ?? node.currentSrc;
  const measured = {
    measured: true,
    element: cwv.lcpElement ?? null,
    tag: node.tag,
    loading: node.loading ?? null,
    fetchPriority: node.fetchPriority ?? null,
    resourceUrl: resourceUrl ?? null,
  };

  if ((node.loading ?? '').toLowerCase() === 'lazy') {
    return fail(
      'perf-lcp-hints',
      `The LCP element (${label}) has loading="lazy", so the browser waits for layout before fetching it`,
      measured
    );
  }
  if (!resourceUrl) {
    return pass('perf-lcp-hints', `The LCP element is text (${label}); there is no image to prioritise`, measured);
  }
  // An inline image needs no request to be found
  if (resourceUrl.startsWith('data:')) {
    return pass('perf-lcp-hints', `The LCP image (${label}) is inline in the page`, measured);
  }

  const found = findInHtml(context, resourceUrl);
  const details = { ...measured, inInitialHtml: found.inMarkup, preloaded: found.preloadHigh !== null };
  if (!found.inMarkup && found.preloadHigh === null) {
    return warn(
      'perf-lcp-hints',
      `The LCP image ${resourceUrl} (${label}) is not in the initial HTML, so the browser finds it only after a script or stylesheet runs`,
      details
    );
  }
  const high = (node.fetchPriority ?? '').toLowerCase() === 'high' || found.preloadHigh === true;
  if (!high) {
    return warn('perf-lcp-hints', `The LCP image ${resourceUrl} (${label}) has no fetchpriority="high"`, details);
  }
  return pass(
    'perf-lcp-hints',
    `The LCP image ${resourceUrl} (${label}) is in the initial HTML with fetchpriority="high"`,
    details
  );
}

/**
 * Rule: Check LCP optimization hints
 *
 * The Largest Contentful Paint (LCP) image should be found and fetched early
 * (web.dev, "Optimize LCP"):
 * - it is named in the initial HTML, or preloaded with
 *   <link rel="preload" as="image">;
 * - it carries fetchpriority="high";
 * - it is never lazy-loaded.
 *
 * With a render, the LCP element is the one the browser reported. Without
 * one, the rule guesses it from hero and banner markup or the first image.
 */
export const lcpHintsRule = defineRule({
  id: 'perf-lcp-hints',
  name: 'LCP Optimization Hints',
  description: 'Checks that the LCP image is in the initial HTML, not lazy-loaded, and fetched with high priority',
  category: 'perf',
  weight: 10,
  run: (context: AuditContext) => {
    const measured = judgeMeasured(context);
    if (measured) return measured;

    const { $ } = context;
    const analysis = analyzeLcpHints($);

    const details = {
      candidate: analysis.candidate,
      preloadedImages: analysis.preloadedImages.slice(0, 5),
      hasAnyOptimization: analysis.hasAnyLcpOptimization,
    };

    // No LCP candidate identified
    if (!analysis.candidate) {
      // Check if there are any preloaded images (good practice even without detection)
      if (analysis.preloadedImages.length > 0) {
        return pass(
          'perf-lcp-hints',
          `${analysis.preloadedImages.length} image(s) preloaded`,
          details
        );
      }
      return pass('perf-lcp-hints', 'No clear LCP image candidate detected', details);
    }

    const candidate = analysis.candidate;
    const issues: string[] = [];

    // Critical: LCP is lazy loaded
    if (candidate.isLazyLoaded) {
      return fail(
        'perf-lcp-hints',
        `LCP candidate (${candidate.element}) has loading="lazy" - this severely impacts LCP`,
        details
      );
    }

    // Check for optimizations
    if (!candidate.hasPreload && !candidate.hasFetchPriority) {
      issues.push('no preload or fetchpriority');
    } else if (!candidate.hasPreload) {
      issues.push('missing preload');
    } else if (!candidate.hasFetchPriority) {
      issues.push('missing fetchpriority="high"');
    }

    if (issues.length > 0) {
      return warn(
        'perf-lcp-hints',
        `LCP candidate (${candidate.element}) could be optimized: ${issues.join(', ')}`,
        details
      );
    }

    return pass(
      'perf-lcp-hints',
      `LCP candidate (${candidate.element}) is optimized with preload and fetchpriority`,
      details
    );
  },
});
