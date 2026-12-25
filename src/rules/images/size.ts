import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { urlServiceFor } from '../../net/url-service.js';
import { rethrowIfAborted } from '../../errors.js';

/**
 * Maximum recommended image size in bytes (200KB)
 */
const MAX_RECOMMENDED_SIZE_BYTES = 200 * 1024;

/** The images `images-broken` asks about too, so no request is added */
const MAX_IMAGES_TO_CHECK = 20;

/**
 * The bytes each image server states for the first images of the page, by
 * URL. Reads the status check images-broken makes, so it adds no request.
 */
export async function statedImageSizes(context: AuditContext): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  await Promise.all(
    context.images.slice(0, MAX_IMAGES_TO_CHECK).map(async ({ src }) => {
      if (!/^https?:/i.test(src)) return;
      try {
        const info = await urlServiceFor(context).status(src);
        if (info.status === 200 && info.contentLength !== null) sizes.set(src, info.contentLength);
      } catch (error) {
        rethrowIfAborted(error, context.signal);
      }
    })
  );
  return sizes;
}

/**
 * Rule: Check image file sizes aren't excessive
 *
 * Reads the size each image's server states (`Content-Length`) for the first
 * 20 images of the page, from the same status check images-broken makes. A
 * name or a width attribute says nothing about bytes: "hero-2x.webp" can be
 * 30 KB. An image whose size is not stated is not counted either way.
 */
export const sizeRule = defineRule({
  id: 'images-size',
  name: 'Image File Size',
  description: 'Checks that image files are at most 200 KB, by the size their server states',
  category: 'images',
  weight: 10,
  run: async (context: AuditContext) => {
    const sources = [...new Set(context.images.map((img) => img.src).filter((src) => /^https?:/i.test(src)))];
    if (sources.length === 0) {
      return pass('images-size', 'No image files on the page', { imageCount: 0 });
    }

    const known = [...(await statedImageSizes(context))].map(([src, bytes]) => ({ src, bytes }));

    const details = {
      totalImages: sources.length,
      measuredImages: known.length,
      maxRecommendedSizeKB: MAX_RECOMMENDED_SIZE_BYTES / 1024,
    };
    const oversized = known.filter((image) => image.bytes > MAX_RECOMMENDED_SIZE_BYTES).sort((a, b) => b.bytes - a.bytes || a.src.localeCompare(b.src));
    if (oversized.length > 0) {
      const [largest] = oversized;
      return warn(
        'images-size',
        `${oversized.length} image file(s) are over 200 KB; the largest is ${Math.round(largest.bytes / 1024)} KB (${largest.src})`,
        {
          ...details,
          oversizedCount: oversized.length,
          images: oversized.slice(0, 10).map(({ src, bytes }) => ({ src, sizeKB: Math.round(bytes / 1024) })),
          suggestion: 'Compress or resize large images, or serve them as WebP or AVIF',
        }
      );
    }
    if (known.length === 0) {
      return notMeasured('images-size', 'No image server stated a file size', details, 'could-not-verify');
    }
    return pass('images-size', `The ${known.length} image file(s) with a stated size are at most 200 KB`, details);
  },
});
