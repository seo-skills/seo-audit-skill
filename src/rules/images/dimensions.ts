import type { AuditContext } from '../../types.js';
import { classNamesOf, isSizeAttribute } from './css-box.js';
import { imageMarkup, listed } from './markup.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { counted, every } from '../count.js';

const ID = 'images-dimensions';

/** An attribute that says how many pixels; a height in percent is a share of a parent, which may have none */
const isPixels = (size: string | undefined): boolean => isSizeAttribute(size) && !size!.includes('%');

/**
 * Rule: Check images have width and height attributes
 * Missing dimensions can cause Cumulative Layout Shift (CLS) issues. An image
 * whose place CSS holds moves nothing: its own `style`, or a rule of the
 * page's `<style>` blocks, that positions it or gives it both sizes, or one
 * and an `aspect-ratio`, or a parent whose padding in percent makes its place, or a box of known size that cuts off what is larger. Class names of Tailwind CSS and Bootstrap that say
 * the same (`size-6`, `absolute inset-0`, `h-full w-full` in a box of known
 * height) count too, as does a box named for its aspect ratio
 * (`aspect-ratio-box`); they are counted apart, for their stylesheet is not read.
 * It has to hold on every screen the image is shown on; an image no screen
 * shows moves nothing. One only another stylesheet sizes, under names that do
 * not say so, is reported.
 */
export const dimensionsRule = defineRule({
  id: ID,
  name: 'Image Dimensions',
  description: 'Checks that images have width and height attributes to prevent layout shift (CLS)',
  category: 'images',
  weight: 15,
  run: (context: AuditContext) => {
    const { images } = context;

    if (images.length === 0) {
      return pass(ID, 'No images found on page', { imageCount: 0 });
    }

    const missingDimensions: Array<{
      src: string;
      hasWidth: boolean;
      hasHeight: boolean;
      /** The side nothing says the length of, the attributes and the CSS read alike */
      missing: 'width' | 'height' | 'width and height';
      /** `height="100%"`: written, and no length before the parent has one */
      heightInPercent?: true;
    }> = [];

    const markup = imageMarkup(context);
    let heldByClassNames = 0;
    let neverShown = 0;
    /** Of an address the page uses more than once, each `<img>` is judged by its own tag */
    const met = new Map<string, number>();
    for (const img of images) {
      const use = met.get(img.src) ?? 0;
      met.set(img.src, use + 1);
      const uses = markup.get(img.src);
      const place = uses?.places[use] ?? uses;
      if (place?.held === 'class') heldByClassNames++;
      if (place?.held === 'never shown') neverShown++;
      if (place?.held) continue;
      const hasWidth = isSizeAttribute(img.width);
      const hasHeight = isPixels(img.height);
      const sides = place?.missing ?? { width: !hasWidth, height: !hasHeight };
      if (!sides.width && !sides.height) continue;
      missingDimensions.push({ src: img.src, hasWidth, hasHeight, missing: sides.width && sides.height ? 'width and height' : sides.width ? 'width' : 'height', ...(sides.height && isSizeAttribute(img.height) && !hasHeight && { heightInPercent: true as const }) });
    }
    const tallied = {
      ...(heldByClassNames > 0 && { heldByClassNames, classNamesOf: classNamesOf(context.$) }),
      ...(neverShown > 0 && { neverShown }),
    };

    if (missingDimensions.length > 0) {
      const percentage = ((missingDimensions.length / images.length) * 100).toFixed(1);
      const only = (side: 'width' | 'height') => missingDimensions.every(({ missing }) => missing === side);
      const inPercent = missingDimensions.every(({ heightInPercent }) => heightInPercent);
      const lacking = only('width') ? 'a width' : only('height') ? (inPercent ? 'a height in pixels (it is written in percent)' : 'a height') : 'a width, a height or both';

      return warn(ID, `Found ${counted(missingDimensions.length, 'image')} missing ${lacking} (${percentage}% of images)`, {
        issueCount: missingDimensions.length,
        totalImages: images.length,
        missingBothCount: missingDimensions.filter((d) => !d.hasWidth && !d.hasHeight).length,
        missingWidthOnlyCount: missingDimensions.filter((d) => !d.hasWidth && d.hasHeight).length,
        missingHeightOnlyCount: missingDimensions.filter((d) => d.hasWidth && !d.hasHeight).length,
        ...tallied,
        images: listed(missingDimensions),
        suggestion: `${
          only('width')
            ? 'Add the missing width attribute, in the proportions of the file. The height is known, so nothing below moves: only the image and what stands beside it on the line do'
            : 'Add explicit width and height attributes to images to prevent Cumulative Layout Shift (CLS)'
        }. External stylesheets are not read: an image one of them gives a fixed size does not move and needs nothing`,
      });
    }

    return pass(
      ID,
      `${every(images.length, 'image')} ${images.length === 1 ? 'has width and height attributes, or a style that holds its' : 'have width and height attributes, or a style that holds their'} place${
        heldByClassNames > 0 ? ` (${heldByClassNames} by class name alone, as ${classNamesOf(context.$)} defines it: the stylesheet is not read)` : ''
      }`,
      { totalImages: images.length, ...tallied }
    );
  },
});
