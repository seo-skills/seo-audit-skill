import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { urlServiceFor } from '../../net/url-service.js';
import { readImageSizing, type ImageSizingEntry, type NotLoadedImage } from '../../render/image-sizing.js';
import { ALWAYS_CHECKED, imageTarget } from '../../site/image-checks.js';
import { readImageHeader } from '../social/image-header.js';
import { agree, counted } from '../count.js';

const ID = 'images-oversized-delivery';
/** Judged at a 2x screen: an image sharp on a high-density display is not waste */
const PIXEL_RATIO = 2;
/** Below this an image's waste is not worth a line */
const FLAG_BYTES = 4 * 1024;
/** Total waste that fails the page */
const FAIL_BYTES = 200 * 1024;
const LISTED = 10;
/** Enough of a file for the pixel size in its header, as for a share image */
const HEADER_BYTES = 64 * 1024;

interface Oversized {
  url: string;
  natural: string;
  displayed: string;
  bytes: number;
  wasteBytes: number;
}

interface MeasuredImage extends ImageSizingEntry {
  /** A JPEG read from its header, which may say elsewhere that it is shown on its side */
  mayBeTurned?: boolean;
  /** The file's size, when the request for its header said it */
  bytes?: number;
}

/**
 * The pixels an image needs to be sharp in its box. Under `object-fit: cover`
 * it is scaled until both sides are filled and the rest is cut off, so it needs
 * its own proportions at that scale, which is more than the box holds.
 */
function pixelsNeeded(image: MeasuredImage): number {
  const { width, height, naturalWidth, naturalHeight, fit, mayBeTurned } = image;
  if (mayBeTurned) {
    const upright = { ...image, mayBeTurned: false };
    return Math.max(pixelsNeeded(upright), pixelsNeeded({ ...upright, naturalWidth: naturalHeight, naturalHeight: naturalWidth }));
  }
  const box = width * height * PIXEL_RATIO * PIXEL_RATIO;
  if (fit !== 'cover') return box;
  const scale = Math.max((width * PIXEL_RATIO) / naturalWidth, (height * PIXEL_RATIO) / naturalHeight);
  return naturalWidth * naturalHeight * scale * scale;
}

const kib = (bytes: number) => `${Math.round(bytes / 1024)} KiB`;

/** An image's size in bytes: from the render's own record, else one HEAD per run */
async function imageBytes(context: AuditContext, url: string): Promise<number | null> {
  const asset = context.assets?.find((a) => a.url === url);
  const length = asset?.headers?.['content-length'];
  if (length !== undefined && /^\d+$/.test(length.trim())) return Number(length);
  if (!/^https?:/i.test(url)) return null;
  const urls = urlServiceFor(context);
  let info = await urls.status(url);
  // The link cache keeps no size. The run's image check asks this same HEAD, so it is shared
  if (info.cached) info = await urls.get(url, { method: 'HEAD' });
  return info.status === 0 ? null : info.contentLength;
}

type FileHeader = Pick<MeasuredImage, 'naturalWidth' | 'naturalHeight' | 'mayBeTurned' | 'bytes'>;

/** An image's pixel size, and its size in bytes, from the first bytes of its file; null when it did not come or its header does not say */
async function headerOf(context: AuditContext, src: string): Promise<FileHeader | null> {
  const info = await urlServiceFor(context).get(src, { method: 'GET', needBytes: HEADER_BYTES });
  if (info.status !== 200 && info.status !== 206) return null;
  const { format, width, height } = readImageHeader(info.bytes);
  if (!width || !height) return null;
  // A file that ends before what was asked for came whole
  const whole = info.bytes !== undefined && info.bytes.length < HEADER_BYTES ? info.bytes.length : undefined;
  const bytes = info.contentLength ?? whole;
  return { naturalWidth: width, naturalHeight: height, ...(format === 'jpeg' && { mayBeTurned: true }), ...(bytes !== undefined && { bytes }) };
}

/**
 * An image the render had not loaded, in the box its attributes or CSS hold
 * for it. With `height: auto` or `width: auto` one side follows the file's
 * proportions once it is there, so the image is given the pixels that fill the
 * box on both sides, as under `object-fit: cover`: never fewer than it needs.
 */
function inHeldBox({ src, width, height }: Required<NotLoadedImage>, { naturalWidth, naturalHeight, mayBeTurned, bytes }: FileHeader): MeasuredImage {
  return { src, naturalWidth, naturalHeight, width, height, fit: 'cover', ...(mayBeTurned && { mayBeTurned }), ...(bytes !== undefined && { bytes }) };
}

/**
 * Rule: images are not served much larger than they are shown
 *
 * A 2000 px photo shown in a 200 px box downloads a hundred times the pixels
 * the page needs. Each image resource is judged by the largest box it is shown
 * in, at a 2x pixel ratio; the estimated waste is the share of its bytes
 * holding more detail than the screen shows. The part `object-fit: cover` cuts
 * off is not counted: the image needs its height or width to fill the box.
 *
 * A lazy image further down has not loaded when the page is read. An audit of
 * one page reads the size of the first {@link ALWAYS_CHECKED} such files from
 * their first 64 KB, one request each. A crawl makes none of these requests: it
 * would be several a page for a check that is not scored. Whatever was not
 * judged is counted in the message.
 */
export const oversizedDeliveryRule = defineRule({
  id: ID,
  name: 'Images Sized For Display',
  description: 'Compares each image with the size it is displayed at and estimates the bytes wasted',
  category: 'images',
  weight: 5,
  advisory: true,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const sizing = readImageSizing(context.probes?.['imageSizing']);
    if (!sizing) {
      return notMeasured(ID, 'The render did not report image sizes', undefined, 'probe-failed');
    }
    const entries: MeasuredImage[] = [...sizing.images];
    const { notLoaded = [], notLoadedCount = 0 } = sizing;
    const placed = notLoaded.filter(({ src, width, height }) => src && imageTarget(src) && width >= 1 && height >= 1) as Array<Required<NotLoadedImage>>;
    // The same file elsewhere on the page has said its size already
    const known = new Map(entries.map((entry) => [entry.src, entry]));
    const unknown = [...new Set(placed.map(({ src }) => src))].filter((src) => !known.has(src));
    const asked = context.site ? [] : unknown.slice(0, ALWAYS_CHECKED);
    const headers = new Map(await Promise.all(asked.map(async (src) => [src, await headerOf(context, src)] as const)));
    let judgedLater = 0;
    for (const image of placed) {
      const pixels = known.get(image.src) ?? headers.get(image.src);
      if (!pixels) continue;
      judgedLater++;
      entries.push(inHeldBox(image, pixels));
    }
    const notJudged = notLoadedCount - judgedLater;
    if (entries.length === 0 && notJudged > 0) {
      return notMeasured(ID, `None of the ${counted(notJudged, 'image')} on this page had loaded when it was read`, { notLoadedCount, notLoadedNotJudged: notJudged }, 'could-not-verify');
    }
    if (entries.length === 0) {
      return notMeasured(ID, 'No displayed images on this page', undefined, 'not-applicable');
    }

    // One resource can be shown several times; the largest box decides
    const byUrl = new Map<string, MeasuredImage>();
    for (const entry of entries) {
      const known = byUrl.get(entry.src);
      if (!known || pixelsNeeded(entry) > pixelsNeeded(known)) byUrl.set(entry.src, entry);
    }

    const oversized: Oversized[] = [];
    let unknownSize = 0;
    for (const entry of byUrl.values()) {
      const needed = pixelsNeeded(entry);
      const natural = entry.naturalWidth * entry.naturalHeight;
      if (natural <= needed) continue;
      const bytes = entry.bytes ?? (await imageBytes(context, entry.src));
      if (bytes === null) {
        unknownSize++;
        continue;
      }
      const wasteBytes = Math.round(bytes * (1 - needed / natural));
      if (wasteBytes > FLAG_BYTES) {
        oversized.push({
          url: entry.src,
          natural: `${entry.naturalWidth}×${entry.naturalHeight}`,
          displayed: `${entry.width}×${entry.height}`,
          bytes,
          wasteBytes,
        });
      }
    }

    oversized.sort((a, b) => b.wasteBytes - a.wasteBytes);
    const total = oversized.reduce((sum, image) => sum + image.wasteBytes, 0);
    const details = {
      imagesChecked: byUrl.size,
      ...(notLoadedCount > 0 && { notLoadedCount, notLoadedNotJudged: notJudged }),
      ...(unknownSize > 0 && { sizeUnknown: unknownSize }),
      ...(oversized.length > 0 && { oversizedCount: oversized.length, totalWasteBytes: total, oversized: oversized.slice(0, LISTED) }),
    };
    const unjudgedNote =
      (unknownSize > 0 ? `; ${counted(unknownSize, 'image')} ${agree(unknownSize, 'has', 'have')} more pixels than the page needs, but the server did not say how large the ${agree(unknownSize, 'file is', 'files are')}` : '') +
      (notJudged > 0 ? `; ${counted(notJudged, 'image')} had not loaded when the page was read and ${agree(notJudged, 'was', 'were')} not judged` : '');
    if (oversized.length === 0) {
      const judged = byUrl.size - unknownSize;
      if (judged === 0) return notMeasured(ID, `No image could be judged${unjudgedNote}`, details, 'could-not-verify');
      return pass(ID, `${counted(judged, 'image')} ${agree(judged, 'is', 'are')} served at about the size ${agree(judged, 'it is', 'they are')} shown${unjudgedNote}`, details);
    }
    const message = `${counted(oversized.length, 'image')} ${agree(oversized.length, 'is', 'are')} larger than ${agree(oversized.length, 'it is', 'they are')} shown, wasting about ${kib(total)}${unjudgedNote}`;
    const withFix = {
      ...details,
      recommendation: 'Serve each image at most twice its displayed size, with srcset for the sizes the layout uses.',
    };
    return total > FAIL_BYTES ? fail(ID, message, withFix) : warn(ID, message, withFix);
  },
});
