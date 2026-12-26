import type { AuditContext, ImageInfo } from '../../types.js';
import { imageMarkup, listed } from './markup.js';
import { imageSource, srcsetUrls } from '../../crawler/image-source.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { firstLargeAfterH1 } from '../perf/lazy-hero.js';
import { defineRule, pass, warn } from '../define-rule.js';

/**
 * Number of images to consider as "above the fold"
 * These should NOT be lazy loaded
 */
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

/**
 * Rule: Check images below fold use lazy loading
 * Images below the initial viewport should use loading="lazy". One its author
 * marked `loading="eager"` or `fetchpriority="high"`, and one likely to be the
 * LCP image, is never told to be lazy.
 */
export const lazyLoadingRule = defineRule({
  id: 'images-lazy-loading',
  name: 'Image Lazy Loading',
  description: 'Checks that images below the fold use loading="lazy" for better performance',
  category: 'images',
  weight: 10,
  run: (context: AuditContext) => {
    const { images } = context;

    if (images.length === 0) {
      return pass(
        'images-lazy-loading',
        'No images found on page',
        { imageCount: 0 }
      );
    }

    // Assume first few images are above fold and should not be lazy loaded
    const belowFoldImages = images.slice(ABOVE_FOLD_COUNT);

    if (belowFoldImages.length === 0) {
      return pass(
        'images-lazy-loading',
        `Only ${images.length} image(s) found (considered above fold)`,
        {
          totalImages: images.length,
          aboveFoldThreshold: ABOVE_FOLD_COUNT,
        }
      );
    }

    // The header is on the first screen however late it comes in the source
    const markup = imageMarkup(context);
    const lcp = likelyLcp(context);
    const isWanted = (img: ImageInfo) => markup.get(img.src)?.wantedEarly || [img.src, ...(img.loaded ?? [])].some((file) => lcp.has(file));
    const notLazyLoaded = belowFoldImages.filter((img) => !img.isLazyLoaded && !markup.get(img.src)?.inChrome && !isWanted(img));

    if (notLazyLoaded.length > 0) {
      const percentage = ((notLazyLoaded.length / belowFoldImages.length) * 100).toFixed(1);

      return warn(
        'images-lazy-loading',
        `Found ${notLazyLoaded.length} below-fold image(s) not using lazy loading (${percentage}%)`,
        {
          notLazyLoadedCount: notLazyLoaded.length,
          belowFoldCount: belowFoldImages.length,
          totalImages: images.length,
          images: listed(notLazyLoaded.map((img) => ({ src: img.src }))),
          suggestion: 'Set loading="lazy" on images outside the first screen so they load only when scrolled to',
        }
      );
    }

    return pass(
      'images-lazy-loading',
      `All ${belowFoldImages.length} below-fold image(s) use lazy loading, or are needed early`,
      {
        belowFoldCount: belowFoldImages.length,
        totalImages: images.length,
      }
    );
  },
});
