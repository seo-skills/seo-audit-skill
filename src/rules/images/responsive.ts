import type { AuditContext } from '../../types.js';
import { LISTED, WORTH_CHANGING_BYTES, imageMarkup, listed, responsiveTechniques } from './markup.js';
import { imageTarget, pageImages } from '../../site/image-checks.js';
import { imageCheckFor } from './broken.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { agree, counted } from '../count.js';

/** Written size, in CSS pixels, from which one file no longer suits every screen */
const LARGE_PX = 300;

/** File size from which an image that states no size is a photo or a screenshot, not an icon */
const LARGE_FILE_BYTES = 100 * 1024;

/** A size attribute in pixels; `100%` and `auto` say nothing about pixels */
function pixels(value: string | undefined): number | null {
  const match = value?.trim().match(/^(\d+)(?:px)?$/i);
  return match ? Number(match[1]) : null;
}

/**
 * Rule: Check for responsive image usage
 *
 * Warns when a large raster image has neither srcset nor a <picture>. Large
 * is 300px or more in either written dimension. An image that writes no size
 * is judged by its file: 100 KB or more is large. One whose file the run knows
 * to be under 8 KB is left out whatever it writes: a logo of 7 KB has nothing
 * to save on a smaller screen. When no size is known the
 * rule does not call the image fine; it says it could not tell.
 */
export const responsiveRule = defineRule({
  id: 'images-responsive',
  name: 'Responsive Images',
  description: 'Checks that images use srcset or picture elements for responsive design',
  category: 'images',
  weight: 10,
  run: async (context: AuditContext) => {
    const { images, $ } = context;

    if (images.length === 0) {
      return pass(
        'images-responsive',
        'No images found on page',
        { imageCount: 0 }
      );
    }

    const { pictures: pictureElements, withSrcset: imagesWithSrcset, withSizes: imagesWithSizes } = responsiveTechniques(context);

    // Count source elements within picture
    const sourceElements = $('picture source').length;

    // Calculate responsive score
    const totalResponsive = pictureElements + imagesWithSrcset;
    const nonResponsiveImages: Array<{
      src: string;
      width?: string;
      height?: string;
      sizeKB?: number;
    }> = [];

    // A vector image needs no second size, and an image with no size in the
    // header or menu is a logo or an icon
    const markup = imageMarkup(context);
    const unsized: string[] = [];
    // Read, never asked for: without the run's check the written size decides alone
    const known = context.imageCheck && pageImages(context.imageCheck, images).stated;
    let light = 0;
    for (const img of images) {
      const written = markup.get(img.src);
      if (/\.svg(?:$|[?#&])|^data:/i.test(img.src) || written?.responsive) continue;
      const width = pixels(img.width);
      const height = pixels(img.height);
      if ((width ?? 0) >= LARGE_PX || (height ?? 0) >= LARGE_PX) {
        const bytes = known?.get(imageTarget(img.src) ?? img.src);
        if (bytes !== undefined && bytes > 0 && bytes < WORTH_CHANGING_BYTES) light++;
        else nonResponsiveImages.push({ src: img.src, width: img.width, height: img.height });
      } else if (width === null && height === null && !written?.inChrome && !unsized.includes(img.src)) {
        unsized.push(img.src);
      }
    }
    let unknown = 0;
    let stated: ReadonlyMap<string, number> = new Map();
    if (unsized.length > 0) {
      ({ stated } = pageImages(await imageCheckFor(context), context.images));
      for (const src of unsized) {
        const bytes = stated.get(imageTarget(src) ?? src);
        if (bytes === undefined) unknown++;
        else if (bytes >= LARGE_FILE_BYTES) nonResponsiveImages.push({ src, sizeKB: Math.round(bytes / 1024) });
      }
    }

    if (nonResponsiveImages.length === 0 && unknown > 0) {
      return notMeasured(
        'images-responsive',
        `${counted(unknown, 'image')} without srcset ${agree(unknown, 'writes', 'write')} no width or height, and ${agree(unknown, 'its', 'their')} file size is not known, so whether ${agree(unknown, 'it needs', 'they need')} one could not be told`,
        {
          totalImages: images.length,
          unknownSizeCount: unknown,
          pictureElements,
          imagesWithSrcset,
          images: unsized.filter((src) => stated.get(imageTarget(src) ?? src) === undefined).slice(0, LISTED).map((src) => ({ src })),
        },
        'could-not-verify'
      );
    }

    // If all images are small or responsive, pass
    if (nonResponsiveImages.length === 0) {
      return pass(
        'images-responsive',
        `Good responsive image usage (${counted(pictureElements, 'picture element')}, ${counted(imagesWithSrcset, 'srcset attribute')})`,
        {
          totalImages: images.length,
          pictureElements,
          imagesWithSrcset,
          imagesWithSizes,
          sourceElements,
          ...(light > 0 && { tooLightToMatter: light }),
        }
      );
    }

    // Some images could be responsive
    const percentage = ((nonResponsiveImages.length / images.length) * 100).toFixed(1);

    if (totalResponsive === 0) {
      return warn(
        'images-responsive',
        `No responsive image techniques detected (${percentage}% of images could benefit)`,
        {
          nonResponsiveCount: nonResponsiveImages.length,
          totalImages: images.length,
          pictureElements: 0,
          imagesWithSrcset: 0,
          images: listed(nonResponsiveImages),
          suggestion: 'Use srcset attribute or picture element to serve appropriately sized images for different screen sizes',
        }
      );
    }

    return warn(
      'images-responsive',
      `Found ${counted(nonResponsiveImages.length, 'image')} not using responsive techniques (${percentage}%)`,
      {
        nonResponsiveCount: nonResponsiveImages.length,
        totalImages: images.length,
        pictureElements,
        imagesWithSrcset,
        imagesWithSizes,
        images: listed(nonResponsiveImages),
        suggestion: 'Consider adding srcset or picture element for larger images to improve performance on various devices',
      }
    );
  },
});
