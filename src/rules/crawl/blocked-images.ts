import type { AuditContext, ImageInfo } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { judgeRobotsTargets, STAGING_NOT_APPLICABLE } from '../../crawler/robots.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { imageFormat } from '../../crawler/image-proxy.js';
import { counted } from '../count.js';

const MAX_LISTED = 10;

/**
 * An image drawn one pixel large counts visits; no search shows it. One with an
 * alt text is a picture whose size a script or the stylesheet sets, and on an SVG
 * the same numbers say only that WordPress could not read its size.
 */
const isCountingPixel = ({ width, height, src, alt }: ImageInfo): boolean => {
  const [w, h] = [width, height].map((size) => (size === undefined || size.trim() === '' ? NaN : Number(size.replace(/px$/i, ''))));
  return !alt?.trim() && w <= 1 && h <= 1 && imageFormat(src) !== 'svg';
};

/**
 * The crawler that asks for images. It obeys the group that names it, else
 * Googlebot's, else `*` (Google, "Google's common crawlers"); the group
 * SEOmator itself obeys says nothing about image search.
 */
const IMAGE_AGENT = 'Googlebot-Image';

export const blockedImagesRule = defineRule({
  id: 'crawl-blocked-images',
  name: 'Blocked Images',
  description: 'Flags image URLs that robots.txt disallows for Google\'s image crawler',
  category: 'crawl',
  weight: 7,
  run: (context: AuditContext) => {
    if (context.staging) {
      return notMeasured('crawl-blocked-images', STAGING_NOT_APPLICABLE, undefined, 'not-applicable');
    }

    // Every image URL once, however often the page shows it, resolved as the
    // browser resolves it. Which of them the site's robots.txt governs, and
    // what it says about them, is the shared judge's call: only images on the
    // site's own origin count.
    const base = baseUrlOf(context);
    const urls = new Set<string>();
    for (const image of context.images) {
      if (!image.src || isCountingPixel(image)) continue;
      try {
        urls.add(new URL(image.src, base).href);
      } catch {
        continue;
      }
    }

    const robots = judgeRobotsTargets(context, [...urls], IMAGE_AGENT);
    if (robots.kind === 'no-reading') {
      return notMeasured(
        'crawl-blocked-images',
        'robots.txt was not fetched, so disallow status of image URLs is unknown',
        undefined,
        'could-not-verify'
      );
    }
    if (robots.kind === 'unverified') {
      return notMeasured('crawl-blocked-images', robots.message, undefined, 'could-not-verify');
    }

    const imageCount = robots.judged;
    const blockedImages = robots.blocked.map((entry) => entry.url);

    const details = {
      imageCount,
      ...(robots.skipped > 0 && { onOtherHosts: robots.skipped }),
      blockedCount: blockedImages.length,
      blockedImages: blockedImages.slice(0, MAX_LISTED),
    };

    if (blockedImages.length > 0) {
      return fail(
        'crawl-blocked-images',
        `${counted(blockedImages.length, 'image URL is', 'image URLs are')} disallowed by robots.txt for ${IMAGE_AGENT}`,
        {
          ...details,
          impact:
            'Disallowed images cannot be crawled, so search engines cannot index them for image search.',
          recommendation:
            'Allow the image paths in robots.txt, or serve the images from a path that is not disallowed.',
        }
      );
    }

    return pass(
      'crawl-blocked-images',
      imageCount === 0
        ? robots.skipped > 0
          ? `None of the page's ${counted(robots.skipped, 'image URL')} is on this host, so its robots.txt says nothing about them`
          : 'No image URL to check against robots.txt'
        : `No images are disallowed by robots.txt (${imageCount} checked)`,
      details
    );
  },
});
