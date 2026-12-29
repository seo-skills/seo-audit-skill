import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { isUnrenderedScriptShell } from '../../pages/script-shell.js';
import { registrableDomain } from '../../crawler/scope.js';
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

/** `text-store-secondary`, `hover:bg-cart`: a utility class names the colour it sets, not the element it is on */
const UTILITY_CLASS = /^(?:[^\s:]+:)*-?(?:text|bg|border|ring|fill|stroke|outline|shadow|divide|decoration|accent|caret|placeholder|from|via)-/;

/**
 * The parts of a shop's page: the elements whose class holds a word such as
 * "cart" as a whole word (`mini-cart`, `cartDrawer`, `cart__items`, not
 * `cartesian`). A drawing says nothing about the page, so an icon of a cart and
 * the parts of a chart are left out, and so are utility classes.
 */
export function shopParts($: CheerioAPI, word: string): Element[] {
  const [first, rest] = [word[0], word.slice(1)];
  const capital = first.toUpperCase();
  const whole = new RegExp(`(?:(?:^|[^a-zA-Z])[${first}${capital}]|[a-z]${capital})${rest}s?(?![a-z])|(?:^|[^a-zA-Z])${word.toUpperCase()}(?![a-z])`);
  return namedWith($, word).filter((el) => {
    const names = ($(el).attr('class') ?? '').split(/\s+/).filter((name) => !UTILITY_CLASS.test(name));
    return names.some((name) => whole.test(name)) && $(el).closest('svg').length === 0;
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

/**
 * Whether a link leads to a site that is not the audited one's. A host under
 * the same registered name (`support.example.com` from `www.example.com`) is
 * the owner's too, whether or not the crawl covers it.
 */
export function leadsToAnotherSite(context: AuditContext, href: string): boolean {
  if (leadsToOwnSite(context, href) !== false) return false;
  const domain = registrableDomain(new URL(href, baseUrlOf(context)).hostname);
  return domain === null || domain !== registrableDomain(new URL(finalUrlOf(context)).hostname);
}

/**
 * Whether the page's links are not known: it is the shell a script fills, no
 * browser rendered it, and it holds no link yet. A short page the server wrote,
 * such as a login form, has links of its own, and they are all it has.
 */
export function linksNeedRender(context: AuditContext): boolean {
  return context.$('a[href]').length === 0 && isUnrenderedScriptShell(context);
}

/** Where a comment or a review is written, and the comments themselves */
export const REPLIES = '#respond, #comments, .comment-respond, .comment-form, .comments-area, .comment-list, form[action*="comment"], form[id*="comment"], form[class*="comment"], form[id*="review"], form[class*="review"]';

/** One customer's review in the widget of a shop */
const CUSTOMER_REVIEW = '[class*="jdgm-rev"], [class*="review-widget"]';

/**
 * Whether an element stands in one of the reviews customers left. A single
 * `itemprop="review"` may be the review the page itself publishes; several are
 * a list of other people's.
 */
function inCustomerReview($: CheerioAPI, el: Element): boolean {
  if ($(el).closest(CUSTOMER_REVIEW).length > 0) return true;
  return $(el).closest('[itemprop~="review"]').length > 0 && $('[itemprop~="review"]').length > 1;
}

/** Whether customers' reviews stand on the page: their words can make a shop's listing as long as an article */
export function showsCustomerReviews($: CheerioAPI): boolean {
  return $(CUSTOMER_REVIEW).length > 0 || $('[itemprop~="review"]').length > 1;
}

/** This many linked headings in one box are the posts it lists */
const MANY_POSTS = 3;

/** Whether a box named after the author holds what they wrote, or a category's posts in the same template, and nobody's name */
function listsPosts($: CheerioAPI, el: Element): boolean {
  if ($(el).find('h1, [rel~="author"], [itemprop~="author"], a[href*="/author/"]').length > 0) return false;
  return $(el).find('h2 a[href], h3 a[href], h4 a[href], a[href] h2, a[href] h3, a[href] h4').length >= MANY_POSTS;
}

/**
 * Whether an element can name the page's author. The site's footer credits the
 * theme ("Built with Storefront", `rel="author"`), and a comment form asks for
 * the visitor's name (`comment-form-author`); a review is its customer's, and a
 * list of posts names no one, whatever its class (`author-more-posts`). An article's own footer is its own.
 */
export function canNameAuthor($: CheerioAPI, el: Element): boolean {
  if ([el, ...$(el).parents('[class*="author"]').toArray()].some((box) => listsPosts($, box))) return false;
  if ($(el).closest(REPLIES).length > 0 || inCustomerReview($, el)) return false;
  const footer = $(el).closest('footer, [role="contentinfo"]');
  return footer.length === 0 || footer.closest('article').length > 0;
}
