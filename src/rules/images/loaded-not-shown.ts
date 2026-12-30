import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { readImageSizing } from '../../render/image-sizing.js';
import { agree, counted } from '../count.js';

const ID = 'images-loaded-not-shown';
/** Longest image URL a report repeats */
const SHOWN_URL_CHARS = 300;

/** An image that is lazy already loaded because it had a place near the screen before a script hid it: the attribute is no advice for it */
function adviceFor(hidden: number, lazy: number): string {
  const add = 'Add images that start hidden (tabs, carousel slides, menus) to the page when they are shown';
  if (lazy === 0) return 'Give images that start hidden (tabs, carousel slides, menus) loading="lazy", or add them when they are shown.';
  const why = 'so they probably had a place near the screen before a script hid them';
  return lazy >= hidden
    ? `${add}. All of these already have loading="lazy", ${why}.`
    : `${add}, or give those without it loading="lazy". ${lazy} of these ${hidden} already ${lazy === 1 ? 'has' : 'have'} it, ${why}.`;
}

/**
 * Rule: images the page downloads are images it shows
 *
 * An image in a closed tab, a hidden carousel slide or a menu that starts
 * collapsed is downloaded with the page and competes with what is on screen,
 * yet nobody sees it until they act, if ever. Lighthouse's "Defer offscreen
 * images" audit asks for hidden images, not only offscreen ones, to load
 * later. Counted by the render's image-sizing probe once the page settled:
 * loaded (natural size known) with no box, `display: none` or
 * `visibility: hidden`. A file counts once, and not at all when another
 * `<img>` shows it, unless that one is lazy and too far down to have loaded
 * the file by itself, and not when it is the image the browser painted as the
 * LCP element. An image written in the page (`data:`) is no download. Images of 8 px or less, tracking pixels and spacers,
 * are not counted.
 *
 * What the listed images cost comes from the render's network ledger (the
 * bytes the browser received for each, `AssetInfo.transferBytes`), when the
 * renderer reports it; no request is made to size them.
 */
export const loadedNotShownRule = defineRule({
  id: ID,
  name: 'Images Downloaded but Not Shown',
  description: 'Counts images the page downloads but does not display once loaded (hidden, or with no size on screen)',
  category: 'images',
  weight: 3,
  advisory: true,
  requiresRender: true,
  run: (context: AuditContext) => {
    if (context.renderedHtml === undefined) {
      return notMeasured(ID, 'Needs a browser render: rerun with --render', undefined, 'needs-render');
    }
    const sizing = readImageSizing(context.probes?.['imageSizing']);
    if (sizing?.loadedNotShown === undefined) {
      return notMeasured(ID, 'The render did not report which images are shown', undefined, 'probe-failed');
    }
    // The largest image the browser painted was on the screen, whatever a script did with it since
    const painted = context.cwv.lcpResourceUrl ?? context.cwv.lcpNode?.currentSrc;
    const isPainted = (src: string): boolean => painted !== undefined && (painted.endsWith('…') ? src.startsWith(painted.slice(0, -1)) : src === painted);
    const reported = sizing.loadedNotShownSample ?? [];
    const sample = reported.filter((src) => !isPainted(src));
    const hidden = sizing.loadedNotShown - (reported.length - sample.length);
    if (sizing.images.length + hidden === 0) {
      return notMeasured(ID, 'No images had loaded when the page settled', undefined, 'not-applicable');
    }
    if (hidden === 0) {
      return pass(ID, `Every loaded image (${sizing.images.length}) is shown`, { shown: sizing.images.length });
    }
    // The listed images' bytes, as the render's network ledger counted them
    const sized = sample
      .map((src) => context.assets?.find((asset) => asset.url === src)?.transferBytes)
      .filter((bytes): bytes is number => bytes !== undefined);
    // Matched above in full; a signed CDN address is shortened only for the report
    const listed = sample.map((src) => src.slice(0, SHOWN_URL_CHARS));
    const lazy = sizing.loadedNotShownLazy ?? 0;
    const first = listed[0] ? `; first, ${listed[0]}` : '';
    return warn(ID, `${counted(hidden, 'image')} ${agree(hidden, 'was', 'were')} downloaded but ${agree(hidden, 'is', 'are')} not shown${first}`, {
      shown: sizing.images.length,
      loadedNotShown: hidden,
      ...(lazy > 0 && { alreadyLazy: lazy }),
      ...(listed.length > 0 && { sample: listed }),
      ...(sized.length > 0 && { sampleSized: sized.length, sampleTransferBytes: sized.reduce((sum, bytes) => sum + bytes, 0) }),
      recommendation: adviceFor(hidden, lazy),
    });
  },
});
