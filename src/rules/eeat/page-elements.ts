import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { isUnrenderedScriptShell, isWrittenByApplication } from '../../pages/script-shell.js';
import { hasOwnLink } from '../../pages/site-links.js';

export { leadsToAnotherSite, leadsToOwnSite } from '../../pages/site-links.js';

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

/**
 * Whether the page's links are not known: it is the shell a script fills, no
 * browser rendered it, and it holds no link of the site yet. Where it has links to
 * other sites, something must say that a script writes the rest. A short page the server
 * wrote, such as a login form, has links of its own, and they are all it has.
 */
export function linksNeedRender(context: AuditContext): boolean {
  return isUnrenderedScriptShell(context) && !hasOwnLink(context) && (context.$('a[href]').length === 0 || isWrittenByApplication(context));
}

/** What a rule says of a page a protection service sent: it holds none of the site's links */
export const NOT_THE_SITE = 'A bot protection page answered in place of this page, so its links are not known';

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

/** Words of somebody else, with the name of who said them */
const QUOTE = 'blockquote, [class*="quote" i], [class*="testimonial" i]';

/** Whether an element stands in a quotation. A box around the page's own H1 is the page, whatever its class (`format-quote`) */
function inQuote($: CheerioAPI, el: Element): boolean {
  return $(el).closest('blockquote').length > 0 || [el, ...$(el).parents('body *').toArray()].some((box) => $(box).is(QUOTE) && $(box).find('h1').length === 0);
}

/** What stands in a byline's place and names who paid: "Sponsored by" */
const NAMES_SPONSOR = /^\W*(?:(?:sponsored|presented|supported|powered)\s+by|brought\s+to\s+you\s+by|in\s+partnership\s+with|sponsors?)(?!\p{L})/iu;

/**
 * Whether an element can name the page's author. The site's footer credits the
 * theme ("Built with Storefront", `rel="author"`), and a comment form asks for
 * the visitor's name (`comment-form-author`); a review is its customer's, and a
 * list of posts names no one, whatever its class (`author-more-posts`). The name
 * under a quotation is the speaker's. "Sponsored by" names no writer, in a `byline` too. An article's own footer is its own.
 */
export function canNameAuthor($: CheerioAPI, el: Element): boolean {
  if ([el, ...$(el).parents('[class*="author"]').toArray()].some((box) => listsPosts($, box))) return false;
  if (NAMES_SPONSOR.test($(el).text())) return false;
  if ($(el).closest(REPLIES).length > 0 || inCustomerReview($, el) || inQuote($, el)) return false;
  const footer = $(el).closest('footer, [role="contentinfo"]');
  return footer.length === 0 || footer.closest('article').length > 0;
}

/** The line a page prints with its title (who, when, where) is shorter than this many characters */
export const LINE_MAX = 150;
/** A paragraph of this many words is the article's text, and what goes with the title is over */
const PROSE_WORDS = 30;

/**
 * The elements between an H1 and the text of the article, or its next heading.
 *
 * @param pastSubtitle - Whether a second heading may stand between them, as
 *   where the H1 names the section ("News") and the title is an H2
 */
export function underTitle($: CheerioAPI, pastSubtitle = false): Element[] {
  const found: Element[] = [];
  let headingsLeft = -1;
  for (const el of $('body *').toArray()) {
    if (el.type !== 'tag') continue;
    if (el.name === 'h1') headingsLeft = pastSubtitle ? 1 : 0;
    else if (/^h[2-6]$/.test(el.name)) headingsLeft--;
    else if (el.name === 'p' && $(el).text().trim().split(/\s+/).length >= PROSE_WORDS) headingsLeft = -1;
    else if (headingsLeft >= 0 && $(el).closest('h1').length === 0) found.push(el);
  }
  return found.filter((el) => $(el).closest('nav, [role="navigation"], dialog, [role="dialog"]').length === 0);
}
