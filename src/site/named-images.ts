/**
 * The images a document names outside the `src` of an `<img>`: every size of a
 * `srcset`, a video's poster, image buttons, images and icons drawn in an
 * `<svg>`, and those only a visitor without scripts gets.
 *
 * They are for the list of files. The image rules read `context.images`, which
 * has the one file each `<img>` shows, and nothing here changes it.
 */
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { FileSource, PageFile } from '../types.js';
import { inTemplate, isTrackingPixel, LAZY_SRCSET, pageImgs, srcsetUrls } from '../crawler/image-source.js';
import { parseHtml } from '../pages/parse-html.js';
import { imageTarget } from './image-checks.js';

/** Asking for each size of each image would take many times the requests of the image checks */
export const SPARE_SIZE = 'not asked: a size in srcset that common screens do not load';
/** A request to it is counted as a visit */
export const TRACKING_PIXEL = 'not asked: a tracking pixel, which counts each request as a visit';

const SRCSETS = ['srcset', ...LAZY_SRCSET];

export function namedImages($: CheerioAPI, baseUrl: string): PageFile[] {
  const found = new Map<string, PageFile>();
  const add = (address: string | undefined, source: FileSource, unasked?: string) => {
    const written = address?.trim();
    // `#icon` is a drawing in the page itself, and `{{…}}` is still to be filled in
    if (!written || /^(?:#|data:)|[{}]/i.test(written) || !URL.canParse(written, baseUrl)) return;
    const url = imageTarget(new URL(written, baseUrl).href);
    if (url && !found.has(url)) found.set(url, { url, kind: 'image', source, ...(unasked && { unasked }) });
  };
  const elements = (selector: string) => ($(selector).toArray() as Element[]).filter((el) => !inTemplate(el));
  const sizes = (el: Element) => {
    for (const name of SRCSETS) for (const address of srcsetUrls(el.attribs[name])) add(address, 'srcset', SPARE_SIZE);
  };

  for (const { attribs } of elements('video[poster]')) add(attribs['poster'], 'poster');
  for (const { attribs } of elements('input[type][src]')) if (attribs['type']!.trim().toLowerCase() === 'image') add(attribs['src'], 'input');
  for (const { attribs } of elements('svg image, svg use')) add(attribs['href'] ?? attribs['xlink:href'], 'svg');
  for (const el of elements('noscript')) {
    const html = $(el).html() ?? '';
    // Text to a parser with scripting on, elements to one without
    const text = /<img\b/i.test(html) ? html : $(el).text();
    if (!/<img\b/i.test(text)) continue;
    for (const img of parseHtml(text, { scriptingEnabled: false })('img').toArray()) add(img.attribs['src'], 'noscript', isTrackingPixel(img) ? TRACKING_PIXEL : undefined);
  }
  for (const img of pageImgs($)) sizes(img);
  for (const source of elements('picture > source')) sizes(source);
  return [...found.values()];
}
