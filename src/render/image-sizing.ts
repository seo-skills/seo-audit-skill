import type { RenderProbe } from './probe.js';

/** One rendered image: its natural pixels and the box it is shown in */
export interface ImageSizingEntry {
  /** `currentSrc`: the resource the browser chose, srcset included */
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  /** Displayed box, CSS pixels */
  width: number;
  height: number;
  /** From the top of the page to the box, CSS pixels; absent in older results */
  top?: number;
  /** How many `<img>` with the same `src` come before this one in the page; absent when none do */
  copy?: number;
}

/** What the image-sizing probe reports */
export interface ImageSizingResult {
  /** Loaded images that are displayed, at most 500 */
  images: ImageSizingEntry[];
  /**
   * Images that finished downloading and are not displayed: no box,
   * `display: none` or `visibility: hidden`. Images of 8 px or less on both
   * sides, or 2 px on one (tracking pixels, spacers), are not counted. Undefined in the older result
   * shape, a bare array of displayed images.
   */
  loadedNotShown?: number;
  /**
   * Whole URLs of the first ten of those images, so each matches its row in
   * the network ledger. `data:` images are counted but not listed: their URL
   * is the image itself.
   */
  loadedNotShownSample?: string[];
  /** Height of the screen the page was laid out on, CSS pixels; absent in older results */
  screenHeight?: number;
}

/** The probe's result, or undefined when the render did not report one */
export function readImageSizing(value: unknown): ImageSizingResult | undefined {
  if (Array.isArray(value)) return { images: value as ImageSizingEntry[] };
  if (value && typeof value === 'object' && Array.isArray((value as ImageSizingResult).images)) return value as ImageSizingResult;
  return undefined;
}

/**
 * A hidden image no larger than this on either side was fetched to be counted,
 * not seen: a statistics pixel. Most are 1x1; WordPress.com's `g.gif` is 6x5.
 */
const TRACKING_PX = 8;

/**
 * Reads every loaded <img>. A displayed one is measured against its box; one
 * that downloaded but has no box, or is hidden, is counted as not shown.
 * Images not loaded yet (naturalWidth 0) are neither: nothing was spent.
 */
export const IMAGE_SIZING_PROBE: RenderProbe = {
  id: 'imageSizing',
  family: 'imageSizing',
  timeoutMs: 5000,
  script: `(() => {
    const images = [];
    const notShown = [];
    let loadedNotShown = 0;
    const copies = new Map();
    for (const img of Array.from(document.images)) {
      const copy = copies.get(img.src) || 0;
      copies.set(img.src, copy + 1);
      if (!img.naturalWidth || !img.naturalHeight) continue;
      const box = img.getBoundingClientRect();
      const style = getComputedStyle(img);
      if (box.width < 1 || box.height < 1 || style.display === 'none' || style.visibility === 'hidden') {
        if (img.naturalWidth > 2 && img.naturalHeight > 2 && (img.naturalWidth > ${TRACKING_PX} || img.naturalHeight > ${TRACKING_PX})) {
          loadedNotShown++;
          const src = img.currentSrc || img.src;
          if (notShown.length < 10 && !/^data:/i.test(src)) notShown.push(src);
        }
        continue;
      }
      if (images.length >= 500) continue;
      images.push({
        src: img.currentSrc || img.src,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        width: Math.round(box.width),
        height: Math.round(box.height),
        top: Math.round(box.top + window.scrollY),
        ...(copy > 0 && { copy }),
      });
    }
    return { images, loadedNotShown, loadedNotShownSample: notShown, screenHeight: window.innerHeight };
  })()`,
};
