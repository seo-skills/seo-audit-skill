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
  /** Set for `object-fit: cover`: the image fills its box and what is over is cut off */
  fit?: 'cover';
}

/** An image with a place on the page whose file had not come when the page was read: lazy and too far down, mostly */
export interface NotLoadedImage {
  /** The file it will load; absent when a srcset or `<picture>` leaves the choice to the browser */
  src?: string;
  /** The box held for it, CSS pixels; 0 when nothing says how large it will be */
  width: number;
  height: number;
}

/** What the image-sizing probe reports */
export interface ImageSizingResult {
  /** Loaded images that are displayed, at most 500 */
  images: ImageSizingEntry[];
  /**
   * Image files that finished downloading and are not displayed on the
   * page: no box, `display: none` or `visibility: hidden`. A file counts
   * once, and not when another image shows it, unless that one is lazy and
   * far below the screen. Images of 8 px or less on both
   * sides, or 2 px on one (tracking pixels, spacers), are not counted. Undefined in the older result
   * shape, a bare array of displayed images.
   */
  loadedNotShown?: number;
  /** Of those, files that every hidden image asks for with `loading="lazy"`; absent in older results */
  loadedNotShownLazy?: number;
  /**
   * Whole URLs of the first ten of those images, so each matches its row in
   * the network ledger. `data:` images are counted but not listed: their URL
   * is the image itself.
   */
  loadedNotShownSample?: string[];
  /** Images on the page that had not loaded, at most 500; absent in older results */
  notLoaded?: NotLoadedImage[];
  /** How many there were */
  notLoadedCount?: number;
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
 * How far below the screen Chrome loads a lazy image on a fast connection
 * (web.dev, "Browser-level image lazy loading for the web").
 */
const LAZY_DISTANCE_PX = 1250;

/**
 * Reads every loaded <img>. A displayed one is measured against its box; one
 * that downloaded but has no box, or is hidden, is counted as not shown,
 * unless another <img> shows the same file and would have loaded it by itself.
 * An image still to load is neither: nothing was spent. It is listed apart
 * with the box held for it, when it has a place on the page.
 */
export const IMAGE_SIZING_PROBE: RenderProbe = {
  id: 'imageSizing',
  family: 'imageSizing',
  timeoutMs: 5000,
  script: `(() => {
    const images = [];
    const hidden = new Set();
    const hiddenEager = new Set();
    const shown = new Set();
    const copies = new Map();
    const notLoaded = [];
    let notLoadedCount = 0;
    for (const img of Array.from(document.images)) {
      const copy = copies.get(img.src) || 0;
      copies.set(img.src, copy + 1);
      if (img.complete && (!img.naturalWidth || !img.naturalHeight)) continue;
      const box = img.getBoundingClientRect();
      const style = getComputedStyle(img);
      if (!img.naturalWidth || !img.naturalHeight) {
        if (img.getClientRects().length === 0 || style.visibility === 'hidden') continue;
        notLoadedCount++;
        if (notLoaded.length >= 500) continue;
        const chosen = img.srcset || (img.parentElement && img.parentElement.localName === 'picture');
        notLoaded.push({ ...(!chosen && img.src && { src: img.src }), width: Math.round(box.width), height: Math.round(box.height) });
        continue;
      }
      const src = img.currentSrc || img.src;
      if (box.width < 1 || box.height < 1 || style.display === 'none' || style.visibility === 'hidden') {
        if (img.naturalWidth > 2 && img.naturalHeight > 2 && (img.naturalWidth > ${TRACKING_PX} || img.naturalHeight > ${TRACKING_PX})) {
          // One written in the page itself (data:) came with it: nothing was fetched
          if (/^data:/i.test(src)) continue;
          hidden.add(src);
          if (img.loading !== 'lazy') hiddenEager.add(src);
        }
        continue;
      }
      // A lazy copy far below has the file only because the hidden one brought it
      if (img.loading !== 'lazy' || box.top < window.innerHeight + ${LAZY_DISTANCE_PX}) shown.add(src);
      if (images.length >= 500) continue;
      images.push({
        src,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        width: Math.round(box.width),
        height: Math.round(box.height),
        top: Math.round(box.top + window.scrollY),
        ...(copy > 0 && { copy }),
        ...(style.objectFit === 'cover' && { fit: 'cover' }),
      });
    }
    const notShown = [...hidden].filter((src) => !shown.has(src));
    const sample = notShown.slice(0, 10);
    return { images, loadedNotShown: notShown.length, loadedNotShownLazy: notShown.filter((src) => !hiddenEager.has(src)).length, loadedNotShownSample: sample, notLoaded, notLoadedCount, screenHeight: window.innerHeight };
  })()`,
};
