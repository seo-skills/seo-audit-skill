import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { preloadedLazyImage } from './lcp-hints.js';
import { isUnrenderedScriptShell } from '../../pages/script-shell.js';
import { lazyHeroInHtml } from './lazy-hero.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { agree, counted } from '../count.js';
import { SMALL_PX } from '../images/first-screen.js';
import { readImageSizing } from '../../render/image-sizing.js';

/**
 * Number of images considered "above the fold"
 * These should NOT use lazy loading
 */
const ABOVE_FOLD_COUNT = 3;

/**
 * The lazy images a render drew on the first screen, or undefined when it
 * measured no positions. One it did not list had not loaded or is hidden: the
 * browser itself judged it far from the screen. An image in a closed menu can
 * share its file with one the page shows, so each is matched to its own copy.
 * `small` are those drawn as an icon or an avatar, no side over {@link SMALL_PX}.
 */
function onFirstScreen(context: AuditContext, lazy: AuditContext['images']): { drawn: AuditContext['images']; small: AuditContext['images'] } | undefined {
  const sizing = readImageSizing(context.probes?.['imageSizing']);
  const screen = sizing?.screenHeight;
  if (!sizing || !screen) return undefined;
  const key = (file: string, copy: number): string => `${copy} ${file}`;
  const above = new Map(
    sizing.images.filter(({ top }) => top !== undefined && top < screen).map((box) => [key(box.src, box.copy ?? 0), box] as const)
  );
  const boxOf = (img: AuditContext['images'][number]) => {
    const copy = context.images.slice(0, context.images.indexOf(img)).filter(({ src }) => src === img.src).length;
    return [img.src, ...(img.loaded ?? [])].map((file) => above.get(key(file, copy))).find((box) => box !== undefined);
  };
  const drawn = lazy.filter((img) => boxOf(img) !== undefined);
  const small = drawn.filter((img) => {
    const box = boxOf(img)!;
    return box.width <= SMALL_PX && box.height <= SMALL_PX;
  });
  return { drawn, small };
}

/** Whether the page's head asks for an image before its scripts and styles are read */
function isPreloaded(context: AuditContext, src: string): boolean {
  const base = baseUrlOf(context);
  const fileOf = (url: string): string => (URL.canParse(url, base) ? new URL(url, base).href : url);
  return context.$('link[rel~="preload" i][as="image" i][href]').toArray().some((el) => fileOf(el.attribs['href']!) === fileOf(src));
}

/**
 * Rule: Detect lazy loading on above-fold images
 *
 * Lazy loading above-fold images delays their loading and hurts LCP
 * (web.dev, "Optimize LCP": never lazy-load the LCP image).
 * The first 3 images (assumed above-fold) should:
 * - NOT have loading="lazy"
 * - Optionally have fetchpriority="high" for the hero image
 *
 * With a render, the hero is the LCP element the browser reported: it fails
 * when lazy wherever it is in the source, and a lazy first image that is not
 * the LCP element warns instead of failing, unless the render measured where
 * it is drawn and that is below the first screen (a page whose only images
 * are in its footer) or it is drawn as small as an avatar. Without one, an image that is both
 * lazy and fetchpriority="high" fails, and a lazy image the HTML itself places
 * on the first screen (the first large one after the H1, or a full-width one
 * at the very top) warns; other lazy images among the first three are not
 * measured, because the source does not say where they are drawn.
 *
 * perf-lcp-hints leaves a lazy LCP image to this rule, so it is charged once.
 */
export const lazyAboveFoldRule = defineRule({
  id: 'perf-lazy-above-fold',
  name: 'Lazy Loading Above Fold',
  description: 'Detects lazy loading on above-fold images that should load immediately',
  category: 'perf',
  weight: 15,
  run: (context: AuditContext) => {
    const { images } = context;

    // The LCP element the render reported, as it was in the page
    const lcpNode = context.cwv.lcp !== undefined ? context.cwv.lcpNode : undefined;

    // No images on page (with a render, a script may still have inserted a
    // lazy LCP image, so the measured check below runs)
    if (images.length === 0 && !lcpNode) {
      const none = { aboveFoldImages: [], totalImages: 0 };
      if (isUnrenderedScriptShell(context)) {
        return notMeasured(
          'perf-lazy-above-fold',
          'The HTML shows next to nothing before its scripts run; whether they add images takes a browser render to see',
          none,
          'needs-render'
        );
      }
      return pass('perf-lazy-above-fold', 'No images found on page', none);
    }

    // Use context.images with isLazyLoaded property
    const aboveFoldImages = images.slice(0, ABOVE_FOLD_COUNT);
    const lazyAboveFold = aboveFoldImages.filter((img) => img.isLazyLoaded);
    const firstImageLazy = aboveFoldImages[0]?.isLazyLoaded ?? false;

    const details = {
      aboveFoldImages: aboveFoldImages.map((img) => ({
        src: img.src,
        isLazy: img.isLazyLoaded,
      })),
      lazyAboveFoldCount: lazyAboveFold.length,
      firstImageLazy,
      totalImages: images.length,
      aboveFoldThreshold: ABOVE_FOLD_COUNT,
    };

    // With a render, the hero is the LCP element the browser reported, not
    // the first image in the source: a lazy LCP image fails wherever it sits,
    // and a lazy first image that is not the LCP only warns
    if (lcpNode) {
      const lcpLabel = context.cwv.lcpElement ?? `<${lcpNode.tag}>`;
      const measured = { ...details, lcpElement: lcpLabel, lcpLoading: lcpNode.loading ?? null, measured: true };
      if ((lcpNode.loading ?? '').toLowerCase() === 'lazy') {
        return fail(
          'perf-lazy-above-fold',
          `The LCP element (${lcpLabel}) has loading="lazy" - this delays LCP`,
          measured
        );
      }
      const screen = onFirstScreen(context, lazyAboveFold);
      const drawnAbove = screen?.drawn;
      if (lazyAboveFold.length > 0 && drawnAbove?.length === 0) {
        return pass(
          'perf-lazy-above-fold',
          `The LCP element (${lcpLabel}) loads without lazy loading, and the lazy images among the first ${ABOVE_FOLD_COUNT} are not on the first screen`,
          { ...measured, lazyOnFirstScreen: 0 }
        );
      }
      // An avatar that comes a moment later delays neither the LCP nor what the visitor came for
      if (screen && screen.small.length > 0 && screen.small.length === screen.drawn.length) {
        const { length } = screen.small;
        return notMeasured(
          'perf-lazy-above-fold',
          `The LCP element (${lcpLabel}) loads without lazy loading; the ${counted(length, 'lazy image')} on the first screen ${agree(length, 'is', 'are')} drawn at ${SMALL_PX}px or less, too small to matter`,
          { ...measured, lazyOnFirstScreen: length, smallLazyImages: screen.small.map((img) => img.src) },
          'not-applicable'
        );
      }
      if (lazyAboveFold.length > 0) {
        // Where the render measured positions, only the images it drew there count, and no icon or avatar
        const lazy = screen ? screen.drawn.filter((img) => !screen.small.includes(img)) : lazyAboveFold;
        return warn(
          'perf-lazy-above-fold',
          `${lazy.length} of the first ${ABOVE_FOLD_COUNT} images ${agree(lazy.length, 'has', 'have')} loading="lazy"${drawnAbove ? ` and ${agree(lazy.length, 'is', 'are')} drawn on the first screen` : ''} (the LCP element, ${lcpLabel}, does not)`,
          drawnAbove
            ? { ...measured, lazyAboveFoldCount: lazy.length, lazyOnFirstScreen: lazy.length, lazyImages: lazy.map((img) => img.src) }
            : measured
        );
      }
      return pass('perf-lazy-above-fold', `The LCP element (${lcpLabel}) and the first images load without lazy loading`, measured);
    }

    // The page contradicts itself: the image it calls most important waits for layout
    const contradiction = context
      .$('img[loading="lazy" i][fetchpriority="high" i]')
      .toArray()
      .map((el) => el.attribs['src'] ?? '');
    if (contradiction.length > 0) {
      return fail(
        'perf-lazy-above-fold',
        `${counted(contradiction.length, 'image')} ${agree(contradiction.length, 'has', 'have')} both fetchpriority="high" and loading="lazy"; the lazy loading delays an image the page marks as important`,
        { ...details, contradiction: contradiction.slice(0, 5) }
      );
    }

    // An image preloaded and lazy at once is perf-lcp-hints' finding
    const found = preloadedLazyImage(context) === null ? lazyHeroInHtml(context) : null;
    // A preload fetches it at once, whatever the image says
    const hero = found && isPreloaded(context, found.src) ? null : found;
    if (hero) {
      return warn(
        'perf-lazy-above-fold',
        `The image ${hero.src} ${hero.where} and has loading="lazy", so the browser waits for layout before fetching it, a delay visitors see where it is on their first screen`,
        { ...details, lazyHero: hero.src }
      );
    }

    // Early in the source is not the same as on the first screen: a lazy
    // image there can be a closed menu's icon or a logo further down
    if (lazyAboveFold.length > 0) {
      return notMeasured(
        'perf-lazy-above-fold',
        `${lazyAboveFold.length} of the first ${ABOVE_FOLD_COUNT} images have loading="lazy"; only a browser render can say whether they are on the first screen`,
        details,
        context.cwv.lcp === undefined ? 'needs-render' : 'probe-failed'
      );
    }

    // All good
    const message =
      aboveFoldImages.length < ABOVE_FOLD_COUNT
        ? `${counted(aboveFoldImages.length, 'image')} correctly without lazy loading`
        : `First ${ABOVE_FOLD_COUNT} images correctly without lazy loading`;

    return pass('perf-lazy-above-fold', message, details);
  },
});
