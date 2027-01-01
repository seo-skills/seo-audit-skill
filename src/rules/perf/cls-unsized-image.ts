import type { AuditContext, LayoutShiftImage } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { readImageSizing } from '../../render/image-sizing.js';
import { CLS_GOOD } from './cls.js';

/**
 * How close an image's load must be to the shift for the image to be its
 * cause. The page lays out again in the first frame after an image's size is
 * known, so the two are normally a frame or two apart; the load event can
 * also fire just after that frame. Generous on both sides for a busy page.
 */
const LOADED_BEFORE_MS = 500;
const LOADED_AFTER_MS = 250;

/**
 * The unsized image whose load most likely caused the shift: placed before
 * the first node that moved, displayed, with nothing holding its box (width
 * and height, a CSS aspect-ratio or a CSS height), and loaded just before the
 * shift. Images come nearest first.
 *
 * @param least - The least an image has to be tall to make the shift, in pixels
 */
export function shiftingImage(images: LayoutShiftImage[], shiftTime: number, least = 0): LayoutShiftImage | undefined {
  return images.find(
    (image) =>
      !image.sized &&
      image.height > 0 &&
      image.height >= least &&
      image.loadedAt >= shiftTime - LOADED_BEFORE_MS &&
      image.loadedAt <= shiftTime + LOADED_AFTER_MS
  );
}

/**
 * Rule: Layout shift from an image without dimensions
 *
 * An image without width and height (or a CSS aspect-ratio) takes no space
 * until it loads, then pushes the content after it down (web.dev, "Optimize
 * Cumulative Layout Shift", https://web.dev/articles/optimize-cls: always
 * include width and height on images). The Layout Instability API names the
 * elements that moved, not the image that grew, so the image itself is
 * rarely among them. This rule looks for an unsized image placed before the
 * moved elements whose load finished just before the largest shift.
 *
 * Only when CLS is not good (0.1 or more, https://web.dev/articles/cls), so
 * it explains `cwv-cls`. Advisory: its worst result is a warning.
 */
export const clsUnsizedImageRule = defineRule({
  id: 'perf-cls-unsized-image',
  name: 'Layout Shift From an Unsized Image',
  description: 'When CLS is high, says whether an image without width and height caused the largest layout shift',
  category: 'perf',
  weight: 3,
  advisory: true,
  requiresRender: true,
  run: (context: AuditContext) => {
    const { cwv } = context;
    const cls = cwv.cls;
    if (cls === undefined) {
      return notMeasured('perf-cls-unsized-image', 'Layout shift was not measured in this render', undefined, 'probe-failed');
    }
    if (cls < CLS_GOOD) {
      return pass('perf-cls-unsized-image', `CLS is ${cls.toFixed(3)}, under 0.1: no shift to explain`, { cls });
    }
    const shift = cwv.clsShift;
    if (!shift) {
      return notMeasured(
        'perf-cls-unsized-image',
        `CLS is ${cls.toFixed(3)}, but this render did not report what moved in the largest shift`,
        { cls },
        'probe-failed'
      );
    }
    if (shift.sources.length === 0) {
      return notMeasured(
        'perf-cls-unsized-image',
        'The elements the largest layout shift moved are no longer in the page',
        { cls, shift },
        'could-not-verify'
      );
    }

    // A shift scores at most how far things moved over the screen's longer side
    // (web.dev, "Cumulative Layout Shift"), which its height never exceeds
    const least = shift.value * (readImageSizing(context.probes?.['imageSizing'])?.screenHeight ?? 0);
    const image = shiftingImage(shift.precedingImages, shift.time, least);
    const details = { cls, shift, ...(image && { image }) };
    const moved = shift.sources[0];
    if (!image) {
      return pass(
        'perf-cls-unsized-image',
        `The largest layout shift (${shift.value.toFixed(3)}, moving ${moved}) did not follow an image without dimensions`,
        details
      );
    }
    return warn(
      'perf-cls-unsized-image',
      `The largest layout shift (${shift.value.toFixed(3)}) came as ${image.element} (${image.src}) loaded without width and height, pushing ${moved}`,
      details
    );
  },
});
