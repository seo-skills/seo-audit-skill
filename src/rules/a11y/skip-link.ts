import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { isPagePart, PAGE_PART } from '../../pages/page-part.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { inTemplate } from '../../crawler/image-source.js';
import { foldAccents } from '../eeat/fold-accents.js';

/** How a skip link is worded, in the languages the generic link texts are listed in; accents and `ı` folded */
const SKIP_WORDS = [
  /skip\s*(to)?\s*(main)?\s*content/,
  /skip\s*(to)?\s*navigation/,
  /skip\s*nav/,
  /skip\s*to\s*main/,
  /jump\s*to\s*content/,
  /jump\s*to\s*main/,
  /go\s*to\s*(main)?\s*content/,
  /^skip\s+to\s+the\s+(?!(?:\w+\s+)?(?:footer|search|menu|nav\w*)\b)[\w-]+(?:\s+[\w-]+)?$/, // "Skip to the handbook"
  /icerige\s+(gec|atla|git)/, // Turkish
  /(zum|zu\s+den)\s+(haupt)?inhalt/, // German
  /^(?:direkt\s+)?(?:zum|zur|zu\s+den)\s+(?!(?:fuss|footer|suche|menu|navigation|anfang|seitenanfang)\w*\s)[\w-]+\s+springen$/, // "Zum Handbuch springen"
  /(aller|passer|acceder)\s+(directement\s+)?au\s+contenu/, // French
  /(saltar|ir|pasar)\s+(directamente\s+)?al\s+contenido/, // Spanish
  /(vai|salta|passa)\s+(direttamente\s+)?al\s+contenuto/, // Italian
  /(ir|pular|saltar)\s+(diretamente\s+)?para\s+o\s+conteudo/, // Portuguese
];

/** "Jump to navigation": a skip link too, that leads to the menu as it says */
const TO_THE_MENU = /(?:skip|jump|go)\s*to\s*(?:the\s*)?(?:main\s*)?(?:navigation|menu)/;

/** Ids a skip link's target commonly has */
const COMMON_TARGETS = new Set(['main', 'main-content', 'maincontent', 'content', 'page-content', 'primary', 'skip-target']);

/** A skip link is among the first things Tab reaches; a cookie banner can come before one that says what it is */
const FIRST_FOCUSABLE = 5;
const FIRST_FOCUSABLE_NAMED = 10;

/** More stops of the Tab key than this before the content make a page one a skip link helps on, whatever its menu is built of */
const MANY_STOPS = 20;

/** Characters that may lie between the target and the start of the main content: a breadcrumb, a title */
const NEAR = 300;

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, iframe, [tabindex]';
const HIDDEN = '[hidden], [inert], [aria-hidden="true"], template, noscript';
const NAVIGATION = 'nav, [role="navigation"]';
const CHROME_BUT_HEADER = `${NAVIGATION}, footer, aside, [role="contentinfo"]`;
const CHROME = `${CHROME_BUT_HEADER}, header, [role="banner"]`;
const NO_TEXT = new Set(['script', 'style', 'noscript', 'template']);

interface Span {
  /** Place in document order */
  order: number;
  /** Characters of text before the element, and up to its end */
  from: number;
  to: number;
}

/** Where every element of the body starts and ends, counted in characters of text */
function layout($: CheerioAPI): { spans: Map<AnyNode, Span>; total: number } {
  const spans = new Map<AnyNode, Span>();
  let at = 0;
  const open: Array<{ node: AnyNode; done: boolean }> = $('body').first().get().map((node) => ({ node, done: false }));
  while (open.length > 0) {
    const step = open.pop()!;
    const { node } = step;
    if (step.done) {
      spans.get(node)!.to = at;
    } else if (node.type === 'text') {
      at += node.data.replace(/\s+/g, ' ').trim().length;
    } else if ('children' in node && !NO_TEXT.has((node as Element).name)) {
      spans.set(node, { order: spans.size, from: at, to: at });
      open.push({ node, done: true });
      for (let i = node.children.length - 1; i >= 0; i--) open.push({ node: node.children[i], done: false });
    }
  }
  return { spans, total: at };
}

/** `#main` of a link to this page, written as `#main` or with the page's address before it; '' for any other link */
function fragmentHere(href: string, context: AuditContext): string {
  try {
    const url = new URL(href, baseUrlOf(context));
    const page = new URL(finalUrlOf(context));
    if (url.origin + url.pathname + url.search === page.origin + page.pathname + page.search) return url.hash;
  } catch {
    // Not a URL: read as written
  }
  // With a <base> the fragment belongs to another address, and scripts of the page often follow it all the same
  return href.startsWith('#') ? href : '';
}

/** The element `#id` leads to */
function targetOf($: CheerioAPI, href: string): Element | undefined {
  let id = href.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // Not valid percent-encoding: the id as written
  }
  if (!id) return undefined;
  return ($('[id]').toArray().find((el) => $(el).attr('id') === id) ?? $('a[name]').toArray().find((el) => $(el).attr('name') === id)) as Element | undefined;
}

/**
 * Whether following the link lands at the main content, past the navigation.
 *
 * With a `<main>`, the target is it, holds it, or lies at its start; without
 * one, the target is the element holding most of the page's text, or has most
 * of it after it. `named` is a link that says it skips, or leads to an id such
 * as `content`: then the place in the content is not held against it.
 */
function leadsToContent($: CheerioAPI, link: Element, target: Element, named: boolean, page: ReturnType<typeof layout>): boolean {
  const { spans, total } = page;
  const from = spans.get(link);
  const to = spans.get(target);
  // A target around the link, such as `<body id="top">`, or before it skips nothing
  if (!from || !to || to.order <= from.order || $(target).find(link).length > 0) return false;
  const navs = $(NAVIGATION).toArray().flatMap((el) => spans.get(el) ?? []);
  const passedOne = navs.some((nav) => nav.order > from.order && nav.order < to.order);
  // The page's title can stand in the site's header, below the menu: past that menu it starts the content
  const isTitlePastMenu = target.name === 'h1' && passedOne;
  const chrome = isTitlePastMenu ? CHROME_BUT_HEADER : CHROME;
  if ($(target).closest(chrome).filter((_, el) => $(el).closest('main, [role="main"], article').length === 0).length > 0) return false;

  const mains = $('main, [role="main"]').toArray().map((el) => ({ el, span: spans.get(el) }));
  if (mains.some(({ span }) => span)) {
    return mains.some(({ el, span }) => {
      if (!span) return false;
      const inside = el === target || $(el).find(target).length > 0;
      if (inside) return named || to.from - span.from <= NEAR;
      if (to.order > span.order) return false;
      const near = span.from - to.from <= NEAR || (named && $(target).find(el).length > 0);
      // A wrapper around the navigation and the content leaves all of the navigation to go through
      return near && (passedOne || !navs.some((nav) => nav.order > to.order && nav.order < span.order));
    });
  }

  if (named) return true;
  const holds = (to.to - to.from) * 2 >= total;
  // An empty anchor or a heading marks where the content starts
  const marks = (to.to === to.from || /^h[1-6]$/.test(target.name)) && (total - to.from) * 2 >= total;
  return (holds || marks) && (passedOne || !navs.some((nav) => nav.order > to.order && nav.from - to.from <= NEAR));
}

/**
 * Rule: Skip Link
 *
 * Checks for a "skip to content" link that allows keyboard users
 * to bypass repetitive navigation and jump directly to main content.
 *
 * It is told by its place and its target, in any language: one of the first
 * focusable elements, `href="#id"`, and a target that is or holds the main
 * content. Its words ("Skip to content", "İçeriğe geç", "Zum Inhalt
 * springen") only make the reading of its place less strict.
 */
export const skipLinkRule = defineRule({
  id: 'a11y-skip-link',
  name: 'Skip Link',
  description: 'Checks for a link that lets keyboard users jump straight to the main content',
  category: 'a11y',
  weight: 6,
  run: (context: AuditContext) => {
    if (isPagePart(context)) return notMeasured('a11y-skip-link', PAGE_PART, undefined, 'not-applicable');
    // A part of the page React streams after the rest is in its place once it runs
    const $ = withStreamedParts(context.$);

    const nameOf = (el: Element) => $(el).text().replace(/\s+/g, ' ').trim() || $(el).attr('aria-label')?.trim() || '';
    const says = (el: Element, wordings: RegExp[]) =>
      [$(el).text(), $(el).attr('aria-label') ?? ''].some((text) => {
        const folded = foldAccents(text.toLowerCase()).replace(/ı/g, 'i');
        return wordings.some((words) => words.test(folded));
      });
    const saysSkip = (el: Element) => says(el, SKIP_WORDS);

    const focusable = $('body')
      .find(FOCUSABLE)
      .toArray()
      .filter((el) => $(el).attr('type') !== 'hidden' && $(el).attr('tabindex') !== '-1' && $(el).closest(HIDDEN).length === 0) as Element[];

    let skipLinkInfo: { text: string; href: string; isVisible: boolean } | null = null;
    /** The first link that says it skips and does not reach the content */
    let missesContent: { text: string; href: string } | undefined;
    let toMenu: { text: string; href: string } | undefined;
    /** One that reaches the content, but stands past the menu it was to skip */
    let late: { text: string; href: string; stopsBefore: number } | undefined;
    let page: ReturnType<typeof layout> | undefined;
    const hasMenuAfter = (el: Element) => {
      page ??= layout($);
      const { spans } = page;
      const from = spans.get(el)?.order ?? Infinity;
      return $(NAVIGATION).toArray().some((nav) => (spans.get(nav)?.order ?? -1) > from && $(nav).find(FOCUSABLE).length > 0);
    };
    // One that says what it is can come after a long bar at the top, as long as there is a menu left to skip
    for (const [index, el] of focusable.entries()) {
      if (index >= FIRST_FOCUSABLE_NAMED && !saysSkip(el)) continue;
      const $el = $(el);
      const href = $el.attr('href')?.trim() ?? '';
      if (el.name !== 'a') continue;
      // Further on, one that does lead to the content is there, and too late to help
      if (index >= MANY_STOPS) {
        const target = late || missesContent ? undefined : targetOf($, fragmentHere(href, context));
        if (target && leadsToContent($, el, target, true, (page ??= layout($)))) late = { text: nameOf(el), href, stopsBefore: index };
        continue;
      }
      const fragment = fragmentHere(href, context);
      if (fragment && says(el, [TO_THE_MENU])) {
        toMenu ??= { text: nameOf(el), href };
        continue;
      }
      if (!fragment) {
        // Copied with another page's address before the `#`, it leaves this page
        if (href.includes('#') && saysSkip(el)) missesContent ??= { text: nameOf(el), href };
        continue;
      }
      const target = targetOf($, fragment);
      if (!target) {
        if (saysSkip(el)) missesContent ??= { text: nameOf(el), href };
        continue;
      }
      const named = saysSkip(el) || COMMON_TARGETS.has(($(target).attr('id') ?? '').toLowerCase());
      // An entry of the menu that leads to a section of the page is not one
      if (!named && (index >= FIRST_FOCUSABLE || $el.closest(NAVIGATION).length > 0)) continue;
      page ??= layout($);
      if (!leadsToContent($, el, target, named, page)) {
        if (saysSkip(el)) missesContent ??= { text: nameOf(el), href };
        continue;
      }

      if (index >= FIRST_FOCUSABLE_NAMED && !hasMenuAfter(el)) {
        late ??= { text: nameOf(el), href, stopsBefore: index };
        continue;
      }

      // Skip links are often visually hidden but focusable
      const style = $el.attr('style') || '';
      const classes = $el.attr('class') || '';
      const isVisuallyHidden =
        style.includes('position: absolute') ||
        style.includes('left: -') ||
        classes.includes('sr-only') ||
        classes.includes('visually-hidden') ||
        classes.includes('skip-link');
      skipLinkInfo = { text: nameOf(el), href, isVisible: !isVisuallyHidden };
      break;
    }

    // A skip link a script moves the focus for has no target to read
    if (!skipLinkInfo) {
      const scripted = $('[role="link"]').slice(0, 5).toArray().find((el) => $(el).attr('href') === undefined && saysSkip(el as Element)) as Element | undefined;
      if (scripted) skipLinkInfo = { text: nameOf(scripted), href: 'role="link"', isVisible: true };
    }

    // Check if page has main landmark (if so, skip link is less critical)
    const hasMainLandmark = $('main, [role="main"]').length > 0;

    if (skipLinkInfo) {
      return pass('a11y-skip-link', 'Skip link is present', {
        skipLink: skipLinkInfo,
        hasMainLandmark,
      });
    }

    const button = focusable
      .slice(0, MANY_STOPS)
      .find((el) => (el.name === 'button' || $(el).attr('role') === 'button') && saysSkip(el) && !says(el, [TO_THE_MENU]));
    if (button && !missesContent) {
      return notMeasured(
        'a11y-skip-link',
        `"${nameOf(button)}" is a button: where a script moves the focus cannot be read from the HTML`,
        { skipButton: nameOf(button), hasMainLandmark },
        'could-not-verify'
      );
    }

    // Check if page is simple enough to not need skip link
    const navElements = $('nav, [role="navigation"]').length;
    const headerSize = $('header').text().trim().length;
    // A menu can be built of plain boxes: then its links and buttons stand before the content, or fill a page that marks none
    const start = $('main, [role="main"], h1').get(0);
    const stops = focusable.filter((el) => $(el).attr('disabled') === undefined && !inTemplate(el));
    const order = new Map((start ? $('body *').toArray() : []).map((el, at) => [el, at]));
    const before = (el: AnyNode | undefined) => (stop: Element) => order.get(stop)! < (el ? order.get(el as Element)! : -1);
    // A documentation layout puts its sidebar inside <main>: Tab goes through that before the heading too
    const $main = $('main, [role="main"]').first();
    const heading = start === $main.get(0) ? $main.find('h1').get(0) : undefined;
    const inSidebars = new Set($main.find(`aside, [role="complementary"], ${NAVIGATION}`).find(FOCUSABLE).toArray());
    const sidebarStops = stops.filter(before(heading)).filter((el) => inSidebars.has(el)).length;
    const stopsToPass = start ? stops.filter(before(start)).length + sidebarStops : stops.length;
    const isSimplePage = navElements === 0 && headerSize < 100 && stopsToPass <= MANY_STOPS;

    if (isSimplePage) {
      return pass('a11y-skip-link', 'Page is simple enough that skip link may not be needed', {
        hasMainLandmark,
        navElements,
        note: 'Simple pages without navigation may not require skip links',
      });
    }

    return warn(
      'a11y-skip-link',
      missesContent
        ? `The skip link "${missesContent.text}" (${missesContent.href}) does not lead to the main content`
        : late
        ? `The skip link "${late.text}" (${late.href}) comes after the menu, ${late.stopsBefore} stops of the Tab key into the page`
        : toMenu
        ? `The skip link "${toMenu.text}" (${toMenu.href}) leads to the menu, and none leads to the main content`
        : 'No skip link found for keyboard navigation',
      {
        hasMainLandmark,
        ...((missesContent ?? late ?? toMenu) && { skipLink: missesContent ?? late ?? toMenu }),
        recommendation: missesContent
          ? `Mend the link that is there instead of adding a second one: point it at an element with that id ${hasMainLandmark ? 'on or just inside <main>' : 'where the main content starts'}, past the navigation`
          : late
          ? 'Move the skip link that is there to the top of the page, before the menu'
          : hasMainLandmark
          ? sidebarStops > 0
            ? 'Add a skip link pointing past the navigation inside your <main> element, to where the content starts'
            : 'Add a skip link pointing to your <main> element'
          : 'Add <main> landmark and a skip link at the top of the page',
        ...(!missesContent && !late && { example: '<a href="#main" class="skip-link">Skip to content</a>' }),
      }
    );
  },
});
