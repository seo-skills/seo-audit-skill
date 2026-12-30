import type { Element } from 'domhandler';
import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { linkHeaderLinks } from '../../pages/indexability.js';
import { isUnrenderedScriptShell } from '../../pages/script-shell.js';
import { lazyHeroInHtml } from './lazy-hero.js';
import { imageSource, srcsetUrls } from '../../crawler/image-source.js';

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
 * Where the initial HTML names the LCP resource: in an image, picture source
 * or video poster the parser sees, or in an image preload, in the HTML or in
 * the HTTP `Link` header that came with it. A resource named in none of them
 * is found only once a script or a stylesheet runs.
 * (web.dev, "Optimize LCP": the LCP resource should be discoverable from the
 * HTML source.)
 */
function findInHtml(context: AuditContext, resourceUrl: string): { inMarkup: boolean; inCss: boolean; standsFor?: string; preloadHigh: boolean | null } {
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
  // The file a script puts in this one's place, when it is a lazy loader's placeholder
  let standsFor: string | undefined;
  $('img, picture source, video[poster], input[type="image"]').each((_, el) => {
    const $el = $(el);
    if (matches([$el.attr('src'), $el.attr('poster'), ...srcsetUrls($el.attr('srcset'))])) {
      inMarkup = true;
      const source = el.name === 'img' ? imageSource($, el as Element) : null;
      if (source?.lazy) standsFor = source.url;
      return false;
    }
    return undefined;
  });

  // A browser's preload scanner reads no CSS: such an image is found late all the same
  const inCss = !inMarkup && [...$('style').toArray().map((el) => $(el).text()), ...$('[style*="url(" i]').toArray().map((el) => (el as Element).attribs['style'] ?? '')].some((css) =>
    matches([...css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]+))\s*\)/gi)].map((match) => match[1] ?? match[2] ?? match[3]))
  );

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
  return { inMarkup, inCss, ...(standsFor !== undefined && { standsFor }), preloadHigh };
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

  // perf-lazy-above-fold fails a lazy LCP image; what is left to judge here is
  // whether the browser can find the image at all
  const lazy = (node.loading ?? '').toLowerCase() === 'lazy';
  const leftToLazyRule = (): RuleResult =>
    notMeasured(
      'perf-lcp-hints',
      `The LCP image (${label}) has loading="lazy", which perf-lazy-above-fold reports; priority hints matter once that is removed`,
      measured,
      'not-applicable'
    );
  if (lazy && (!resourceUrl || resourceUrl.startsWith('data:'))) return leftToLazyRule();
  if (!resourceUrl) {
    return pass('perf-lcp-hints', `The LCP element is text (${label}); there is no image to prioritise`, measured);
  }
  // An inline image needs no request to be found
  if (resourceUrl.startsWith('data:')) {
    return pass('perf-lcp-hints', `The LCP image (${label}) is inline in the page`, measured);
  }

  const found = findInHtml(context, resourceUrl);
  const details = { ...measured, inInitialHtml: found.inMarkup, ...(found.inCss && { inInitialCss: true }), ...(found.standsFor && { placeholderFor: found.standsFor }), preloaded: found.preloadHigh !== null };
  if (!found.inMarkup && found.preloadHigh === null) {
    return warn(
      'perf-lcp-hints',
      found.inCss
        ? `The LCP image ${resourceUrl} (${label}) is in the initial HTML only as a CSS background, which the browser finds late; preload it`
        : `The LCP image ${resourceUrl} (${label}) is not in the initial HTML, so the browser finds it only after a script or stylesheet runs`,
      details
    );
  }
  if (lazy) return leftToLazyRule();
  // Only an <img> takes the attribute itself. A background, a video's poster
  // and an SVG's image get their priority from a preload alone
  const onElement = node.tag === 'img';
  const high = (onElement && (node.fetchPriority ?? '').toLowerCase() === 'high') || found.preloadHigh === true;
  if (!high && !onElement) {
    return warn(
      'perf-lcp-hints',
      `The LCP image ${resourceUrl} (${label}) ${found.preloadHigh === null ? 'is not preloaded' : 'is preloaded without high priority'}; this element takes no fetchpriority, so use <link rel="preload" as="image" fetchpriority="high">`,
      details
    );
  }
  if (!high && found.standsFor) {
    return warn(
      'perf-lcp-hints',
      `The LCP image ${resourceUrl} (${label}) is a placeholder: a script loads the file itself, ${found.standsFor}, only later. Put that file in src or srcset, with fetchpriority="high"`,
      details
    );
  }
  if (!high) {
    return warn('perf-lcp-hints', `The LCP image ${resourceUrl} (${label}) has no fetchpriority="high"`, details);
  }
  return pass(
    'perf-lcp-hints',
    onElement
      ? `The LCP image ${resourceUrl} (${label}) is in the initial HTML with fetchpriority="high"`
      : `The LCP image ${resourceUrl} (${label}) is preloaded with fetchpriority="high"`,
    details
  );
}

/**
 * An image the page preloads at high priority and draws only lazily, or null.
 * An image that carries both hints itself is perf-lazy-above-fold's finding.
 */
export function preloadedLazyImage(context: AuditContext): string | null {
  const { $ } = context;
  const base = baseUrlOf(context);
  const preloads = new Set(
    $('link[rel~="preload" i][as="image" i][fetchpriority="high" i]')
      .toArray()
      .flatMap((el) => [el.attribs['href'], ...srcsetUrls(el.attribs['imagesrcset'])])
      .map((url) => (url ? absolute(url, base) : null))
  );
  const shown = (selector: string) =>
    ($(selector).toArray() as Element[])
      .flatMap((el) => [el.attribs['src'], ...srcsetUrls(el.attribs['srcset'])])
      .map((url) => (url ? absolute(url, base) : null))
      .filter((url) => url !== null && preloads.has(url));
  // The same file may be drawn twice, once at the top and once lazily below
  const eager = new Set(shown('img:not([loading="lazy" i]), img[fetchpriority="high" i], picture source'));
  return shown('img[loading="lazy" i]').find((url) => !eager.has(url)) ?? null;
}

/**
 * Rule: Check LCP optimization hints
 *
 * The Largest Contentful Paint (LCP) image should be found and fetched early
 * (web.dev, "Optimize LCP"):
 * - it is named in the initial HTML, or preloaded with
 *   <link rel="preload" as="image">;
 * - it carries fetchpriority="high", or its preload does: the only way for a
 *   CSS background or a video's poster, whose element takes no fetchpriority;
 * - it is never lazy-loaded.
 *
 * The LCP element is the one the browser reported. Without a render, only a
 * page that contradicts itself fails: it preloads an image at high priority
 * and also marks it loading="lazy". Otherwise the rule is not measured: the first image or a
 * "hero" class is often a logo or an icon, and the LCP element is often text.
 * A page without an image passes, unless its HTML is a shell scripts fill.
 *
 * A lazy LCP image is charged once, by perf-lazy-above-fold; this rule points
 * to it.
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

    // Which element is the LCP depends on layout, so the source alone cannot
    // name it; it can only say that there is no image to be one
    const { $ } = context;
    if ($('img, video[poster], input[type="image"], [style*="url("]').length === 0) {
      if (isUnrenderedScriptShell(context)) {
        return notMeasured(
          'perf-lcp-hints',
          'The HTML shows next to nothing before its scripts run; whether they add an image that is the LCP element takes a browser render to see',
          { measured: false },
          'needs-render'
        );
      }
      return pass('perf-lcp-hints', 'The page has no image that could be the LCP element', { measured: false });
    }
    const lazy = preloadedLazyImage(context);
    if (lazy) {
      return fail(
        'perf-lcp-hints',
        `The page preloads ${lazy} at high priority and also marks that image loading="lazy", so it is fetched early but drawn only after layout`,
        { measured: false, resourceUrl: lazy }
      );
    }
    const hero = lazyHeroInHtml(context);
    return notMeasured(
      'perf-lcp-hints',
      hero
        ? `The image ${hero.src} ${hero.where} and has loading="lazy", which perf-lazy-above-fold reports. Only a browser render can name the LCP element`
        : 'Only a browser render can name the LCP element, and none measured it on this page',
      { measured: false },
      context.cwv.lcp === undefined ? 'needs-render' : 'probe-failed'
    );
  },
});
