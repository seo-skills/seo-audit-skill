import type { AuditContext } from '../../types.js';
import type { Element } from 'domhandler';
import { LAZY_SRCSET, imageAttribute, imageSource } from '../../crawler/image-source.js';
import { baseUrlOf } from '../../crawler/url-filter.js';

/** Whether an `<img>` lists its sizes, in `srcset` or where a lazy loader keeps it */
const hasSrcset = ({ attribs }: Element): boolean => ['srcset', ...LAZY_SRCSET].some((name) => name in attribs);

const inPicture = (tag: Element): boolean => {
  for (let at = tag.parent; at; at = at.parent) if ('name' in at && at.name === 'picture') return true;
  return false;
};

/** How many images of the page use each technique, a lazy image's `<noscript>` copy read as the image */
export function responsiveTechniques({ $ }: AuditContext): { pictures: number; withSrcset: number; withSizes: number } {
  const count = { pictures: $('picture').length, withSrcset: 0, withSizes: 0 };
  $('img').each((_, el) => {
    const tag = imageSource($, el)?.tag ?? el;
    if (hasSrcset(tag)) count.withSrcset++;
    if ('sizes' in tag.attribs) count.withSizes++;
    if (tag !== el && inPicture(tag)) count.pictures++;
  });
  return count;
}

/** What the `<img>` tags of one image URL say, where the image list says nothing */
export interface ImageMarkup {
  /** Sized or taken out of the flow by its own style, so its load moves nothing */
  held: boolean;
  /** `srcset`, or a `<picture>` around it, on the tag that names the file */
  responsive: boolean;
  /** Inside the page's header or navigation */
  inChrome: boolean;
}

/**
 * Tags by the resolved URL the image list uses. A URL used twice must hold in
 * both places: where it has no `srcset`, every screen loads that one file. A
 * placeholder and its `<noscript>` copy are one image, not two uses.
 */
export function imageMarkup(context: AuditContext): Map<string, ImageMarkup> {
  const { $ } = context;
  const base = baseUrlOf(context);
  const found = new Map<string, ImageMarkup>();
  $('img').each((_, el) => {
    const img = $(el);
    const source = imageSource($, el);
    if (!source) return;
    let src = source.url;
    try {
      src = new URL(src, base).href;
    } catch {
      return;
    }
    const style = imageAttribute(el, source, 'style') ?? '';
    const own: ImageMarkup = {
      held:
        /(?:^|;)\s*position\s*:\s*(?:absolute|fixed)/i.test(style) ||
        (/(?:^|;)\s*width\s*:\s*[\d.]/i.test(style) && /(?:^|;)\s*(?:height\s*:\s*[\d.]|aspect-ratio\s*:)/i.test(style)),
      responsive: hasSrcset(source.tag) || inPicture(source.tag),
      inChrome: img.closest('header, nav, [role="banner"], [role="navigation"]').length > 0,
    };
    const seen = found.get(src);
    found.set(src, seen ? {
      held: seen.held && own.held,
      responsive: seen.responsive && own.responsive,
      inChrome: seen.inChrome && own.inChrome,
    } : own);
  });
  return found;
}
