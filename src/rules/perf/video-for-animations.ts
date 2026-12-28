import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';
import { imageFormat, originalImage } from '../../crawler/image-proxy.js';

/**
 * Maximum number of GIF URLs to include in details
 */
const MAX_URLS_IN_DETAILS = 5;

const GIF = /\.gif(\?|$)/i;

/**
 * Whether an image service was given a GIF: `/_next/image?url=%2Fa.gif`. One
 * whose address asks for another format sends that.
 */
const isServedGif = (src: string): boolean =>
  !GIF.test(src) && GIF.test(originalImage(src)) && ['gif', 'auto'].includes(imageFormat(src));

/**
 * Rule: Check if page uses GIF images (should use video or WebP)
 *
 * Animated GIFs are significantly larger than modern alternatives.
 * A 10-second GIF can easily be 5-10MB, while an equivalent MP4 video
 * is often under 500KB. WebP animations also offer much better compression.
 * Consider using <video> with MP4/WebM or animated WebP/AVIF instead.
 *
 * An image service hides the GIF's name in its own address. Next.js sends an
 * animated source on in its own format and converts a still one (Next.js docs,
 * "Image Component"), and which it is the address does not say.
 */
export const videoForAnimationsRule = defineRule({
  id: 'perf-video-for-animations',
  name: 'Video for Animations',
  description: 'Checks if page uses GIF images that should be replaced with video or WebP',
  category: 'perf',
  weight: 4,
  run: (context: AuditContext) => {
    const { $, images } = context;
    const gifUrls: string[] = [];
    let servedCount = 0;

    // Check images from context (already extracted by the auditor)
    for (const image of images) {
      if (!image.src) continue;
      const served = isServedGif(image.src);
      if (served) servedCount++;
      if (served || GIF.test(image.src)) gifUrls.push(image.src);
    }

    // Also check <source> elements and any images not captured in context.images
    $('source[type="image/gif"]').each((_, el) => {
      const srcset = $(el).attr('srcset') || $(el).attr('src') || '';
      if (srcset && !gifUrls.includes(srcset)) {
        gifUrls.push(srcset);
      }
    });

    // Check for CSS background GIFs in inline styles
    $('[style*=".gif"]').each((_, el) => {
      const style = $(el).attr('style') || '';
      const matches = style.match(/url\s*\(\s*['"]?([^'")]+\.gif[^'")]*)/gi) || [];
      for (const match of matches) {
        const urlMatch = match.match(/url\s*\(\s*['"]?([^'")\s]+)/i);
        if (urlMatch && urlMatch[1] && !gifUrls.includes(urlMatch[1])) {
          gifUrls.push(urlMatch[1]);
        }
      }
    });

    const gifCount = gifUrls.length;

    const details: Record<string, unknown> = {
      gifCount,
      gifUrls: gifUrls.slice(0, MAX_URLS_IN_DETAILS),
      ...(servedCount > 0 && { throughImageService: servedCount }),
    };

    if (gifCount > 0) {
      const truncatedNote = gifCount > MAX_URLS_IN_DETAILS
        ? ` (showing first ${MAX_URLS_IN_DETAILS})`
        : '';
      const servedNote =
        servedCount > 0
          ? `. ${servedCount} ${agree(servedCount, 'goes', 'go')} through an image service, which sends an animated GIF on as it is and may convert a still one: likely animated, not certainly`
          : '';
      return warn(
        'perf-video-for-animations',
        `Found ${counted(gifCount, 'GIF image')}${truncatedNote}; whether a GIF is animated was not checked. An animated one is much smaller as <video> (MP4/WebM) or animated WebP/AVIF, a still one as PNG or WebP${servedNote}`,
        details
      );
    }

    return pass(
      'perf-video-for-animations',
      'No GIF images found — page uses appropriate media formats',
      details
    );
  },
});
