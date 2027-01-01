import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { isConsentWindow } from '../../../pages/consent-window.js';
import { oncePerDocument } from '../../../pages/page-document.js';

/** Elements that are not the page's main content: code and chrome */
const CODE_AND_CHROME =
  'script, style, noscript, nav, footer, header, aside, ' +
  '[role="navigation"], [role="banner"], [role="contentinfo"], ' +
  '.nav, .navigation, .footer, .header, ' +
  '[role="complementary"], .widget-area, #respond, .comment-respond, .comment-form';

/** What a header inside the content may be as well, and is then no part of it */
const OTHER_CHROME = 'nav, footer, aside, [role="navigation"], [role="contentinfo"], .nav, .navigation, .footer, [role="complementary"], [aria-hidden="true"]';

/** Those, and hidden copy */
export const NON_CONTENT_SELECTOR = `${CODE_AND_CHROME}, [aria-hidden="true"]`;

/** What a card, a table or an article calls its own last row, which is content */
const OWN_FOOTER = /^(?:card|entry|article|post|product|item|modal|table|panel|quote|section|content)[-_]/;

/**
 * What page furniture a class or an id names, where the page has no element for it.
 * `no-footer-ad`, `content-and-sidebar` say something about the page, and
 * `lg:w-sidebar`, `bg-footer` about its looks.
 */
const SPEAKS_OF_IT = /:|(?:^|[-_])(?:no|has|with|without|and)[-_]|(?:list|grid|content|main|layout|page)__|^(?:bg|text|border)[-_]/;
const namesSidebar = (name: string): boolean => /(?:^|[-_])side-?bar(?:$|[-_])/.test(name) && !SPEAKS_OF_IT.test(name);
const HEADER = /^(?:(?:site|main|global|top)-?)?header$/;
function namesMenuOrFooter(name: string): boolean {
  if (SPEAKS_OF_IT.test(name)) return false;
  if (HEADER.test(name) || name === 'masthead') return true;
  if (/^cookie[-_]?law(?:$|[-_])/.test(name)) return true;
  if (/^(?:push|mobile|mega|side|hamburger)[-_]?menu(?:$|[-_])|^off-?canvas(?:$|[-_])/.test(name)) return true;
  return (/^footer(?:$|[-_])|[-_]footer$/.test(name)) && !OWN_FOOTER.test(name);
}

/**
 * Windows and forms that are off the page until a click or a script asks for
 * them. `hidden` alone decides nothing: a documentation page keeps each closed
 * example under it, and a streamed page the text its script is about to place.
 */
const CLOSED = '[popover], dialog:not([open]), [role="dialog"][hidden], [role="alertdialog"][hidden], form[hidden], [hidden] form';
/** What a `hidden` box is called that shows over the page or beside it, not in its text */
const WINDOW = /(?:^|[-_])(?:banner|modal|dialog|pop-?up|popover|drawer|toast|cookies?|consent|gdpr)(?:$|[-_])/;

/** The panels of a tab set or an accordion: closed or not, they hold the page's own text */
export const PANEL =
  '[role="tabpanel"], [class*="tab-pane"], [class*="tabpanel"], [class*="tab-content"], [class*="tab-group"], [class*="accordion"], [class*="collapse"], details';

/** Those of them that name the whole set, with its panels inside; `border-collapse` is the look of a table, `sidebar-collapse` of a page */
const PANEL_SET = '[class*="tab-content"], [class*="tab-group"], [class*="accordion"], [class*="collapse"]:not([class*="border-collapse"], [class*="sidebar-collapse"])';
/** What names one panel */
const ONE_PANEL = '[role="tabpanel"], [class*="tab-pane"], [class*="tabpanel"], details';

/** What Vue, Angular and Alpine keep off the screen until their script has drawn it */
export const CLOAK = '[v-cloak], [x-cloak], [ng-cloak], [data-ng-cloak], .ng-cloak';

/** Boxes whose `{{ }}` a visitor does not see as it is served: cloaked, hidden inline, or under a condition of Vue, Alpine or Angular */
export const UNDRAWN = `${CLOAK}, [style*="display:none" i], [style*="display: none" i], [v-if], [v-else-if], [v-else], [v-show], [x-if], [x-show], [ng-if], [ng-show], [data-ng-if], [data-ng-show]`;

/** Running text of this length is the page's own, whatever its box is called */
const RUNNING_WORDS = 100;

const wordsIn = (text: string): number => text.split(/\s+/).filter(Boolean).length;

/** Words in the paragraphs of a sentence or more */
function runningWords($: CheerioAPI, el: Element): number {
  let total = 0;
  $(el).find('p').each((_, p) => {
    const words = wordsIn($(p).text());
    if (words >= 15) total += words;
  });
  return total;
}

/** Whether a box holds the page's title or its main content, or a text of its own */
const holdsContent = ($: CheerioAPI, el: Element): boolean =>
  $(el).find('main, [role="main"], h1').length > 0 || runningWords($, el) >= RUNNING_WORDS;

/**
 * The boxes a script has not drawn yet: cloaked, with `{{ }}` where the words
 * will be. A cloak alone says nothing, for Alpine puts it on ready text too,
 * and one around half the page or its title is around the page itself.
 */
export const undrawnTemplates = oncePerDocument(($: CheerioAPI): readonly Element[] => {
  const boxes = ($(CLOAK).get() as Element[]).filter((el) => $(el).text().includes('{{') && !holdsContent($, el));
  if (boxes.length === 0) return boxes;
  const words = wordsIn(bodyTextWithout($, NON_CONTENT_SELECTOR));
  return boxes.filter((el) => wordsIn(textOf([el], new Set())) < words / 2);
});

/** Whether nearly all an element says is links: a menu, on a page that names none */
export function isLinkList($: CheerioAPI, el: Element): boolean {
  const code = new Set<AnyNode>($(el).find('script, style, noscript').get());
  const all = wordsIn(textOf([el], code));
  // Links do not nest, but a button may hold one
  const links = $(el).find('a, button').toArray().filter((link) => $(link).parents('a, button').length === 0);
  return all > 0 && wordsIn(links.map((link) => textOf([link], code)).join(' ')) >= all * 0.8;
}

/** Whether a header inside the page's content says something of its own: a title, a signature, first lines. A logo and a menu do not */
function isOwnHeader($: CheerioAPI, el: Element): boolean {
  if (/(?:^|\s)(?:site|page|global|top|main)-?header(?:\s|$)/i.test(el.attribs.class ?? '') || el.attribs.role === 'banner') return false;
  return !isLinkList($, el);
}

/** What a header that is the menu of its page is called too: `header navigation-scroll` */
const NAMES_MENU = /(?:^|[-_])(?:nav|navbar|navigation|menu)(?:$|[-_])/;

/** Links a page of links has at least */
const INDEX_LINKS = 15;

/**
 * The menus inside `main`, or the body of a page without one, that stand before the box of the title: documentation
 * themes put the list of all pages there, in a plain `<div>`. Only what comes
 * before the H1's box is read, and only where that box holds a text: the list
 * an index page is about follows its title.
 */
function menusBeforeTitle($: CheerioAPI, main: AnyNode, dropped: ReadonlySet<AnyNode>): AnyNode[] {
  const title = $(main).find('h1').get(0);
  const menus: AnyNode[] = [];
  for (let at: AnyNode | null = title ?? null; at && at !== main; at = at.parent) {
    for (let beside = at.prev; beside; beside = beside.prev) {
      if (beside.type !== 'tag' || dropped.has(beside) || $(beside).find('a[href]').length < INDEX_LINKS || !isLinkList($, beside)) continue;
      if ($(at).find('p').length > 0) menus.push(beside);
    }
  }
  return menus;
}

/** Hidden boxes that explain a word of the text when it is pointed at: a glossary repeated on every page is not its length */
function hiddenTooltips($: CheerioAPI): Element[] {
  const hidden = $('[hidden][id], [hidden][role="tooltip"]').get() as Element[];
  if (hidden.length === 0) return hidden;
  const describing = new Set($('[aria-describedby]').get().flatMap((el) => $(el).attr('aria-describedby')!.split(/\s+/)));
  return hidden.filter(({ attribs }) => attribs.role === 'tooltip' || describing.has(attribs.id!));
}

/** The copy of a slide that a carousel makes to run in a circle: `slick-cloned`, `swiper-slide-duplicate` */
const SLIDE_COPY = '[class*="clone"], [class*="duplicate"]';

const namesOf = (el: Element): string[] => `${el.attribs.class ?? ''} ${el.attribs.id ?? ''}`.toLowerCase().split(/\s+/);

/** Whether a set of panels stands in a window, such as the choices of a cookie notice. A box around the page's title is none, and neither is a `link-banner` in its text */
const inWindow = ($: CheerioAPI, set: Element): boolean =>
  ($(set).parentsUntil('body').get() as Element[]).some(
    (box) => namesOf(box).some((name) => WINDOW.test(name.replace(/banner/g, ''))) && !$(box).is('main') && $(box).find('main, [role="main"], h1').length === 0
  );

/** Whether most of what a panel says is a form's: of the forms for each subject a visitor opens one, and their labels are no text */
function isFormPanel($: CheerioAPI, el: Element): boolean {
  const code = new Set<AnyNode>($(el).find('script, style, noscript').get());
  return wordsIn(textOf($(el).find('form').get(), code)) > wordsIn(textOf([el], code)) / 2;
}

/**
 * The boxes `aria-hidden` closes that are the panels of an accordion or a tab
 * set, whose text a click shows. An icon, a menu, a window, a form, the copy of
 * a slide or of a title are none, though they stand in one.
 */
function closedPanels($: CheerioAPI): Element[] {
  /** What each set shows while its panels are closed */
  const shown = new Map<Element, string>();
  const plain = (text: string): string => ` ${text.replace(/\s+/g, ' ').trim()} `;
  return ($('[aria-hidden="true"]').get() as Element[]).filter((el) => {
    if (!BLOCK.has(el.name) || el.name === 'button' || $(el).is(CODE_AND_CHROME)) return false;
    if (namesOf(el).some((name) => WINDOW.test(name) || /icon/.test(name))) return false;
    const around = $(el).parentsUntil('body').filter(`${PANEL_SET}, ${ONE_PANEL}`).get() as Element[];
    // Inside an open tab or a `<details>` such a box is a drawing or a second copy: only what lies in an accordion is its panel
    if (!$(el).is(`${PANEL_SET}, ${ONE_PANEL}`) && !(around.length > 0 && $(around[0]).is(PANEL_SET))) return false;
    if ($(el).closest(`${CLOSED}, [role="dialog"], [role="alertdialog"], ${SLIDE_COPY}`).length > 0) return false;
    if (inWindow($, around.at(-1) ?? el) || isLinkList($, el) || isFormPanel($, el)) return false;
    if (around.length === 0) return true;
    const set = around[0];
    if (!shown.has(set)) shown.set(set, plain(textOf([set], new Set<AnyNode>($(set).find('script, style, noscript, [aria-hidden="true"]').get()))));
    return !shown.get(set)!.includes(plain(writtenText($, el)));
  });
}

/**
 * The elements that are not the page's own content: what
 * {@link NON_CONTENT_SELECTOR} matches, boxes that are closed or not drawn yet,
 * those whose class or id says menu, sidebar or footer, and the link lists that stand beside the page's one
 * `<main>` or, inside it, before the box of its title. Many sites build their chrome from plain `<div>`s: on a Turkish news
 * site it was 420 words of every page, enough for an empty one to pass.
 *
 * A name alone does not settle it: a box that holds the `<main>`, the H1 or
 * running text is kept.
 */
export const nonContentElements = oncePerDocument(($: CheerioAPI): ReadonlySet<AnyNode> => {
  const dropped = new Set<AnyNode>($(NON_CONTENT_SELECTOR).get());
  // The header of an article or a section is its title and its first lines, not the site's
  const ownHeaders = new Set<AnyNode>();
  for (const el of $(':is(main, [role="main"], article) :is(header, .header, #header)').get() as Element[]) {
    if (!isOwnHeader($, el) || (el.name !== 'header' && namesOf(el).some((name) => NAMES_MENU.test(name)))) continue;
    // `Terminal window`, `src/main.js`: the label of a code box is no more text than its code
    if (el.name === 'figcaption' && $(el).parent().find('pre').length > 0) continue;
    ownHeaders.add(el);
    if (!$(el).is(OTHER_CHROME)) dropped.delete(el);
  }
  for (const el of closedPanels($)) dropped.delete(el);
  const inDropped = (el: AnyNode): boolean => {
    for (let at = el.parent; at; at = at.parent) if (dropped.has(at)) return true;
    return false;
  };

  const windows = ($('[hidden][class], [hidden][id]').get() as Element[]).filter(({ attribs }) =>
    `${attribs.class ?? ''} ${attribs.id ?? ''}`.toLowerCase().split(/\s+/).some((name) => WINDOW.test(name))
  );
  const closed = [...($(CLOSED).get() as Element[]), ...windows].filter((box) => !holdsContent($, box) && $(box).closest(PANEL).length === 0);
  for (const el of [...closed, ...undrawnTemplates($), ...hiddenTooltips($)]) dropped.add(el);

  let words: number | undefined;
  /** Boxes named for a sidebar that hold half the page: what is in them is the content, whatever it is called */
  const kept = new Set<AnyNode>();
  const inKept = (el: AnyNode): boolean => {
    for (let at = el.parent; at; at = at.parent) if (kept.has(at)) return true;
    return false;
  };
  for (const el of $('body [class], body [id]').get() as Element[]) {
    // The id of a heading or a link is made from its words: "footer-card"
    if (/^(?:h[1-6]|p|a|main)$/.test(el.name)) continue;
    const names = `${el.attribs.class ?? ''} ${el.attribs.id ?? ''}`.toLowerCase().split(/\s+/);
    const banner = isConsentWindow($, el);
    const furniture = banner || names.some((name) => namesMenuOrFooter(name) && !(HEADER.test(name) && ownHeaders.has(el)));
    if (!furniture && !names.some(namesSidebar)) continue;
    if (dropped.has(el) || inDropped(el) || $(el).find('main, [role="main"], h1').length > 0) continue;
    const hasText = !banner && runningWords($, el) >= RUNNING_WORDS;
    if (hasText && furniture) continue;
    if (!furniture) {
      // `product-list__side-bar` is the list beside a sidebar: what holds half the page is not its side
      words ??= wordsIn(bodyTextWithout($, NON_CONTENT_SELECTOR));
      if (inKept(el)) continue;
      if (wordsIn(textOf([el], dropped)) >= words / 2) {
        kept.add(el);
        continue;
      }
      if (hasText) continue;
    }
    dropped.add(el);
  }

  const mains = $('main, [role="main"]').get();
  if (mains.length === 1) {
    for (let at: AnyNode = mains[0]; at.parent && !('name' in at && at.name === 'body'); at = at.parent as AnyNode) {
      for (const beside of at.parent.children as AnyNode[]) {
        if (beside !== at && beside.type === 'tag' && !dropped.has(beside) && isLinkList($, beside)) dropped.add(beside);
      }
    }
  }
  const content = mains.length === 0 ? $('body').get(0) : mains.length === 1 ? mains[0] : undefined;
  if (content) for (const menu of menusBeforeTitle($, content, dropped)) dropped.add(menu);
  return dropped;
});

/** Whether an element belongs to the page's own content, as {@link extractMainContent} reads it */
export function inMainContent($: CheerioAPI, el: AnyNode): boolean {
  const dropped = nonContentElements($);
  for (let at: AnyNode | null = el; at; at = at.parent) if (dropped.has(at)) return false;
  return true;
}

/** Elements a browser puts on a line or in a cell of their own */
export const BLOCK = new Set(
  ('address article aside blockquote br button dd details dialog div dl dt fieldset figcaption figure footer form ' +
    'h1 h2 h3 h4 h5 h6 header hr li main nav ol option p pre section summary table tbody td tfoot th thead tr ul').split(' ')
);

/**
 * The body's text without the elements `selector` matches, with a space
 * around every block element. The page is read in place: copying a body to cut
 * elements out of the copy cost more than the whole walk.
 */
export function bodyTextWithout($: CheerioAPI, selector: string): string {
  return textOf($('body').get().flatMap((body) => body.children), new Set<AnyNode>($(selector).get()));
}

/** A `<template>` shows nothing until a script copies it out, unless it is a declarative shadow root */
const isInertTemplate = (node: AnyNode): boolean => 'attribs' in node && node.name === 'template' && node.attribs.shadowrootmode === undefined;

/** What stands inside is for browsers without frames */
const isFrame = (node: AnyNode): boolean => 'name' in node && (node.name === 'iframe' || node.name === 'noframes');

function textOf(roots: readonly AnyNode[], dropped: ReadonlySet<AnyNode>): string {
  const parts: string[] = [];
  const walk = (nodes: readonly AnyNode[]): void => {
    for (const node of nodes) {
      if (dropped.has(node) || isInertTemplate(node) || isFrame(node)) continue;
      if (node.type === 'text') parts.push(node.data);
      else if ('children' in node) {
        // Two cells or list items are two words, though no space divides them
        const block = 'name' in node && BLOCK.has(node.name);
        if (block) parts.push(' ');
        walk(node.children);
        if (block) parts.push(' ');
      }
    }
  };
  walk(roots);
  return parts.join('');
}

/** One element's text without code, style sheets and templates, which `.text()` returns too */
export function writtenText($: CheerioAPI, el: AnyNode): string {
  return textOf([el], new Set<AnyNode>($(el).find('script, style, noscript').get()));
}

/** The page's own content, without what `selector` matches and the elements of `besides` */
export function mainContentWithout($: CheerioAPI, selector: string, besides: Iterable<AnyNode> = []): string {
  const dropped = new Set<AnyNode>([...nonContentElements($), ...(selector ? $(selector).get() : []), ...besides]);
  return textOf($('body').get().flatMap((body) => body.children), dropped).trim();
}

/**
 * Extract readable text content from page body
 * Excludes: scripts, styles, navigation, headers, footers.
 * Read once per document: six rules and the score caps ask for it.
 */
export const extractMainContent = oncePerDocument(($: CheerioAPI): string => mainContentWithout($, ''));

/**
 * Matches URLs, bare domains and email addresses.
 *
 * Tokenizing these produces meaningless fragments: "dailyadvent.com" becomes
 * ["dailyadvent", "com"], which inflates "com" into a top keyword on any page
 * that prints its own domain a few times.
 */
const URL_PATTERN =
  /\bhttps?:\/\/\S+|\bwww\.\S+|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|co|ai|app|dev|tv|me|info|biz|edu|gov|mil|int|eu|uk|de|fr|es|it|nl|ru|jp|cn|br|in|au|ca|ch|se|no|fi|dk|pl|tr)\b(?:\/\S*)?/gi;

const EMAIL_PATTERN = /\b[^\s@]+@[^\s@]+\.[a-z]{2,}\b/gi;

/**
 * Remove URLs, bare domains and emails from text.
 *
 * Only used for keyword frequency analysis — word counts and readability
 * scores still count URLs as text, which is the correct behaviour there.
 */
export function stripUrls(text: string): string {
  return text.replace(EMAIL_PATTERN, ' ').replace(URL_PATTERN, ' ');
}

/** Characters that show nothing and stand inside a word: a soft hyphen, and the zero-width space, joiners and byte order mark */
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;

/**
 * Tokenize text into words
 *
 * A word is a run of letters, combining marks, digits or `_`, in any script.
 * `\w` is ASCII-only in JavaScript, so the old `[^\w\s]` deleted every
 * Cyrillic letter and cut accented words in two: a 400-word Russian page
 * counted as 18 words (issue #17). Plain ASCII text tokenizes exactly as before.
 * A soft hyphen says where a word may break at the end of a line, and is no end of it.
 */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(INVISIBLE, '')
    .replace(/[^\p{L}\p{M}\p{N}_\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 0);
}

/** The page's declared language (`<html lang>`), lowercased, or null */
export function declaredLanguage($: CheerioAPI): string | null {
  const lang = ($('html').attr('lang') ?? '').trim().toLowerCase();
  return lang || null;
}

/** Share of words below which a page is not read as English */
const ENGLISH_ASCII_SHARE = 0.9;

/**
 * Whether measures calibrated for English apply to this page: the Flesch
 * reading-ease formula and the English stopword list.
 *
 * A declared language other than English (`ru`, `es`, `pt-BR`) settles it.
 * Otherwise the words decide: English text is almost entirely ASCII, so a page
 * is read as English when at least 90% of its words are. That also catches a
 * Russian page whose template says `lang="en"`.
 */
export function readsAsEnglish($: CheerioAPI, words: string[]): boolean {
  const lang = declaredLanguage($);
  if (lang && lang !== 'en' && !lang.startsWith('en-')) return false;
  if (words.length === 0) return true;
  const ascii = words.filter((word) => /^[\x00-\x7f]+$/.test(word)).length;
  return ascii / words.length >= ENGLISH_ASCII_SHARE;
}

/** Why {@link readsAsEnglish} said no, as the end of a sentence: the language the page declares, or its words where it declares English or none */
export function notEnglishBecause($: CheerioAPI): string {
  const lang = declaredLanguage($);
  if (lang && lang !== 'en' && !lang.startsWith('en-')) return `this page is not in English (lang="${lang}")`;
  return `the text of this page does not read as English${lang ? `, though it declares lang="${lang}"` : ''}`;
}

/**
 * Count words in text
 */
export function countWords(text: string): number {
  // `match` first: a page of any other script never makes a segmenter
  const unspaced = text.match(UNSPACED)?.reduce((total, run) => total + wordsOfRun(run), 0) ?? 0;
  return unspaced + tokenize(unspaced === 0 ? text : text.replace(UNSPACED, ' ')).length;
}

/** Scripts written without spaces between words: Chinese, Japanese, Thai, Lao, Khmer, Burmese */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]+/gu;

let segmenter: Intl.Segmenter | undefined;

function wordsOfRun(run: string): number {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'word' });
  let words = 0;
  for (const part of segmenter.segment(run)) if (part.isWordLike) words++;
  return words;
}

/**
 * Count sentences in text
 * Splits on sentence-ending punctuation; the points in "£5.50" and "v2.1" end nothing
 */
export function countSentences(text: string): number {
  const sentences = text.split(/[.!?]+(?!\d)/).filter((s) => s.trim().length > 0);
  return Math.max(1, sentences.length);
}

/**
 * Calculate word frequency map
 * Returns map of word -> count
 */
export function getWordFrequency(words: string[]): Map<string, number> {
  const frequency = new Map<string, number>();
  for (const word of words) {
    const count = frequency.get(word) || 0;
    frequency.set(word, count + 1);
  }
  return frequency;
}

/** Share of the words inside links from which a page is an index, not a text with links */
const INDEX_SHARE = 0.5;
/** A paragraph of this many words that ends as a sentence is writing, though the card around it is one link */
const SENTENCE_WORDS = 8;

/**
 * How much of the page's own content is links: an index of guides, a wall of
 * teasers. A link's words are counted once, however it is nested. Paragraphs of
 * full sentences are the page's writing also where the whole card is the link.
 */
export const linkShare = oncePerDocument(($: CheerioAPI): { links: number; share: number } => {
  const dropped = nonContentElements($);
  const links = $('body a[href]').toArray().filter((el) => inMainContent($, el) && !($(el).attr('href') ?? '').startsWith('#'));
  const words = countWords(extractMainContent($));
  const written = $('a[href] p').toArray().filter((p) => {
    const text = $(p).text().trim();
    return /[.!?]["'”’)]*$/.test(text) && countWords(text) >= SENTENCE_WORDS;
  });
  const linkText = new Set<AnyNode>([...dropped, ...written]);
  return { links: links.length, share: words === 0 ? 0 : countWords(links.map((el) => textOf([el], linkText)).join(' ')) / words };
});

/** Whether the page's content is an index of links */
export function isLinkIndex($: CheerioAPI): boolean {
  const { links, share } = linkShare($);
  return links >= INDEX_LINKS && share >= INDEX_SHARE;
}
