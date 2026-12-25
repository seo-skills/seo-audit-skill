import type { AuditContext } from '../../types.js';
import { baseUrlOf } from '../../crawler/url-filter.js';

/** What the `<img>` tags of one image URL say, where the image list says nothing */
export interface ImageMarkup {
  /** Sized or taken out of the flow by its own style, so its load moves nothing */
  held: boolean;
  /** `srcset`, or a `<picture>` around it */
  responsive: boolean;
  /** Inside the page's header or navigation */
  inChrome: boolean;
}

/** Tags by the resolved URL the image list uses; a URL used twice must hold in both places */
export function imageMarkup(context: AuditContext): Map<string, ImageMarkup> {
  const { $ } = context;
  const base = baseUrlOf(context);
  const found = new Map<string, ImageMarkup>();
  $('img[src]').each((_, el) => {
    const img = $(el);
    let src = img.attr('src')!.trim();
    try {
      src = new URL(src, base).href;
    } catch {
      return;
    }
    const style = img.attr('style') ?? '';
    const own: ImageMarkup = {
      held:
        /(?:^|;)\s*position\s*:\s*(?:absolute|fixed)/i.test(style) ||
        (/(?:^|;)\s*width\s*:\s*[\d.]/i.test(style) && /(?:^|;)\s*(?:height\s*:\s*[\d.]|aspect-ratio\s*:)/i.test(style)),
      responsive: img.attr('srcset') !== undefined || img.closest('picture').length > 0,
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
