/**
 * Which images are likely on the first screen, from the HTML alone.
 *
 * Without a render no image has a position. What comes before it in the page
 * says enough: the page is read in document order, on a laptop and on a phone,
 * until what was read fills the screen. Text fills it by its length, a wide
 * image by its height, and {@link CONTENT_IMAGES} content images fill it
 * whatever they measure. An icon, a logo or a thumbnail fills nothing: seven
 * of them above the main image do not push it off the screen. What the
 * header and the navigation hold, and what the screen's width hides, does not
 * count, and a footer is never on it.
 */
import type { CheerioAPI } from 'cheerio';
import { isTag, isText, type Element } from 'domhandler';
import { drawnSize, isDrawn, type View } from './css-box.js';

/** Content images one screen holds: a hero with two beside it, or a row of three */
export const CONTENT_IMAGES = 3;
/** Drawn at most this high or wide, an image is an icon, a logo or a thumbnail */
export const SMALL_PX = 100;
/** How long a text fills a screen: headlines and buttons take far more room than a paragraph's characters do */
const TEXT_CHARS: Record<View, number> = { laptop: 1200, phone: 700 };
const SCREEN: Record<View, { width: number; height: number }> = { laptop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
/** The first content image is likely the main one, and the costliest to be wrong about: looked for on the first two screens */
const MAIN_IMAGE_WITHIN = 2;
/** An image this share of the screen's width has nothing beside it */
const WIDE_SHARE = 0.5;

const DRAWS_NOTHING = new Set(['script', 'style', 'noscript', 'template', 'svg', 'dialog', 'select', 'datalist', 'title', 'head']);

const isFooter = ({ name, attribs }: Element): boolean => name === 'footer' || attribs['role'] === 'contentinfo';
/** What stands beside the content, or over it: it pushes nothing down */
const isAside = ({ name, attribs }: Element): boolean => /^(?:header|nav|aside)$/.test(name) || /^(?:banner|navigation|complementary)$/.test(attribs['role'] ?? '');

export type Size = ReturnType<typeof drawnSize>;

/** An icon, a logo or a thumbnail by a side it is known to be drawn at */
export const isSmall = ({ width, height }: Size): boolean => (width !== null && width <= SMALL_PX) || (height !== null && height <= SMALL_PX);

/** `<img>` elements likely on the first screen of a laptop or a phone */
export function firstScreenImages($: CheerioAPI): Set<Element> {
  const found = new Set<Element>();
  const body = $('body').get(0);
  if (!body) return found;
  for (const view of ['laptop', 'phone'] as const) read($, body, view, found);
  return found;
}

function read($: CheerioAPI, body: Element, view: View, found: Set<Element>): void {
  const screen = SCREEN[view];
  let filled = 0;
  let images = 0;
  /** An image its author lets wait came before, past the top of the page: the icons after it are further down still */
  let waited = false;
  // Returns false once the screen is full
  const walk = (el: Element, aside: boolean): boolean => {
    for (const node of el.children) {
      if (isText(node)) {
        if (!aside) filled += node.data.replace(/\s+/g, ' ').trim().length / TEXT_CHARS[view];
        if (filled >= (images === 0 ? MAIN_IMAGE_WITHIN : 1)) return false;
        continue;
      }
      if (!isTag(node) || DRAWS_NOTHING.has(node.name) || isFooter(node)) continue;
      const drawn = !('hidden' in node.attribs) && isDrawn($, node, view);
      if (!drawn) continue;
      if (node.name !== 'img') {
        if (!walk(node, aside || drawn === 'maybe' || isAside(node))) return false;
        continue;
      }
      const size = drawnSize($, node, view);
      const small = isSmall(size);
      if (!small || (filled < 1 && !waited)) found.add(node);
      if (aside || drawn === 'maybe') continue;
      if (node.attribs['loading']?.trim().toLowerCase() === 'lazy' && filled >= 0.5) waited = true;
      if (small) continue;
      if ((size.width ?? 0) >= screen.width * WIDE_SHARE) filled += (size.height ?? 0) / screen.height;
      if (++images >= CONTENT_IMAGES || filled >= 1) return false;
    }
    return true;
  };
  walk(body, false);
}
