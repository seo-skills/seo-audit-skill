import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { HEAVY_BYTES, pageImageTargets, pageImages } from '../../site/image-checks.js';
import { imageCheckFor } from './broken.js';

/**
 * Rule: Check image file sizes aren't excessive
 *
 * Reads the size each image's server states (`Content-Length`), from the
 * run's one status check of every image (see `site/image-checks.ts`), so it
 * adds no request. The file judged is `src`, unless it is over the limit and
 * its `srcset` or `<picture>` gives every common screen another one: then it is
 * the largest of those, whose size the check asked for. A name or a width attribute says nothing about bytes:
 * "hero-2x.webp" can be 30 KB. An image whose size is not stated is not
 * counted either way; a page with images past the check's budget does not
 * pass.
 */
export const sizeRule = defineRule({
  id: 'images-size',
  name: 'Image File Size',
  description: 'Checks that image files are at most 200 KB, by the size their server states',
  category: 'images',
  weight: 10,
  run: async (context: AuditContext) => {
    const sources = pageImageTargets(context.images);
    if (sources.length === 0) {
      return pass('images-size', 'No image files on the page', { imageCount: 0 });
    }

    const page = pageImages(await imageCheckFor(context), context.images);
    const notChecked = page.notChecked + page.sizeNotChecked;
    const known = [...page.sizes].map(([src, bytes]) => ({ src, bytes }));

    const details = {
      totalImages: sources.length,
      measuredImages: known.length,
      notCheckedCount: notChecked,
      ...(known.length > 0 && {
        largestBytes: Math.max(...known.map((image) => image.bytes)),
        statedBytes: known.reduce((sum, image) => sum + image.bytes, 0),
      }),
      maxRecommendedSizeKB: HEAVY_BYTES / 1024,
    };
    const oversized = known.filter((image) => image.bytes > HEAVY_BYTES).sort((a, b) => b.bytes - a.bytes || a.src.localeCompare(b.src));
    if (oversized.length > 0) {
      const [largest] = oversized;
      return warn(
        'images-size',
        `${oversized.length} image file(s) are over 200 KB; the largest is ${Math.round(largest.bytes / 1024)} KB (${largest.src})${notChecked > 0 ? `; ${notChecked} more were not checked (request budget)` : ''}`,
        {
          ...details,
          oversizedCount: oversized.length,
          images: oversized.slice(0, 10).map(({ src, bytes }) => ({ src, sizeKB: Math.round(bytes / 1024) })),
          suggestion: 'Compress or resize large images, or serve them as WebP or AVIF',
        }
      );
    }
    if (notChecked > 0) {
      return notMeasured(
        'images-size',
        `${notChecked} of ${page.total} image(s) were not checked (request budget); the ${known.length} with a stated size are at most 200 KB`,
        details,
        'could-not-verify'
      );
    }
    if (known.length === 0) {
      return notMeasured('images-size', 'No image server stated a file size', details, 'could-not-verify');
    }
    return pass('images-size', `The ${known.length} image file(s) with a stated size are at most 200 KB`, details);
  },
});
