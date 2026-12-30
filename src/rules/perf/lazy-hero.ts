import type { Element, Text } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { imageSource } from '../../crawler/image-source.js';

/** Text a visitor reads before an image, from the H1 or the top, while it still shares the screen */
const NEAR_CHARS = 300;
const MIN_WIDTH = 400;
const MIN_HEIGHT = 200;

/** Parts of the page that draw nothing beside the headline */
const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'svg', 'nav', 'header', 'footer', 'dialog']);

/** A window that opens over the page: closed when the page loads */
const isDialog = ({ name, attribs }: Element): boolean =>
  /^(?:alert)?dialog$/i.test(attribs['role']?.trim() ?? '') || attribs['aria-modal'] === 'true' || /-(?:modal|dialog)$/i.test(name);

/** The box of a person's picture, small whatever the file's own width is: named so, or `h-12 w-12` by Tailwind's names */
function isPortrait({ attribs }: Element): boolean {
  const names = (attribs['class'] ?? '').split(/\s+/);
  if (names.some((name) => /(?:^|[-_])avatar(?:$|[-_])/i.test(name))) return true;
  if (names.some((name) => /:(?:size|w|h)-/.test(name))) return false;
  const px = (side: string): number => {
    for (const name of names) {
      const [, , steps, exact] = /^(size|w|h)-(?:(\d+)|\[(\d+)px\])$/.exec(name) ?? [];
      if ((name.startsWith(`${side}-`) || name.startsWith('size-')) && (steps ?? exact)) return steps ? Number(steps) * 4 : Number(exact);
    }
    return NaN;
  };
  return px('w') < MIN_WIDTH && px('h') < MIN_HEIGHT;
}
/** A menu drawn with no `<nav>`: its pictures wait behind a button, and no hero of the page is in it */
const isMenu = ({ attribs }: Element): boolean =>
  `${attribs['class'] ?? ''} ${attribs['id'] ?? ''}`.split(/\s+/).some((name) => /(?:^|[-_])(?:nav|navbar|navigation|menu|menus|megamenu)(?:$|[-_])/i.test(name));

/** Something other than an image that fills the first screen */
const OTHER_HERO = new Set(['video', 'iframe', 'canvas']);

const isHidden = ({ attribs }: Element): boolean =>
  'hidden' in attribs ||
  (attribs['aria-hidden'] ?? '').toLowerCase() === 'true' ||
  /display\s*:\s*none/i.test(attribs['style'] ?? '');

const isLazy = (img: Element): boolean => (img.attribs['loading'] ?? '').trim().toLowerCase() === 'lazy';

/** An image that fills a parent and says it is as wide as the screen */
const isFullWidth = ({ attribs }: Element): boolean =>
  attribs['width'] === undefined &&
  (attribs['sizes'] ?? '').trim() === '100vw' &&
  (attribs['data-nimg'] === 'fill' || /(?:^|;)\s*width\s*:\s*100%/i.test(attribs['style'] ?? ''));

/** An ancestor whose own style says it is as tall as a hero: `height: 60vh`, `min-height: 480px` */
const isTall = ({ attribs }: Element): boolean =>
  [...(attribs['style'] ?? '').matchAll(/(?:^|;)\s*(?:min-)?height\s*:\s*([\d.]+)(px|rem|vh|svh|dvh)/gi)].some(
    ([, size, unit]) => Number(size) * (unit === 'px' ? 1 : unit === 'rem' ? 16 : 8) >= MIN_HEIGHT
  );

/** Large by its own markup: its written size, or a name that calls it the cover or hero */
function isLarge({ attribs }: Element): boolean {
  const { src = '', alt = '', sizes = '' } = attribs;
  if (/\.svg(?:$|[?#&])|^data:/i.test(src) || /logo/i.test(`${src} ${alt} ${attribs['class'] ?? ''}`)) return false;
  // Slots of a few pixels on every screen, whatever the file's own width is:
  // `(max-width: 479px) 161px, 153px`
  const slots = sizes.split(',').map((size) => size.trim().match(/(?:^|\s)(\d+)px$/)?.[1]);
  if (sizes && slots.every((px) => px !== undefined && Number(px) < MIN_WIDTH)) return false;
  const width = parseInt(attribs['width'] ?? '', 10);
  // An article's cover shown small in a list says so in its class
  if (Number.isNaN(width) && /(?:^|[^a-z])thumbs?(?:$|[^a-z])/i.test(attribs['class'] ?? '')) return false;
  if (Number.isNaN(width)) return /(?:^|[^a-z])(?:hero|cover|banner)(?:$|[^a-z])/i.test(src);
  const height = parseInt(attribs['height'] ?? '', 10);
  return width >= MIN_WIDTH && (Number.isNaN(height) || height >= MIN_HEIGHT);
}

/** The file an image shows, where a lazy loader keeps a placeholder in `src` */
const fileOf = ($: AuditContext['$'], img: Element): string => imageSource($, img)?.url || (img.attribs['src'] ?? '');

export interface LazyHero {
  /** The file the image shows, not the placeholder of a lazy loader */
  src: string;
  /** Why the image is on the first screen, to read after "The image" */
  where: string;
}

/**
 * The lazy image the HTML alone places on the first screen, or null.
 *
 * Two places are certain enough to report without a render: the first large
 * content image right after the H1, and a first image in the page that spans
 * the whole width of something the HTML shows to be tall: the image is named
 * a hero, cover or banner, or an element right around it has the height in its style.
 * Width alone is not enough. The background of a one-line announcement bar is
 * as wide as the screen and can never be the largest element on it. A lazy
 * logo, icon or menu image near the top says nothing about the first screen.
 */
export function lazyHeroInHtml({ $ }: AuditContext): LazyHero | null {
  const body = $('body').get(0);
  if (!body) return null;

  const first = $('body img').get(0);
  if (first && isLazy(first) && isFullWidth(first)) {
    const hidden = [first, ...($(first).parents().toArray() as Element[])].some(isHidden);
    const tall = isLarge(first) || ($(first).parents().toArray().slice(0, 3) as Element[]).some(isTall);
    if (tall && !hidden && textBefore(body, first).length <= NEAR_CHARS) {
      return { src: fileOf($, first), where: 'spans the full width at the top of the page' };
    }
  }

  const large = firstLargeAfterH1($);
  const hero = firstLarge($, 'after');
  const lazy = [large, hero].find((img) => img && isLazy(img) && !heroHoldsOtherImages($, img));
  if (!lazy) return null;
  // One above the H1 fills the screen before it: the page is right to load the next one late
  const above = firstLarge($, 'above');
  if (above) return isLazy(above) ? { src: fileOf($, above), where: 'is the first large image, above the H1' } : null;
  return lazy === hero ? { src: fileOf($, hero), where: 'is the first large image after the H1' } : null;
}

/**
 * Whether the H1 stands in a `<header>` or `<section>` of its own that shows
 * images whose size the HTML does not give. Those may fill the first screen,
 * and then a large image after that part of the page is below it: the HTML
 * cannot say. An icon, a logo or a small picture beside the H1 (an author's
 * photo with its width) leaves the place of the next image as it was.
 */
function heroHoldsOtherImages($: AuditContext['$'], large: Element): boolean {
  const hero = $('h1').first().closest('header, section');
  if (hero.length === 0 || hero.find('img').toArray().includes(large)) return false;
  return hero.find('img').toArray().some((img) => {
    const { src = '', alt = '', class: className = '', width, height, sizes } = img.attribs;
    if (width !== undefined || height !== undefined || sizes !== undefined || isLazy(img)) return false;
    if (!src || /\.svg(?:$|[?#&])|^data:/i.test(src) || /logo|icon|avatar/i.test(`${src} ${alt} ${className}`)) return false;
    return ![img, ...($(img).parentsUntil(hero.get(0) as Element).toArray() as Element[])].some(isHidden);
  });
}

/** The first large content image right after the H1, while text and images still share the screen, or null */
export const firstLargeAfterH1 = ($: AuditContext['$']): Element | null => firstLarge($, 'after', false);

/** The same, or the first large one above the H1; an avatar's box is passed over unless told not to */
function firstLarge($: AuditContext['$'], side: 'above' | 'after', skipPortraits = true): Element | null {
  const body = $('body').get(0);
  if (!body) return null;
  let seenH1 = false;
  let chars = 0;
  let found: Element | null = null;
  // Returns false once the answer is known
  const walk = (el: Element): boolean => {
    for (const node of el.children) {
      if (node.type === 'text') {
        if (seenH1) chars += (node as Text).data.replace(/\s+/g, ' ').trim().length;
        if (chars > NEAR_CHARS) return false;
        continue;
      }
      if (node.type !== 'tag') continue;
      const child = node as Element;
      const name = child.name.toLowerCase();
      if (isHidden(child) || isDialog(child) || (skipPortraits && isPortrait(child)) || (side === 'above' && isMenu(child))) continue;
      if (SKIPPED.has(name) && (seenH1 || $(child).find('h1').length === 0)) continue;
      if (name === 'h1') {
        if (side === 'above') return false;
        seenH1 = true;
        continue;
      }
      if (seenH1 && OTHER_HERO.has(name)) return false;
      if (side === 'above' && name === 'img' && isLarge(child)) {
        found = child;
        return false;
      }
      if (seenH1 && name === 'img' && isLarge(child)) {
        found = child;
        return false;
      }
      if (!walk(child)) return false;
    }
    return true;
  };
  walk(body);
  return found;
}

/** Visible text in the page before an element */
function textBefore(root: Element, target: Element): string {
  let text = '';
  const walk = (el: Element): boolean => {
    for (const node of el.children) {
      if (node === target) return false;
      if (node.type === 'text') text += (node as Text).data.trim();
      else if (node.type === 'tag' && !SKIPPED_TEXT.has((node as Element).name) && !walk(node as Element)) return false;
    }
    return true;
  };
  walk(root);
  return text;
}
const SKIPPED_TEXT = new Set(['noscript', 'template']);
