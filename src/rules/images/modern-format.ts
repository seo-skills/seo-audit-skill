import type { AuditContext } from '../../types.js';
import { imageFormat } from '../../crawler/image-proxy.js';
import { inTemplate } from '../../crawler/image-source.js';
import { MODERN_FORMATS, WORTH_CHANGING_BYTES, imageMarkup, listed } from './markup.js';
import { imageTarget } from '../../site/image-checks.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';

/**
 * Legacy image formats that should be converted
 */
const LEGACY_FORMATS = ['jpg', 'jpeg', 'png', 'gif', 'bmp'];
const UNKNOWN = 'unknown';
/** Other image formats an address or a server can name, neither old nor modern here */
const OTHER_FORMATS = ['ico', 'tif', 'tiff', 'heic', 'heif', 'jxl', 'jfif', 'apng'];
/** What an old format's file too small to matter is counted under */
const SMALL = 'small';

/**
 * Image services that may convert a file for browsers that take WebP or AVIF
 * and keep the name of the upload in the address: HubSpot's
 * (`/hs-fs/hubfs/logo.png?width=150`) and Shopify's (`/cdn/shop/files/a.jpg`,
 * `cdn.shopify.com/s/files/…`), which "automatically detects which image
 * formats are supported by the client" (Shopify, "image_url").
 */
const CHOOSES_FORMAT = /\/hs-fs\/hubfs\/|\/cdn\/shop\/|\/\/cdn\.shopify\.com\/s\/files\//i;

/** The format a server's answer gives, "webp" of "image/webp; charset=…", or null */
const servedFormat = (contentType: string | null | undefined): string | null => /^\s*image\/(?:x-)?([a-z0-9]+)/i.exec(contentType ?? '')?.[1]?.toLowerCase() ?? null;

/**
 * Rule: Check for modern image format usage
 * Warns if only legacy formats (jpg/png) are used instead of WebP/AVIF
 *
 * The format judged is that of the files browsers load. A JPEG that is only
 * the fallback of a `<picture>` with a WebP or AVIF source, and a PNG an image
 * service converts (`/format:webp/a.png`, `/_next/image?url=a.png`), are not
 * old formats.
 *
 * Where the run's image check has the server's answer, a WebP or AVIF it was
 * sent under another name counts as one, an address without an extension has
 * the format the server states, and a file under 8 KB is not worth converting. A service that may convert for
 * the browser leaves an old format in the address open: such an image is counted
 * as not known, unless its server answered with an old format, and a page with
 * nothing worse is not measured.
 */
export const modernFormatRule = defineRule({
  id: 'images-modern-format',
  name: 'Modern Image Formats',
  description: 'Checks that modern image formats like WebP or AVIF are used for better compression',
  category: 'images',
  weight: 10,
  run: (context: AuditContext) => {
    const { images, $ } = context;

    if (images.length === 0) {
      return pass(
        'images-modern-format',
        'No images found on page',
        { imageCount: 0 }
      );
    }

    // Check for picture elements with source elements (which often provide modern formats)
    const pictureElements = $('picture').toArray().filter((el) => !inTemplate(el)).length;
    const sourcesWithModernFormats = $('picture source[type*="webp" i], picture source[type*="avif" i]').length;

    // Analyze image formats
    const formatStats: Record<string, number> = {};
    const legacyImages: Array<{ src: string; format: string }> = [];
    const modernImages: Array<{ src: string; format: string }> = [];

    /** Images whose address names an old format their service may not send */
    const unknown: string[] = [];
    let smallLegacy = 0;
    const answers = context.imageCheck?.results;
    /** Hosts whose every answer to an address with an old format's name was a modern one: the rest, not asked, is not known */
    const converts = new Map<string, boolean>();
    for (const [target, answer] of answers ?? []) {
      const served = answer.verdict === 'ok' ? servedFormat(answer.contentType) : null;
      if (!served || !URL.canParse(target) || !LEGACY_FORMATS.includes(imageFormat(target))) continue;
      const { host } = new URL(target);
      converts.set(host, (converts.get(host) ?? true) && MODERN_FORMATS.includes(served));
    }
    const mayConvert = (file: string): boolean => CHOOSES_FORMAT.test(file) || (URL.canParse(file) && converts.get(new URL(file).host) === true);
    const formatOf = (file: string): string => {
      const named = imageFormat(file);
      if (MODERN_FORMATS.includes(named) || OTHER_FORMATS.includes(named)) return named;
      const target = imageTarget(file);
      const answer = target ? answers?.get(target) : undefined;
      const answered = answer?.verdict === 'ok';
      const served = answered ? servedFormat(answer.contentType) : null;
      if (served && MODERN_FORMATS.includes(served)) return served;
      const format = LEGACY_FORMATS.includes(named) ? (mayConvert(file) ? (served ?? UNKNOWN) : named) : (served ?? UNKNOWN);
      const size = answered ? answer.contentLength : null;
      return LEGACY_FORMATS.includes(format) && size !== null && size > 0 && size < WORTH_CHANGING_BYTES ? SMALL : format;
    };

    const markup = imageMarkup(context);
    for (const img of images) {
      // Of the files screens load, an old one decides
      const formats = (img.loaded ?? [img.src]).map(formatOf);
      const format = markup.get(img.src)?.modernSource
        ? (formats.find((name) => MODERN_FORMATS.includes(name)) ?? 'webp')
        : (formats.find((name) => LEGACY_FORMATS.includes(name)) ?? formats.find((name) => name === UNKNOWN) ?? formats[0]!);
      if (format) {
        formatStats[format] = (formatStats[format] || 0) + 1;

        if (LEGACY_FORMATS.includes(format)) {
          legacyImages.push({ src: img.src, format });
        } else if (MODERN_FORMATS.includes(format)) {
          modernImages.push({ src: img.src, format });
        } else if (format === SMALL) {
          smallLegacy++;
        } else if (format === UNKNOWN) {
          unknown.push(img.src);
        }
      }
    }

    // Calculate modern format adoption
    const totalWithFormat = legacyImages.length + modernImages.length;
    const modernPercentage = totalWithFormat > 0
      ? ((modernImages.length / totalWithFormat) * 100).toFixed(1)
      : '0';

    const notKnown = unknown.length > 0 ? `; ${unknown.length} more of a format not known from the address` : '';
    const tallied = {
      ...(unknown.length > 0 && { unknownFormatCount: unknown.length }),
      // Old formats in files under 8 KB, which a conversion would not help
      ...(smallLegacy > 0 && { smallLegacyCount: smallLegacy }),
    };

    // If no modern formats and has legacy formats, warn
    if (modernImages.length === 0 && legacyImages.length > 0 && sourcesWithModernFormats === 0) {
      return warn(
        'images-modern-format',
        `No modern image formats detected (0% WebP/AVIF usage)${notKnown}`,
        {
          ...tallied,
          legacyImageCount: legacyImages.length,
          modernImageCount: 0,
          pictureElements,
          formatBreakdown: formatStats,
          legacyImages: listed(legacyImages),
          suggestion: 'Convert images to WebP or AVIF format for 25-50% smaller file sizes',
        }
      );
    }

    // Partial adoption - some modern, some legacy
    if (legacyImages.length > 0 && (modernImages.length > 0 || sourcesWithModernFormats > 0)) {
      return warn(
        'images-modern-format',
        `Partial modern format adoption (${modernPercentage}% WebP/AVIF${formatStats['svg'] ? '/SVG' : ''})${notKnown}`,
        {
          ...tallied,
          legacyImageCount: legacyImages.length,
          modernImageCount: modernImages.length,
          pictureElements,
          pictureSourcesWithModernFormats: sourcesWithModernFormats,
          formatBreakdown: formatStats,
          legacyImages: listed(legacyImages),
          suggestion: 'Consider converting remaining legacy images to WebP or AVIF',
        }
      );
    }

    if (unknown.length > 0) {
      return notMeasured(
        'images-modern-format',
        `The format of ${unknown.length} of ${counted(images.length, 'image')} is not known from the address: ${
          unknown.every(mayConvert)
            ? `${agree(unknown.length, 'its', 'their')} image service may convert ${agree(unknown.length, 'it', 'them')} for the browser, and no server's answer says`
            : `${agree(unknown.length, 'it has', 'they have')} no extension${unknown.some(mayConvert) ? ', or an image service that may convert them for the browser' : ''}, and no server's answer says`
        }`,
        { ...tallied, modernImageCount: modernImages.length, totalImages: images.length, pictureElements, formatBreakdown: formatStats, images: listed(unknown.map((src) => ({ src }))) },
        'could-not-verify'
      );
    }

    return pass(
      'images-modern-format',
      totalWithFormat > 0
        ? `Good modern format usage (${modernPercentage}% WebP/AVIF/SVG${smallLegacy > 0 ? `, beside ${counted(smallLegacy, 'file')} of an old format too small to matter` : ''})`
        : smallLegacy > 0
          ? `No image worth converting: ${counted(smallLegacy, 'file')} of an old format, each under 8 KB`
          : 'No image is of an old format',
      {
        ...tallied,
        modernImageCount: modernImages.length,
        totalImages: images.length,
        pictureElements,
        formatBreakdown: formatStats,
      }
    );
  },
});
