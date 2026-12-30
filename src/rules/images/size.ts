import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { HEAVY_BYTES, pageImageTargets, pageImages } from '../../site/image-checks.js';
import { imageCheckFor } from './broken.js';
import { agree, counted } from '../count.js';

const MODERN = /\.(?:webp|avif)(?:$|[?#])/i;

/**
 * Rule: Check image file sizes aren't excessive
 *
 * Reads the size each image's server states (`Content-Length`), from the
 * run's one status check of every image (see `site/image-checks.ts`). Where
 * the answer to HEAD states none, that check asks with GET, within its budget. The file judged is the heaviest one common screens load:
 * `src`, or what its `srcset` or `<picture>` gives them, whose widest file the
 * check asks for. A name or a width attribute says nothing about bytes:
 * "hero-2x.webp" can be 30 KB. A plain image whose size is not stated is not
 * counted either way, and the result says how many there are. A page does not
 * pass while the size of a file screens load in place of a `src` is not
 * stated, or images are past the check's budget. Where only that other file is
 * past it, `src` is judged and the result says for how many. Where that file is
 * gone, the size of `src` is not that of what screens load: the image is not
 * weighed, and the result says so.
 */
export const sizeRule = defineRule({
  id: 'images-size',
  name: 'Image File Size',
  description: 'Checks that image files are at most 200 KB, by the size their server states',
  category: 'images',
  weight: 10,
  run: async (context: AuditContext) => {
    const sources = pageImageTargets(context.images);
    if (sources.length === 0) {
      return pass('images-size', 'No image files on the page', { imageCount: 0 });
    }

    const page = pageImages(await imageCheckFor(context), context.images);
    const notChecked = page.notChecked + page.sizeNotChecked;
    const known = [...page.sizes].map(([src, bytes]) => ({ src, bytes }));

    const details = {
      totalImages: sources.length,
      measuredImages: known.length,
      notCheckedCount: notChecked,
      ...(page.loadedNotChecked > 0 && { loadedNotCheckedCount: page.loadedNotChecked }),
      ...(page.narrowerNotChecked > 0 && { narrowerNotCheckedCount: page.narrowerNotChecked }),
      ...(page.sizeNotStated > 0 && { sizeNotStatedCount: page.sizeNotStated }),
      ...(page.sizeNotAsked > 0 && { sizeNotAskedCount: page.sizeNotAsked }),
      ...(page.loadedGone > 0 && { loadedGoneCount: page.loadedGone }),
      ...(known.length > 0 && {
        largestBytes: Math.max(...known.map((image) => image.bytes)),
        statedBytes: known.reduce((sum, image) => sum + image.bytes, 0),
      }),
      maxRecommendedSizeKB: HEAVY_BYTES / 1024,
    };
    const aside =
      (page.loadedNotChecked > 0 ? `; for ${page.loadedNotChecked} only src was weighed, not the file screens load (request budget)` : '') +
      (page.narrowerNotChecked > 0 ? `; for ${page.narrowerNotChecked} the narrower files small screens load were not asked for` : '');
    const noSize = page.sizeNotStated + page.unsized + page.sizeUnanswered;
    const sizeless = noSize > 0 ? `; no size is known for ${noSize} more` : '';
    const oversized = known.filter((image) => image.bytes > HEAVY_BYTES).sort((a, b) => b.bytes - a.bytes || a.src.localeCompare(b.src));
    if (oversized.length > 0) {
      const [largest] = oversized;
      return warn(
        'images-size',
        `${counted(oversized.length, 'image file')} ${agree(oversized.length, 'is', 'are')} over 200 KB; the largest is ${Math.round(largest.bytes / 1024)} KB (${largest.src})${notChecked > 0 ? `; ${notChecked} more ${agree(notChecked, 'was', 'were')} not checked (request budget)` : ''}${sizeless}${aside}`,
        {
          ...details,
          oversizedCount: oversized.length,
          images: oversized.slice(0, 10).map(({ src, bytes }) => ({ src, sizeKB: Math.round(bytes / 1024), ...(page.imageOf.has(src) && { loadedFor: page.imageOf.get(src) }) })),
          suggestion: oversized.every(({ src }) => MODERN.test(src))
            ? 'They are WebP or AVIF already: resize them to the width they are drawn at, compress them more, and make a long animation a video'
            : 'Compress or resize large images, or serve them as WebP or AVIF',
        }
      );
    }
    if (notChecked > 0) {
      return notMeasured(
        'images-size',
        `${notChecked} of ${counted(page.total, 'image')} ${agree(notChecked, 'was', 'were')} not checked (request budget); the ${known.length} with a stated size ${agree(known.length, 'is', 'are')} at most 200 KB`,
        details,
        'could-not-verify'
      );
    }
    if (page.sizeUnanswered > 0) {
      return notMeasured(
        'images-size',
        `No server answered for ${page.sizeUnanswered} of ${counted(page.total, 'image')}${known.length > 0 ? `; the ${known.length} with a stated size ${agree(known.length, 'is', 'are')} at most 200 KB` : ''}`,
        details,
        'could-not-verify'
      );
    }
    const notAsked =
      page.sizeNotAsked > 0
        ? `; for ${page.sizeNotAsked} the answer to HEAD states none, and the request budget ended or the server refused before GET could tell`
        : '';
    if (page.sizeNotStated > 0) {
      return notMeasured(
        'images-size',
        `${page.sizeNotAsked > 0 || page.unanswered > 0 ? 'No size is known' : 'The server states no size'} for the file screens load for ${page.sizeNotStated} of ${counted(page.total, 'image')}${notAsked}${known.length > 0 ? `; the ${known.length} with a stated size ${agree(known.length, 'is', 'are')} at most 200 KB` : ''}`,
        details,
        'could-not-verify'
      );
    }
    const gone = page.loadedGone > 0 ? `${page.loadedGone} of ${counted(page.total, 'image')} ${agree(page.loadedGone, 'gives', 'give')} screens a file in place of src that does not load, so there is no size to judge` : '';
    const stateNone = page.unsized - page.sizeNotAsked;
    const unsized = (stateNone > 0 ? `; ${stateNone} ${agree(stateNone, 'states', 'state')} no size` : '') + notAsked;
    if (known.length === 0 && gone) {
      return notMeasured('images-size', `${gone}${unsized}${aside}`, details, 'could-not-verify');
    }
    if (known.length === 0) {
      return notMeasured('images-size', page.sizeNotAsked > 0 ? `No image file size is known${unsized}` : 'No image server stated a file size', details, 'could-not-verify');
    }
    return pass(
      'images-size',
      `The ${counted(known.length, 'image file')} with a stated size ${agree(known.length, 'is', 'are')} at most 200 KB${unsized}${gone && `; ${gone}`}${aside}`,
      details
    );
  },
});
