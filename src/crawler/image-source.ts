/**
 * Which file an `<img>` shows.
 *
 * A lazy loader leaves a placeholder in `src` (a `data:` URI, nothing, or a
 * file named "blank.gif") and the real address in an attribute of its own or
 * in a `<noscript>` copy. The image rules judge the real file. An `<img>`
 * is one image however many places name it, so it gives one address.
 */
import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';

/** Where lazy loaders keep the address: lazysizes, WP Rocket, Lozad, jQuery Lazy, Slick and Shopify's themes */
const LAZY_SRC = ['data-src', 'data-lazy-src', 'data-original', 'data-original-src', 'data-lazy', 'data-ll-src'];
const LAZY_SRCSET = ['data-srcset', 'data-lazy-srcset', 'data-original-set', 'data-ll-srcset'];

/** A file whose name says it only holds the place, "/img/blank.gif" */
const PLACEHOLDER_FILE = /(?:^|\/)(?:blank|spacer|placeholder|transparent|pixel|1x1|lazy(?:[-_]?load(?:er|ing)?)?|loading|loader)(?:[-_.][\w-]*)?\.(?:gif|png|svg|jpe?g|webp)(?:[?#]|$)/i;

/**
 * Every URL in a srcset, without its width or density descriptor. Parsed as
 * WHATWG HTML's "parse a srcset attribute" does: a URL runs to the next
 * whitespace and keeps any comma inside it (image CDNs write
 * `w_800,c_fill`); a comma ends a candidate only at the end of a URL or
 * after its descriptor.
 */
export function srcsetUrls(srcset: string | undefined): string[] {
  if (!srcset) return [];
  const urls: string[] = [];
  let at = 0;
  while (at < srcset.length) {
    // Separators before the candidate
    while (at < srcset.length && /[\s,]/.test(srcset[at])) at++;
    const start = at;
    while (at < srcset.length && !/\s/.test(srcset[at])) at++;
    let url = srcset.slice(start, at);
    if (url.endsWith(',')) {
      // A comma at the end of the URL ends the candidate, which has no descriptor
      url = url.replace(/,+$/, '');
    } else {
      // Skip the descriptor, up to a comma outside parentheses
      let depth = 0;
      while (at < srcset.length && (srcset[at] !== ',' || depth > 0)) {
        if (srcset[at] === '(') depth++;
        else if (srcset[at] === ')') depth = Math.max(0, depth - 1);
        at++;
      }
    }
    if (url) urls.push(url);
  }
  return urls;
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

/** The `<img>` of the `<noscript>` right after or before a placeholder */
function noscriptSource($: CheerioAPI, el: Element): string | null {
  const $box = $(el).parent('picture').length > 0 ? $(el).parent() : $(el);
  for (const $noscript of [$box.next('noscript'), $box.prev('noscript')]) {
    if ($noscript.length === 0) continue;
    // Text to a parser with scripting on, elements to one without
    const copy = cheerio.load($noscript.html() ?? '', { scriptingEnabled: false });
    const img = copy('img').get(0) ?? cheerio.load($noscript.text())('img').get(0);
    const url = img && (address(img.attribs['src']) ?? fromSrcset(img, ['srcset']));
    // A page that alternates placeholder and noscript has another image's copy before this one
    if (url && ($noscript.is($box.next()) || !$noscript.prev().is('img, picture'))) return url;
  }
  return null;
}

export interface ImageSource {
  /** The address as written */
  url: string;
  /** Read from where a lazy loader keeps it */
  lazy: boolean;
}

/** The file an `<img>` shows, or null when it is drawn inline or names none */
export function imageSource($: CheerioAPI, el: Element): ImageSource | null {
  const src = written(el.attribs['src']);
  if (src && !PLACEHOLDER_FILE.test(src)) return { url: src, lazy: false };

  const own = lazySource(el);
  if (own) return { url: own, lazy: true };
  const listed = fromSrcset(el, ['srcset']);
  if (listed) return { url: listed, lazy: false };
  const picture = $(el).parent('picture');
  for (const source of picture.children('source').toArray()) {
    const lazy = fromSrcset(source, LAZY_SRCSET);
    const url = lazy ?? fromSrcset(source, ['srcset']);
    if (url) return { url, lazy: lazy !== null };
  }
  const copy = noscriptSource($, el);
  if (copy) return { url: copy, lazy: true };
  return src ? { url: src, lazy: false } : null;
}
