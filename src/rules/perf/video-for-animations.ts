import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';
import { imageFormat, originalImage } from '../../crawler/image-proxy.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { LAZY_SRC, isTinyCopy } from '../../crawler/image-source.js';

/**
 * Maximum number of GIF URLs to include in details
 */
const MAX_URLS_IN_DETAILS = 5;

const GIF = /\.gif(\?|$)/i;

/** A blurred copy a few pixels wide, shown until the file is there: `…/globe.gif/m/10x10` */
const isStandIn = (src: string): boolean => isTinyCopy(src) || /\/m\/\d{1,2}x\d{1,2}(?:[/?#]|$)/.test(src);

/** Whether an address names a GIF and gives one: a service whose address asks for another format (`fm=jpg`) sends that */
const isGif = (src: string): boolean => (GIF.test(src) || GIF.test(originalImage(src))) && ['gif', 'auto', ''].includes(imageFormat(src)) && !isStandIn(src);

/** Whether an image service was given a GIF: `/_next/image?url=%2Fa.gif` */
const isServedGif = (src: string): boolean => !GIF.test(src) && isGif(src);

/** Written as a spacer or a counter: no more than 2 px on a side */
const isSpacer = ({ width, height }: { width?: string; height?: string }): boolean => [width, height].some((side) => side !== undefined && parseInt(side, 10) <= 2);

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
 * "Image Component"), and which it is the address does not say. An address
 * that asks for a JPEG or an MP4 made of the GIF, a blurred stand-in and a
 * spacer are no GIF to replace.
 *
 * A file the page shows in several places is one to replace, and counts once.
 */
export const videoForAnimationsRule = defineRule({
  id: 'perf-video-for-animations',
  name: 'Video for Animations',
  description: 'Checks if page uses GIF images that should be replaced with video or WebP',
  category: 'perf',
  weight: 4,
  run: (context: AuditContext) => {
    const { $, images } = context;
    // Each file once, with the places that show it
    const places = new Map<string, number>();
    const addPlace = (file: string): void => void places.set(file, (places.get(file) ?? 0) + 1);
    const served = new Set<string>();
    // "Loading" until the script puts the picture named beside it in its place
    const shown = $('img[src]').toArray().filter((el) => GIF.test(el.attribs['src'] ?? ''));
    const waits = (el: { attribs: Record<string, string> }): boolean => LAZY_SRC.some((name) => el.attribs[name]?.trim() && el.attribs[name] !== el.attribs['src']);
    const fileOf = (src: string): string => (URL.canParse(src, baseUrlOf(context)) ? new URL(src, baseUrlOf(context)).href : src);
    const drawn = new Set(shown.filter((el) => !waits(el)).map((el) => fileOf(el.attribs['src']!)));
    const standIns = new Set(shown.filter(waits).map((el) => fileOf(el.attribs['src']!)).filter((file) => !drawn.has(file)));

    // Check images from context (already extracted by the auditor)
    for (const image of images) {
      if (!image.src || !isGif(image.src) || isSpacer(image) || standIns.has(fileOf(image.src))) continue;
      if (isServedGif(image.src)) served.add(image.src);
      addPlace(image.src);
    }

    // Also check <source> elements and any images not captured in context.images
    $('source[type="image/gif"]').each((_, el) => {
      const srcset = $(el).attr('srcset') || $(el).attr('src') || '';
      if (srcset && !places.has(srcset)) addPlace(srcset);
    });

    // Check for CSS background GIFs in inline styles
    $('[style*=".gif"]').each((_, el) => {
      const style = $(el).attr('style') || '';
      const matches = style.match(/url\s*\(\s*['"]?([^'")]+\.gif[^'")]*)/gi) || [];
      for (const match of matches) {
        const urlMatch = match.match(/url\s*\(\s*['"]?([^'")\s]+)/i);
        if (urlMatch?.[1] && isGif(urlMatch[1])) addPlace(urlMatch[1]);
      }
    });

    const gifUrls = [...places.keys()];
    const gifCount = gifUrls.length;
    const placeCount = [...places.values()].reduce((sum, count) => sum + count, 0);
    const servedCount = served.size;

    const details: Record<string, unknown> = {
      gifCount,
      ...(placeCount > gifCount && { gifPlaces: placeCount }),
      gifUrls: gifUrls.slice(0, MAX_URLS_IN_DETAILS),
      ...(servedCount > 0 && { throughImageService: servedCount }),
    };

    if (gifCount > 0) {
      const truncatedNote = gifCount > MAX_URLS_IN_DETAILS
        ? ` (showing first ${MAX_URLS_IN_DETAILS})`
        : '';
      const placesNote = placeCount > gifCount ? `, named in ${placeCount} places of the HTML` : '';
      const servedNote =
        servedCount > 0
          ? `. ${servedCount} ${agree(servedCount, 'goes', 'go')} through an image service, which sends an animated GIF on as it is and may convert a still one: likely animated, not certainly`
          : '';
      return warn(
        'perf-video-for-animations',
        `Found ${counted(gifCount, 'GIF image')}${truncatedNote}${placesNote}; whether a GIF is animated was not checked. An animated one is much smaller as <video> (MP4/WebM) or animated WebP/AVIF, a still one as PNG or WebP${servedNote}`,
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
