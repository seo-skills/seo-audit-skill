import type { AuditContext } from '../../types.js';
import { imageMarkup, listed } from './markup.js';
import { defineRule, pass, warn } from '../define-rule.js';

/**
 * Rule: Check images have width and height attributes
 * Missing dimensions can cause Cumulative Layout Shift (CLS) issues. An image
 * whose place CSS holds moves nothing: its own `style`, or a rule of the
 * page's `<style>` blocks, that positions it or gives it both sizes, or one
 * and an `aspect-ratio`. Class names of the Tailwind kind that say the same
 * (`size-6`, `absolute inset-0`, `h-full w-full` in a box of known height)
 * count too and are counted apart, for their stylesheet is not read. An image
 * only such a stylesheet sizes, under names that do not say so, is reported.
 */
export const dimensionsRule = defineRule({
  id: 'images-dimensions',
  name: 'Image Dimensions',
  description: 'Checks that images have width and height attributes to prevent layout shift (CLS)',
  category: 'images',
  weight: 15,
  run: (context: AuditContext) => {
    const { images } = context;

    if (images.length === 0) {
      return pass(
        'images-dimensions',
        'No images found on page',
        { imageCount: 0 }
      );
    }

    const missingDimensions: Array<{
      src: string;
      hasWidth: boolean;
      hasHeight: boolean;
    }> = [];

    const markup = imageMarkup(context);
    let heldByClassNames = 0;
    for (const img of images) {
      const held = markup.get(img.src)?.held;
      if (held === 'class') heldByClassNames++;
      if (held) continue;
      const hasWidth = !!img.width && img.width.trim() !== '';
      const hasHeight = !!img.height && img.height.trim() !== '';

      if (!hasWidth || !hasHeight) {
        missingDimensions.push({
          src: img.src,
          hasWidth,
          hasHeight,
        });
      }
    }

    if (missingDimensions.length > 0) {
      const percentage = ((missingDimensions.length / images.length) * 100).toFixed(1);

      // Categorize the issues
      const missingBoth = missingDimensions.filter((d) => !d.hasWidth && !d.hasHeight);
      const missingWidth = missingDimensions.filter((d) => !d.hasWidth && d.hasHeight);
      const missingHeight = missingDimensions.filter((d) => d.hasWidth && !d.hasHeight);

      return warn(
        'images-dimensions',
        `Found ${missingDimensions.length} image(s) missing width and/or height attributes (${percentage}% of images)`,
        {
          issueCount: missingDimensions.length,
          totalImages: images.length,
          missingBothCount: missingBoth.length,
          missingWidthOnlyCount: missingWidth.length,
          missingHeightOnlyCount: missingHeight.length,
          ...(heldByClassNames > 0 && { heldByClassNames }),
          images: listed(missingDimensions),
          suggestion:
            'Add explicit width and height attributes to images to prevent Cumulative Layout Shift (CLS). External stylesheets are not read: an image one of them gives a fixed size does not move and needs nothing',
        }
      );
    }

    return pass(
      'images-dimensions',
      `All ${images.length} image(s) have width and height attributes, or a style that holds their place${
        heldByClassNames > 0 ? ` (${heldByClassNames} by class name alone: the stylesheet is not read)` : ''
      }`,
      { totalImages: images.length, ...(heldByClassNames > 0 && { heldByClassNames }) }
    );
  },
});
