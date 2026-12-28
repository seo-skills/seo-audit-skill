import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';

/**
 * Characters that take part in text and draw nothing: zero-width spaces and
 * joiners, direction marks, the soft hyphen and the byte order mark.
 * `trim()` keeps all of them but the last, so text made only of them looks
 * like text to a plain emptiness check.
 */
const INVISIBLE = /[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/g;

/** Text as a reader meets it: empty when it holds only spaces and invisible characters */
export function visibleText(text: string | undefined): string {
  if (!text) return '';
  // Joiners shape letters and emoji, so real text keeps them
  return text.replace(INVISIBLE, '').trim() === '' ? '' : text.trim();
}

/** Whether text holds characters but none that anyone can see */
export function isInvisibleOnly(text: string): boolean {
  return text.trim() !== '' && visibleText(text) === '';
}

/** Off the page by its own markup, whatever the stylesheet says */
export const NOT_ON_PAGE = '[hidden], dialog:not([open]), [style*="display:none" i], [style*="display: none" i]';

/**
 * The text of an element a screen reader reads: what `aria-hidden="true"`
 * takes out, such as the word an icon font draws its arrow with, is no name.
 */
export function readText($: CheerioAPI, el: Element): string {
  const node = $(el);
  if (node.find('[aria-hidden="true"]').length === 0) return visibleText(node.text());
  const copy = node.clone();
  copy.find('[aria-hidden="true"]').remove();
  return visibleText(copy.text());
}

/**
 * An id from the page, for between the double quotes of a selector: whatever
 * it holds (React writes `:r1:`), it stays text and cannot end the string.
 */
export function quoted(id: string): string {
  return id.replace(/["\\]/g, '\\$&');
}

/**
 * The level an element has as a heading, or null for one that is none to a
 * screen reader: hidden by its markup, or an `<h3 role="presentation">` that
 * only borrows the look. axe-core's heading-order reads them the same way.
 */
export function headingLevel($: CheerioAPI, el: Element): number | null {
  const role = ($(el).attr('role') ?? '').trim().toLowerCase();
  if (role !== '' && role !== 'heading') return null;
  if ($(el).closest(`[aria-hidden="true"], ${NOT_ON_PAGE}`).length > 0) return null;
  const stated = Number($(el).attr('aria-level'));
  if (Number.isInteger(stated) && stated > 0) return stated;
  const own = /^h([1-6])$/i.exec(el.name)?.[1];
  // A role="heading" without a level is read as level 2 (WAI-ARIA 1.2)
  return own ? Number(own) : 2;
}

/** What a link is called: its label, its text, or what the image or icon inside it says */
export function linkName($: CheerioAPI, el: Element): string {
  const link = $(el);
  const label = visibleText(link.attr('aria-label'));
  if (label) return label;
  for (const id of (link.attr('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)) {
    const text = visibleText($(`[id="${quoted(id)}"]`).first().text());
    if (text) return text;
  }
  const text = visibleText(link.text());
  if (text) return text;
  const inside = link
    .find('img[alt], [aria-label]')
    .toArray()
    .filter((child) => $(child).closest('[aria-hidden="true"]').length === 0)
    .map((child) => visibleText($(child).attr('aria-label') || $(child).attr('alt')))
    .filter(Boolean)
    .join(' ');
  return inside || visibleText(link.attr('title'));
}
