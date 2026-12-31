import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { namesConsentWindow } from '../../../pages/consent-window.js';

/** The outermost elements of the cookie dialogs, which a script adds to the page and which are none of its content */
export function cookieDialogs($: CheerioAPI): Set<AnyNode> {
  const named = $('body [id], body [class]')
    .toArray()
    .filter((el): el is Element => el.type === 'tag')
    .filter((el) => [el.attribs['id'] ?? '', ...(el.attribs['class'] ?? '').split(/\s+/)].some((name) => namesConsentWindow(name)))
    // A class on the box around the whole page says what is open, not what the box is
    .filter((el) => $(el).find('main, [role="main"], h1').length === 0);
  return new Set<AnyNode>(named);
}

const HIDDEN = /(?:^|;)\s*display\s*:\s*none/i;
const NOT_TEXT = new Set(['script', 'style', 'noscript']);

/**
 * How many characters of text the body holds, spaces collapsed, without its
 * cookie dialogs.
 *
 * @param shownOnly - Leave out what an inline `display: none` hides, such as a
 *   closed list of countries. Not asked of the HTML as it was served: a page
 *   may hide its content there until its script is ready
 * @param besides - More elements to leave out
 */
export function textLength($: CheerioAPI, shownOnly: boolean, besides: readonly AnyNode[] = []): number {
  const left = new Set([...cookieDialogs($), ...besides]);
  const parts: string[] = [];
  const walk = (node: AnyNode): void => {
    if (node.type === 'text') parts.push(node.data);
    if ('attribs' in node) {
      const tag = node.name.toLowerCase();
      if (NOT_TEXT.has(tag) || left.has(node) || (tag === 'template' && node.attribs['shadowrootmode'] === undefined)) return;
      if (shownOnly && HIDDEN.test(node.attribs['style'] ?? '')) return;
    }
    if ('children' in node) for (const child of node.children) walk(child);
  };
  for (const body of $('body').get()) walk(body);
  return parts.join('').replace(/\s+/g, ' ').trim().length;
}

/** How many links the page holds outside its cookie dialogs */
export function linkCount($: CheerioAPI): number {
  const dialogs = [...cookieDialogs($)] as Element[];
  return $('a[href]').length - $(dialogs).find('a[href]').length;
}
