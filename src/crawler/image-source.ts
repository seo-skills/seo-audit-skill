/**
 * Which file an `<img>` shows.
 *
 * A lazy loader leaves a placeholder in `src` (a `data:` URI, nothing, or a
 * file named "blank.gif") and the real address in an attribute of its own or
 * in a `<noscript>` copy. The image rules judge the real file. An `<img>`
 * is one image however many places name it, so it gives one address.
 */
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { parseHtml } from '../pages/parse-html.js';

/** Where lazy loaders keep the address: lazysizes, WP Rocket, Lozad, jQuery Lazy, Slick and Shopify's themes */
export const LAZY_SRC = ['data-src', 'data-lazy-src', 'data-original', 'data-original-src', 'data-lazy', 'data-ll-src'];
export const LAZY_SRCSET = ['data-srcset', 'data-lazy-srcset', 'data-original-set', 'data-ll-srcset'];

/** Of those, the names that galleries also use for the full-size file a click opens */
const FULL_SIZE = /^data-original/;

/**
 * Whether an attribute of a lazy loader names another file than `src`, which
 * then holds the place of it until a script comes. The same file in both is
 * loaded at once, whatever the attribute is called.
 */
export function namesLaterFile({ attribs }: Element, names: readonly string[] = [...LAZY_SRC, ...LAZY_SRCSET]): boolean {
  const src = attribs['src']?.trim() ?? '';
  return names.some((name) => {
    const value = attribs[name]?.trim();
    // `data-lazy="true"` is a switch and names no file
    if (!value || /^(?:true|false|\d)$/i.test(value)) return false;
    return LAZY_SRCSET.includes(name) ? srcsetUrls(value).every((url) => url !== src) : value !== src;
  });
}

const LOADER_ONLY = [...LAZY_SRC, ...LAZY_SRCSET].filter((name) => !FULL_SIZE.test(name));

/** Whether a script loads the file an `<img>` shows, whatever small copy of it `src` has until then */
export const waitsForScript = (el: Element): boolean => namesLaterFile(el, LOADER_ONLY);

/** A file whose name says it only holds the place, "/img/blank.gif", "/w-lazy-load-951.jpg" */
const PLACEHOLDER_FILE = /(?:^|\/)(?:blank|spacer|placeholder|transparent|pixel|1x1|(?:[a-z]{1,2}-)?lazy(?:[-_]?load(?:er|ing)?)?|loading|loader|load(?=\.))(?:[-_.][\w-]*)?\.(?:gif|png|svg|jpe?g|webp)(?:[?#]|$)/i;

/**
 * An address that asks for a copy too small or too blurred to be the picture:
 * Shopify's `photo_1x1.jpg`, an image service's `blur=200` or `filters:blur(9)`.
 */
const TINY_COPY = /_1x1\.(?:gif|png|jpe?g|webp)(?:[?#]|$)|[?&]blur=[1-9]|[/:,](?:e_)?blur(?:[=:(_]|%28)[1-9]/i;

/** Whether an address gives what a page shows only until the real file is there */
export const isTinyCopy = (url: string): boolean => TINY_COPY.test(url);

/**
 * Every URL in a srcset, without its width or density descriptor. Parsed as
 * WHATWG HTML's "parse a srcset attribute" does: a URL runs to the next
 * whitespace of ASCII (a file name may hold a no-break space) and keeps any comma inside it (image CDNs write
 * `w_800,c_fill`); a comma ends a candidate only at the end of a URL or
 * after its descriptor.
 */
export function srcsetUrls(srcset: string | undefined): string[] {
  return srcsetCandidates(srcset).map(({ url }) => url);
}

/** The same with each URL's descriptor as written (`800w`, `2x`, or empty) */
export function srcsetCandidates(srcset: string | undefined): Array<{ url: string; descriptor: string }> {
  if (!srcset) return [];
  const candidates: Array<{ url: string; descriptor: string }> = [];
  let at = 0;
  while (at < srcset.length) {
    // Separators before the candidate
    while (at < srcset.length && /[ \t\n\f\r,]/.test(srcset[at])) at++;
    const start = at;
    const end = srcset.slice(start).search(/[ \t\n\f\r]/);
    at = end === -1 ? srcset.length : start + end;
    let url = srcset.slice(start, at);
    let descriptor = '';
    if (url.endsWith(',')) {
      // A comma at the end of the URL ends the candidate, which has no descriptor
      url = url.replace(/,+$/, '');
    } else {
      // Skip the descriptor, up to a comma outside parentheses
      let depth = 0;
      const from = at;
      while (at < srcset.length && (srcset[at] !== ',' || depth > 0)) {
        if (srcset[at] === '(') depth++;
        else if (srcset[at] === ')') depth = Math.max(0, depth - 1);
        at++;
      }
      descriptor = srcset.slice(from, at).trim();
    }
    if (url) candidates.push({ url, descriptor });
  }
  return candidates;
}

/** An attribute's value as an address, or null for none and for one that loads nothing (`data:`, `#`) */
function written(value: string | undefined): string | null {
  const url = value?.trim();
  return url && !/^(?:data:|about:|#|javascript:)/i.test(url) ? url : null;
}

/** The same for an attribute of a loader, which may also hold a flag ("true") */
function address(value: string | undefined): string | null {
  const url = written(value);
  return url && /[./]/.test(url) ? url : null;
}

/** The first address `attributes` hold; a `{width}` template is filled with the smallest width the image names */
function lazySource(el: Element): string | null {
  for (const name of LAZY_SRC) {
    const url = address(el.attribs[name])?.replace(/\{width\}/g, /\d+/.exec(el.attribs['data-widths'] ?? '')?.[0] ?? '640');
    if (url && !/[{}]/.test(url)) return url;
  }
  return fromSrcset(el, LAZY_SRCSET);
}

function fromSrcset(el: Element, names: readonly string[]): string | null {
  for (const name of names) {
    for (const candidate of srcsetUrls(el.attribs[name])) {
      const url = address(candidate);
      if (url && !/[{}]/.test(url)) return url;
    }
  }
  return null;
}

type Copy = { url: string; tag: Element };

/** Several rules ask about the same images, and reading a copy means parsing it */
const copies = new WeakMap<Element, Copy | null>();

/** Whether a parser keeps an element out of the page: `<template>` content is drawn only as a shadow root */
export function inTemplate(el: Element): boolean {
  for (let at = el.parent; at; at = at.parent) {
    if ('name' in at && at.name === 'template' && !('shadowrootmode' in at.attribs)) return true;
  }
  return false;
}

/** Every `<img>` that is part of the page */
export function pageImgs($: CheerioAPI): Element[] {
  const imgs = $('img').toArray();
  return $('template').length === 0 ? imgs : imgs.filter((el) => !inTemplate(el));
}

/** How many wrappers around a placeholder are looked past for its `<noscript>` */
const MAX_WRAPPERS = 3;

/** Boxes an image is alone in, from the inside out: `<div><span><img></span></div>` */
function wrappers(box: Cheerio<Element>): Array<Cheerio<Element>> {
  const found: Array<Cheerio<Element>> = [];
  for (let at = box.parent(); found.length < MAX_WRAPPERS && at.length > 0 && !at.is('body, main, article, section'); at = at.parent()) {
    if (at.find('img').length !== 1 || at.text().trim() !== '') break;
    found.push(at as Cheerio<Element>);
  }
  return found;
}

/** An `<img>` that counts a visit, not one that shows something */
export const isTrackingPixel = ({ attribs }: Element): boolean =>
  (/^[01]$/.test(attribs['width'] ?? '') && /^[01]$/.test(attribs['height'] ?? '')) || /display\s*:\s*none/i.test(attribs['style'] ?? '');

/** The `<img>` of the `<noscript>` right after or before a placeholder, or right after what wraps it alone */
function noscriptCopy($: CheerioAPI, el: Element): Copy | null {
  let copy = copies.get(el);
  if (copy === undefined) copies.set(el, (copy = readCopy($, el)));
  return copy;
}

function readCopy($: CheerioAPI, el: Element): Copy | null {
  const $box = ($(el).parent('picture').length > 0 ? $(el).parent() : $(el)) as Cheerio<Element>;
  for (const $noscript of [$box.next('noscript'), $box.prev('noscript'), ...wrappers($box).map((box) => box.next('noscript'))]) {
    if ($noscript.length === 0) continue;
    // Text to a parser with scripting on, elements to one without
    const copy = parseHtml($noscript.html() ?? '', { scriptingEnabled: false });
    const img = copy('img').get(0) ?? parseHtml($noscript.text())('img').get(0);
    const url = img && (address(img.attribs['src']) ?? fromSrcset(img, ['srcset']));
    // A page that alternates placeholder and noscript has another image's copy before this one
    if (url && !isTrackingPixel(img) && (!$noscript.is($box.prev()) || !$noscript.prev().is('img, picture'))) return { url, tag: img };
  }
  return null;
}

export interface ImageSource {
  /** The address as written */
  url: string;
  /** Read from where a lazy loader keeps it */
  lazy: boolean;
  /**
   * The `<img>` that describes the file: the element itself, or its copy in
   * the `<noscript>` when the address came from there. Next.js writes
   * `srcset`, `sizes` and `loading` on the copy alone.
   */
  tag: Element;
}

/** What the image says in `name`: its `<noscript>` copy first, then the placeholder */
export function imageAttribute(el: Element, { tag }: ImageSource, name: string): string | undefined {
  return tag.attribs[name] ?? el.attribs[name];
}

/** What Angular, Vue and Alpine write on the parts of a page they fill in */
const IN_A_FRAMEWORK = [
  ...['ng-repeat', 'ng-if', 'ng-show', 'ng-cloak', 'ng-app', 'ng-controller'],
  ...['v-for', 'v-if', 'v-show', 'v-cloak', 'x-for', 'x-if', 'x-show', 'x-cloak'],
].flatMap((name) => [name, `data-${name}`]);

/** Whether an address is a blank a framework fills in, `{{result.ImageUrl}}`. Where no framework is named, nothing will */
const isUnfilled = ($: CheerioAPI, el: Element, url: string): boolean =>
  url.includes('{{') && [el, ...$(el).parents().toArray()].some(({ attribs }) => IN_A_FRAMEWORK.some((name) => name in attribs));

/** The file an `<img>` shows, or null when it is drawn inline or names none */
export function imageSource($: CheerioAPI, el: Element): ImageSource | null {
  const stated = written(el.attribs['src']);
  const src = stated && isUnfilled($, el, stated) ? null : stated;
  if (src && !PLACEHOLDER_FILE.test(src) && !TINY_COPY.test(src)) return { url: src, lazy: false, tag: el };

  const own = lazySource(el);
  if (own) return { url: own, lazy: true, tag: el };
  const listed = fromSrcset(el, ['srcset']);
  if (listed) return { url: listed, lazy: false, tag: el };
  const picture = $(el).parent('picture');
  for (const source of picture.children('source').toArray()) {
    const lazy = fromSrcset(source, LAZY_SRCSET);
    const url = lazy ?? fromSrcset(source, ['srcset']);
    if (url) return { url, lazy: lazy !== null, tag: el };
  }
  const copy = noscriptCopy($, el);
  if (copy) return { ...copy, lazy: true };
  return src ? { url: src, lazy: false, tag: el } : null;
}
