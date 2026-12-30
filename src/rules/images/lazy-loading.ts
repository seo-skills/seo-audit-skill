import type { AuditContext, ImageInfo } from '../../types.js';
import type { Element } from 'domhandler';
import { imageFormat } from '../../crawler/image-proxy.js';
import { imageMarkup, listed } from './markup.js';
import { LAZY_SRCSET, imageSource, srcsetUrls } from '../../crawler/image-source.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { firstLargeAfterH1 } from '../perf/lazy-hero.js';
import { readImageSizing } from '../../render/image-sizing.js';
import { drawnSize } from './css-box.js';
import { isFooter, readFirstScreen, type Size } from './first-screen.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted, every } from '../count.js';

/** The first images of the source, never told to be lazy wherever they seem to be */
const ABOVE_FOLD_COUNT = 3;

/**
 * Images likely to be the largest thing on the first screen, wherever they
 * come in the source: the one a render measured, one the page preloads
 * at high priority, and the first large image right after the H1. Loading
 * them late delays the page. A plain preload says nothing: React writes one
 * for every image that is not lazy.
 */
function likelyLcp(context: AuditContext): Set<string> {
  const { $, cwv } = context;
  const hero = firstLargeAfterH1($);
  const preloads = $('link[rel~="preload" i][as="image" i][fetchpriority="high" i]').toArray();
  const addresses = [
    cwv?.lcpResourceUrl,
    cwv?.lcpNode?.currentSrc,
    ...preloads.flatMap((el) => [el.attribs['href'], ...srcsetUrls(el.attribs['imagesrcset'])]),
    hero ? imageSource($, hero)?.url : undefined,
  ];
  const found = new Set<string>();
  for (const address of addresses) {
    if (!address) continue;
    try {
      found.add(new URL(address, baseUrlOf(context)).href);
    } catch {
      // Names no file
    }
  }
  return found;
}

/** An image drawn no larger than this, a flag or an icon, is a small file: waiting with it saves little */
const LITTLE_PX = 64;
/** A spinner, "loader.gif": shown while something loads, wherever that is */
const SPINNER = /(?:^|\/)(?:pre)?(?:loading|loader|spinner)[-_\d]*\.(?:gif|svg)(?:[?#]|$)/i;
/** lazysizes loads the file of `data-srcset` when the image comes near, whatever `src` shows until then */
const isLazysizes = ({ attribs }: Element): boolean => /(?:^|\s)lazyload(?:$|\s)/.test(attribs['class'] ?? '') && LAZY_SRCSET.some((name) => name in attribs);

/** A side of 0 is a box a script opens, or one a `min-width` fills: it does not say how large the image is */
const opened = ({ width, height }: Size): Size => (width === 0 || height === 0 ? { width: null, height: null } : { width, height });

/** What an image nothing says the size of counts as when the list is put in order */
const TYPICAL_AREA = 600 * 400;

const isLittle = ({ width, height }: Size): boolean => (width !== null || height !== null) && Math.max(width ?? 0, height ?? 0) <= LITTLE_PX;
const areaOf = ({ width, height }: Size): number => (width === null && height === null ? TYPICAL_AREA : (width ?? height!) * (height ?? width!));

/** `width="1" height="1"` on an SVG: WordPress could not read its size and writes this, whatever it is drawn at */
const isSizeUnread = ({ attribs }: Element): boolean => attribs['width'] === '1' && attribs['height'] === '1' && imageFormat(attribs['src'] ?? '') === 'svg';

/** Largest box a render drew each file in, and the place nearest to the top; null when it measured no positions */
function measuredBoxes(context: AuditContext): { screen: number; of: (img: ImageInfo) => (Size & { top: number }) | null } | null {
  const sizing = readImageSizing(context.probes?.['imageSizing']);
  if (!sizing?.screenHeight) return null;
  const boxes = new Map<string, Size & { top: number }>();
  for (const { src, width, height, top } of sizing.images) {
    if (top === undefined) continue;
    const seen = boxes.get(src);
    const larger = seen && areaOf(seen) > width * height ? seen : { width, height };
    boxes.set(src, { width: larger.width, height: larger.height, top: Math.min(top, seen?.top ?? top) });
  }
  return {
    screen: sizing.screenHeight,
    of: (img) => [img.src, ...(img.loaded ?? [])].map((file) => boxes.get(file)).find((box) => box !== undefined) ?? null,
  };
}

/**
 * Rule: Check images below fold use lazy loading
 * Images below the initial viewport should use loading="lazy". A render says
 * where each one is; without it the HTML does (`first-screen.ts`), and an
 * image that may be on the first screen of a laptop or a phone is not named.
 * One its author marked `loading="eager"` or `fetchpriority="high"`, one
 * likely to be the LCP image, a spinner, and the first three are never told to
 * be lazy; one of those three in a footer that a full screen comes before is.
 * The list starts with the largest: small ones are named, and counted apart,
 * for there is little to gain from them.
 */
export const lazyLoadingRule = defineRule({
  id: 'images-lazy-loading',
  name: 'Image Lazy Loading',
  description: 'Checks that images below the fold use loading="lazy" for better performance',
  category: 'images',
  weight: 10,
  run: (context: AuditContext) => {
    const { $, images } = context;

    if (images.length === 0) {
      return pass(
        'images-lazy-loading',
        'No images found on page',
        { imageCount: 0 }
      );
    }

    const markup = imageMarkup(context);
    const tagsOf = (img: ImageInfo) => markup.get(img.src)?.tags ?? [];
    const allTags = (img: ImageInfo, test: (tag: Element) => boolean) => tagsOf(img).length > 0 && tagsOf(img).every(test);
    const { images: likely, isFull } = readFirstScreen($);
    // Below a full screen, wherever they come in the source
    const inFooter = new Set(isFull ? images.filter((img) => allTags(img, (tag) => $(tag).parents().toArray().some(isFooter))) : []);

    if (images.length <= ABOVE_FOLD_COUNT && inFooter.size === 0) {
      return pass(
        'images-lazy-loading',
        `Only ${counted(images.length, 'image')} found (considered above fold)`,
        {
          totalImages: images.length,
          aboveFoldThreshold: ABOVE_FOLD_COUNT,
        }
      );
    }

    const measured = measuredBoxes(context);
    // Shown twice, it is loaded for the place that comes first
    const isOnFirstScreen = (img: ImageInfo): boolean => {
      const box = measured?.of(img);
      return box ? box.top < measured!.screen : tagsOf(img).some((tag) => likely.has(tag));
    };
    const later = images.filter((img, at) => at >= ABOVE_FOLD_COUNT || inFooter.has(img));
    const belowFoldImages = later.filter((img) => !isOnFirstScreen(img));

    // The header is on the first screen however late it comes in the source
    const lcp = likelyLcp(context);
    const isWanted = (img: ImageInfo) => markup.get(img.src)?.wantedEarly || [img.src, ...(img.loaded ?? [])].some((file) => lcp.has(file));
    const couldWait = (img: ImageInfo) => !img.isLazyLoaded && !SPINNER.test(img.src) && !allTags(img, isLazysizes) && !markup.get(img.src)?.inChrome && !isWanted(img);
    // Not named, and said: an estimate can take a small icon further down for one on the first screen
    const leftOut = later.filter((img) => couldWait(img) && isOnFirstScreen(img)).length;
    const left = { ...(leftOut > 0 && { likelyOnFirstScreenCount: leftOut }) };
    const notLazyLoaded = belowFoldImages
      .filter(couldWait)
      .map((img) => {
        const sizes = tagsOf(img).map((tag) => opened(drawnSize($, tag, 'laptop', isSizeUnread(tag) ? () => undefined : undefined)));
        return { src: img.src, size: measured?.of(img) ?? sizes.sort((a, b) => areaOf(b) - areaOf(a))[0] ?? { width: null, height: null } };
      })
      .sort((a, b) => Number(isLittle(a.size)) - Number(isLittle(b.size)) || areaOf(b.size) - areaOf(a.size));

    if (notLazyLoaded.length > 0) {
      const percentage = ((notLazyLoaded.length / belowFoldImages.length) * 100).toFixed(1);
      const little = notLazyLoaded.filter(({ size }) => isLittle(size)).length;

      return warn(
        'images-lazy-loading',
        `Found ${counted(notLazyLoaded.length, 'below-fold image')} not using lazy loading (${percentage}%)${
          little > 0 ? `; ${little} of them at most ${LITTLE_PX} px large, with little to gain` : ''
        }`,
        {
          notLazyLoadedCount: notLazyLoaded.length,
          belowFoldCount: belowFoldImages.length,
          totalImages: images.length,
          ...(little > 0 && { littleToGainCount: little }),
          ...left,
          positions: measured ? 'measured' : 'estimated',
          images: listed(notLazyLoaded.map(({ src, size: { width, height } }) => ({ src, ...(width !== null && height !== null && { drawn: `${Math.round(width)}×${Math.round(height)}` }) }))),
          suggestion: `Set loading="lazy" on images outside the first screen so they load only when scrolled to, the largest first; never on the main image${
            measured ? '' : '. Where each image is was estimated from the HTML: --render measures it'
          }`,
        }
      );
    }

    return pass(
      'images-lazy-loading',
      belowFoldImages.length === 0
        ? `${images.length === 1 ? 'The 1 image is not' : `None of the ${images.length} images is`} clearly below the first screen`
        : `${every(belowFoldImages.length, 'below-fold image')} ${agree(belowFoldImages.length, 'uses', 'use')} lazy loading, or ${agree(belowFoldImages.length, 'is', 'are')} needed early`,
      {
        belowFoldCount: belowFoldImages.length,
        totalImages: images.length,
        ...left,
      }
    );
  },
});
