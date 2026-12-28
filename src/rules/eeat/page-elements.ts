import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';

/**
 * The elements whose class or id holds a word at the start of a word: "member"
 * is in `member-logos` and `trustMember`, not in `remember-me`, "review" not in
 * `preview`, "chat" not in `snapchat`. The page's own `<html>` and `<body>` say what
 * kind of template it is, not what is on it, and are left out.
 */
export function namedWith($: CheerioAPI, word: string, attribute: 'class' | 'id' = 'class'): Element[] {
  const afterSign = new RegExp(`(?:^|[^a-zA-Z])${word}`, 'i');
  const inCamelCase = new RegExp(`[a-z]${word[0].toUpperCase()}${word.slice(1)}`);
  return $(`[${attribute}*="${word}" i]`)
    .toArray()
    .filter((el): el is Element => {
      const name = $(el).attr(attribute) ?? '';
      return el.type === 'tag' && el.name !== 'body' && el.name !== 'html' && (afterSign.test(name) || inCamelCase.test(name));
    });
}

const withoutWww = (host: string): string => host.replace(/^www\./, '');

/** Whether a link leads to the audited site, written as a path or in full; null when it leads to no page */
export function leadsToOwnSite(context: AuditContext, href: string): boolean | null {
  try {
    const target = new URL(href, baseUrlOf(context));
    if (!/^https?:$/.test(target.protocol)) return null;
    return withoutWww(target.host) === withoutWww(new URL(finalUrlOf(context)).host) || context.isInternalHost?.(target.host) === true;
  } catch {
    return null;
  }
}

/** Where a comment or a review is written, and the comments themselves */
export const REPLIES = '#respond, #comments, .comment-respond, .comment-form, .comments-area, .comment-list, form[action*="comment"], form[id*="comment"], form[class*="comment"], form[id*="review"], form[class*="review"]';

/**
 * Whether an element can name the page's author. The site's footer credits the
 * theme ("Built with Storefront", `rel="author"`), and a comment form asks for
 * the visitor's name (`comment-form-author`). An article's own footer is its own.
 */
export function canNameAuthor($: CheerioAPI, el: Element): boolean {
  if ($(el).closest(REPLIES).length > 0) return false;
  const footer = $(el).closest('footer, [role="contentinfo"]');
  return footer.length === 0 || footer.closest('article').length > 0;
}
