import type { AuditContext } from '../../types.js';
import { imageFormat } from '../../crawler/image-proxy.js';
import { inTemplate } from '../../crawler/image-source.js';
import { MODERN_FORMATS, imageMarkup, listed } from './markup.js';
import { defineRule, pass, warn } from '../define-rule.js';

/**
 * Legacy image formats that should be converted
 */
const LEGACY_FORMATS = ['jpg', 'jpeg', 'png', 'gif', 'bmp'];

/**
 * Rule: Check for modern image format usage
 * Warns if only legacy formats (jpg/png) are used instead of WebP/AVIF
 *
 * The format judged is that of the files browsers load. A JPEG that is only
 * the fallback of a `<picture>` with a WebP or AVIF source, and a PNG an image
 * service converts (`/format:webp/a.png`, `/_next/image?url=a.png`), are not
 * old formats.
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

    const markup = imageMarkup(context);
    for (const img of images) {
      // Of the files screens load, an old one decides
      const formats = (img.loaded ?? [img.src]).map(imageFormat);
      const format = markup.get(img.src)?.modernSource
        ? (formats.find((name) => MODERN_FORMATS.includes(name)) ?? 'webp')
        : (formats.find((name) => LEGACY_FORMATS.includes(name)) ?? formats[0]!);
      if (format) {
        formatStats[format] = (formatStats[format] || 0) + 1;

        if (LEGACY_FORMATS.includes(format)) {
          legacyImages.push({ src: img.src, format });
        } else if (MODERN_FORMATS.includes(format)) {
          modernImages.push({ src: img.src, format });
        }
      }
    }

    // Calculate modern format adoption
    const totalWithFormat = legacyImages.length + modernImages.length;
    const modernPercentage = totalWithFormat > 0
      ? ((modernImages.length / totalWithFormat) * 100).toFixed(1)
      : '0';

    // If no modern formats and has legacy formats, warn
    if (modernImages.length === 0 && legacyImages.length > 0 && sourcesWithModernFormats === 0) {
      return warn(
        'images-modern-format',
        `No modern image formats detected (0% WebP/AVIF usage)`,
        {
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
        `Partial modern format adoption (${modernPercentage}% WebP/AVIF)`,
        {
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

    return pass(
      'images-modern-format',
      `Good modern format usage (${modernPercentage}% WebP/AVIF/SVG)`,
      {
        modernImageCount: modernImages.length,
        totalImages: images.length,
        pictureElements,
        formatBreakdown: formatStats,
      }
    );
  },
});
