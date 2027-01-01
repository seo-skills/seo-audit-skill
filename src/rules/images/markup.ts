import type { AuditContext } from '../../types.js';
import type { CheerioAPI } from 'cheerio';
import { isTag, type Element } from 'domhandler';
import { LAZY_SRCSET, imageAttribute, imageSource, inTemplate, pageImgs, srcsetUrls } from '../../crawler/image-source.js';
import { imageFormat } from '../../crawler/image-proxy.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { isSizeAttribute, placeOf, type Place } from './css-box.js';

/** Whether lazysizes picks the file by the screen: `data-src="a_{width}x.jpg"` with the widths to choose from */
const hasWidths = ({ attribs }: Element): boolean => /\{width\}/.test(attribs['data-src'] ?? '') && (attribs['data-widths']?.match(/\d+/g) ?? []).length > 1;

/** Whether an `<img>` lists its sizes, in `srcset` or where a lazy loader keeps it */
const hasSrcset = (tag: Element): boolean => ['srcset', ...LAZY_SRCSET].some((name) => name in tag.attribs) || hasWidths(tag);

const inPicture = (tag: Element): boolean => {
  for (let at = tag.parent; at; at = at.parent) if ('name' in at && at.name === 'picture') return true;
  return false;
};

/** How many images of the page use each technique, a lazy image's `<noscript>` copy read as the image */
export function responsiveTechniques({ $ }: AuditContext): { pictures: number; withSrcset: number; withSizes: number } {
  const count = { pictures: $('picture').toArray().filter((el) => !inTemplate(el)).length, withSrcset: 0, withSizes: 0 };
  for (const el of pageImgs($)) {
    const tag = imageSource($, el)?.tag ?? el;
    if (hasSrcset(tag)) count.withSrcset++;
    if ('sizes' in tag.attribs) count.withSizes++;
    if (tag !== el && inPicture(tag)) count.pictures++;
  }
  return count;
}

/** Formats smaller than a JPEG or PNG of the same picture; `auto` is a service choosing one of them */
export const MODERN_FORMATS = ['webp', 'avif', 'svg', 'auto'];

/** Whether a `<picture>` gives every browser that draws WebP or AVIF such a file, on every screen */
function modernPicture(tag: Element): boolean {
  if (!tag.parent || !isTag(tag.parent) || tag.parent.name !== 'picture') return false;
  return tag.parent.children.some((source) => {
    if (!isTag(source) || source.name !== 'source' || source.attribs['media']?.trim()) return false;
    const files = ['srcset', ...LAZY_SRCSET].flatMap((name) => srcsetUrls(source.attribs[name]));
    if (files.length === 0) return false;
    return /^image\/(?:webp|avif)\b/i.test(source.attribs['type']?.trim() ?? '') || files.every((file) => MODERN_FORMATS.includes(imageFormat(file)));
  });
}

const says = (value: string | undefined, word: string): boolean => value?.trim().toLowerCase() === word;

/** Lighthouse's image audits leave out a saving under 8 KiB (`IGNORE_THRESHOLD_IN_BYTES`): a smaller file cannot give one */
export const WORTH_CHANGING_BYTES = 8 * 1024;

/** What the `<img>` tags of one image URL say, where the image list says nothing */
export interface ImageMarkup {
  /** The `<img>` elements that show it */
  tags: Element[];
  /**
   * What holds its place, so its load moves nothing: `css` for its attributes or the page's CSS, `class` for
   * class names alone. `never shown` when no screen draws it
   */
  held: Place['held'];
  /** Where nothing holds it, the sides nothing says the length of */
  missing: Place['missing'];
  /** The same two of each tag, in the order of `tags` */
  places: Place[];
  /** `srcset`, or a `<picture>` around it, on the tag that names the file */
  responsive: boolean;
  /** Inside the page's header or navigation */
  inChrome: boolean;
  /** Its author asked for it early: `loading="eager"` or `fetchpriority="high"` */
  wantedEarly: boolean;
  /** Its `<picture>` serves WebP or AVIF to every screen, whatever the fallback is */
  modernSource: boolean;
}

/** Four rules read it, from the same parsed page */
const read = new WeakMap<CheerioAPI, Map<string, ImageMarkup>>();

/**
 * Tags by the resolved URL the image list uses. A URL used twice must hold in
 * both places: where it has no `srcset`, every screen loads that one file. A
 * placeholder and its `<noscript>` copy are one image, not two uses.
 */
export function imageMarkup(context: AuditContext): Map<string, ImageMarkup> {
  const { $ } = context;
  let found = read.get($);
  if (!found) read.set($, (found = readMarkup($, baseUrlOf(context))));
  return found;
}

/** Of an address used twice: a place no screen shows decides nothing, and one that is not held leaves the image so */
function heldTwice(a: Place['held'], b: Place['held']): Place['held'] {
  if (a === 'never shown') return b;
  if (b === 'never shown') return a;
  return a && b && (a === 'class' ? a : b);
}

function readMarkup($: CheerioAPI, base: string): Map<string, ImageMarkup> {
  const found = new Map<string, ImageMarkup>();
  for (const el of pageImgs($)) {
    const img = $(el);
    const source = imageSource($, el);
    if (!source) continue;
    let src = source.url;
    try {
      src = new URL(src, base).href;
    } catch {
      continue;
    }
    const style = imageAttribute(el, source, 'style') ?? '';
    const attribute = (name: string) => imageAttribute(el, source, name);
    // Both attributes hold it; the page's CSS is read only for an image that lacks one
    const written = [attribute('width'), attribute('height')].every((size) => isSizeAttribute(size) && !size!.includes('%'));
    const place: Place = written ? { held: 'css', missing: { width: false, height: false } } : placeOf($, el, style, attribute);
    const own: ImageMarkup = {
      tags: [el],
      ...place,
      places: [place],
      responsive: hasSrcset(source.tag) || inPicture(source.tag),
      inChrome: img.closest('header, nav, [role="banner"], [role="navigation"]').length > 0,
      wantedEarly: says(attribute('loading'), 'eager') || says(attribute('fetchpriority'), 'high'),
      modernSource: modernPicture(source.tag),
    };
    const seen = found.get(src);
    found.set(src, seen ? {
      tags: [...seen.tags, el],
      places: [...seen.places, place],
      held: heldTwice(seen.held, own.held),
      missing: { width: seen.missing.width || own.missing.width, height: seen.missing.height || own.missing.height },
      responsive: seen.responsive && own.responsive,
      inChrome: seen.inChrome && own.inChrome,
      // Fetched early for one place, it is there for the other
      wantedEarly: seen.wantedEarly || own.wantedEarly,
      modernSource: seen.modernSource && own.modernSource,
    } : own);
  }
  return found;
}

/** Images a result lists */
export const LISTED = 10;

/** The first images of a finding; an entry the page repeats takes one place, with its `count` */
export function listed<T extends object>(entries: readonly T[], limit = LISTED): Array<T & { count?: number }> {
  const counts = new Map<string, { entry: T; count: number }>();
  for (const entry of entries) {
    const key = JSON.stringify(entry);
    const same = counts.get(key);
    if (same) same.count++;
    else counts.set(key, { entry, count: 1 });
  }
  return [...counts.values()].slice(0, limit).map(({ entry, count }) => (count > 1 ? { ...entry, count } : entry));
}
