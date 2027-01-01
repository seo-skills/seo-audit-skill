import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { inTemplate } from '../../crawler/image-source.js';
import { oncePerDocument } from '../../pages/page-document.js';
import { writtenText } from '../../pages/written-text.js';
import { cssByScope, scopeOf, type StyleScope } from '../../pages/page-styles.js';
import { isDrawn } from '../images/css-box.js';
import { topLevelRules } from '../mobile/markup.js';
import { isHreflangCode } from '../i18n/language-tag.js';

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

/** Not drawn by its own markup, whatever the stylesheet says */
export const NOT_DRAWN = '[hidden], [style*="display:none" i], [style*="display: none" i]';

/** Off the page by its own markup: that, or a dialog nobody has opened */
export const NOT_ON_PAGE = `dialog:not([open]), ${NOT_DRAWN}`;

/**
 * Whether an element is off the page by its markup: under `NOT_ON_PAGE`, or
 * in a `<template>`, which no selector tells, since its content is a document
 * of its own.
 */
export function isOffPage(_$: CheerioAPI, el: Element): boolean {
  // Read from the attributes: asked of every link of a page, the selector is most of what the rule costs
  for (let at: AnyNode | null = el; at && 'attribs' in at; at = at.parent) {
    const { hidden, open, style } = at.attribs;
    if (hidden !== undefined || (at.name === 'dialog' && open === undefined) || (style !== undefined && /display: ?none/i.test(style))) return true;
  }
  return inTemplate(el);
}

/** What an inline style makes invisible, box and all its controls; a part inside may be made visible again */
const SETS_VISIBILITY = /(?:^|;)\s*visibility\s*:\s*([a-z]+)/i;

/** Whether inline `visibility: hidden` holds for an element: nobody sees it, no screen reader reads it and Tab passes it by */
export function isInvisible($: CheerioAPI, el: Element): boolean {
  for (const node of [el, ...$(el).parents().toArray()]) {
    const value = SETS_VISIBILITY.exec(node.attribs['style'] ?? '')?.[1]?.toLowerCase();
    if (value) return value === 'hidden' || value === 'collapse';
  }
  return false;
}

/** Drawn for screen readers alone: the names Bootstrap, Tailwind CSS, WordPress and Elementor give it, with or without a utility's `u-` */
export const FOR_SCREEN_READERS =
  '.visually-hidden, .visuallyhidden, .sr-only, .screen-reader-text, .u-sr-only, .u-visually-hidden, .elementor-screen-only';

/** Tailwind's `md:flex` and Bootstrap's `d-md-block`: a hidden element some screen or state does show */
const SHOWN_SOMEWHERE = /(?:^|\s)(?:(?:[^\s:]+:)+!?(?:block|flex|grid|contents|table|flow-root|list-item|inline)(?:-\S+)?|d-(?:sm|md|lg|xl|xxl)-(?!none)\S+)(?=\s|$)/;

/** Class names the page's own `<style>` takes off the page for good: `.hidden{display:none!important}` */
const offByCss = oncePerDocument(($: CheerioAPI): ReadonlyMap<StyleScope, ReadonlySet<string>> => {
  const off = new Map<StyleScope, Set<string>>();
  for (const [scope, css] of cssByScope($)) {
    const names = new Set<string>();
    for (const { selectors, body } of topLevelRules(css)) {
      if (!/(?:^|;)\s*display\s*:\s*none\s*!important/i.test(body)) continue;
      for (const selector of selectors) if (/^\.[\w-]+$/.test(selector)) names.add(selector.slice(1));
    }
    if (names.size > 0) off.set(scope, names);
  }
  return off;
});

/** The same with `!` before the name, which wins over a plain `hidden` */
const FORCED_SOMEWHERE = /(?:^|\s)(?:[^\s:]+:)*(?:!(?:block|flex|grid|contents|table|flow-root|list-item|inline)(?:-\S+)?|(?:block|flex|grid|contents|table|inline)!)(?=\s|$)/;

/** What Tailwind writes before a name for a screen or a state, and so no prefix a site chose for all its names */
const VARIANT = /^(?:sm|md|lg|xl|2xl|dark|light|rtl|ltr|print|hover|focus|active|group|peer|open|first|last|odd|even|before|after|disabled|checked)$/;
const PREFIXED = /(?:^|\s)([a-z][a-z0-9]*):!?(?:(?:max-|min-)?(?:sm|md|lg|xl|2xl)|hover|focus):/g;

/** The prefix a site gave Tailwind for all of its names (`tw:flex`, `tw:md:hidden`), or '' */
const tailwindPrefix = oncePerDocument(($: CheerioAPI): string => {
  const seen = new Map<string, number>();
  for (const el of $('[class]').toArray()) {
    for (const [, name] of (el.attribs['class'] ?? '').matchAll(PREFIXED)) {
      if (!VARIANT.test(name!)) seen.set(name!, (seen.get(name!) ?? 0) + 1);
    }
  }
  return [...seen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
});

/**
 * Whether an element's own class names take it off every screen: `named` for
 * `hidden` and `d-none`, `forced` for `!hidden`, which no plain name undoes.
 */
export function namedHidden($: CheerioAPI, el: Element): 'named' | 'forced' | null {
  const classes = el.attribs['class'] ?? '';
  if (!/hidden|d-none/.test(classes)) return null;
  const prefix = tailwindPrefix($);
  const names = classes.split(/\s+/).map((name) => (prefix && name.startsWith(`${prefix}:`) ? name.slice(prefix.length + 1) : name));
  if ((names.includes('!hidden') || names.includes('hidden!')) && !FORCED_SOMEWHERE.test(classes)) return 'forced';
  return (names.includes('hidden') || names.includes('d-none')) && !SHOWN_SOMEWHERE.test(classes) ? 'named' : null;
}

/**
 * Whether a class name takes the element, or what is around it, off the page:
 * `stated` when the page's own CSS says so, `named` for `hidden` and `d-none`
 * alone, whose stylesheet is not read. One that another class shows on some
 * screen (`hidden md:flex`) is on the page.
 */
export function hiddenByClass($: CheerioAPI, el: Element): 'stated' | 'named' | null {
  const off = offByCss($);
  let named = false;
  for (const node of [el, ...$(el).parents().toArray()]) {
    const classes = node.attribs['class'] ?? '';
    const names = off.size > 0 && classes !== '' ? off.get(scopeOf($, node)) : undefined;
    if (names && classes.split(/\s+/).some((name) => names.has(name))) return 'stated';
    named ||= namedHidden($, node) !== null;
  }
  return named ? 'named' : null;
}

/** What a button, a link or a script's attribute opens, by its id */
const openedIds = oncePerDocument(($: CheerioAPI): Set<string> => {
  const ids = $('[aria-controls], [popovertarget], [data-target], [data-bs-target], a[href^="#"]')
    .toArray()
    .flatMap(({ attribs }) => ['aria-controls', 'popovertarget', 'data-target', 'data-bs-target', 'href'].flatMap((name) => (attribs[name] ?? '').split(/\s+/)));
  return new Set(ids.map((id) => id.replace(/^#/, '')).filter(Boolean));
});
export const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"], .modal';

/**
 * Whether a hidden element waits in a part that opens: a closed window, menu
 * or answer, itself hidden, that a control of the page names. A visitor meets
 * what it holds, only later; what `!important` in the page's CSS or a
 * `<template>` keeps away is not such a part.
 */
export function waitsToOpen($: CheerioAPI, el: Element): boolean {
  if (inTemplate(el) || hiddenByClass($, el) === 'stated') return false;
  return [el, ...$(el).parents().toArray()].some((node) => {
    const isHidden = $(node).is(`[aria-hidden="true"], ${NOT_ON_PAGE}`) || namedHidden($, node) !== null;
    return isHidden && ($(node).is(DIALOG) || openedIds($).has(node.attribs['id'] ?? ''));
  });
}

/** Whether no screen draws the element itself, by the page's own `<style>`, its inline style or a framework's class names */
export function neverDrawn($: CheerioAPI, el: Element): boolean {
  return isDrawn($, el, 'phone') === false && isDrawn($, el, 'laptop') === false;
}

/** The attributes by which Vue, Alpine, Angular, WordPress, i18next and some shop systems write an element's text once their script runs */
const WRITES_TEXT = ['v-html', 'v-text', 'x-text', 'x-html', 'ng-bind', 'ng-bind-html', 'data-ng-bind', 'data-ng-bind-html', ':innerhtml', ':textcontent', 'data-wp-text', 'data-bind-html', 'data-bind-text', 'data-i18n'];
/** An attribute that holds the key of a translation, whatever the shop calls it: `shop-lang="Stores_Nearest"`, `data-translate="stores.nearest"`. A language (`data-lang="tr_TR"`) is no key */
const TRANSLATED = /-(?:lang|i18n|l10n|translate)(?:-key)?$/;
const isTranslated = ({ attribs }: Element): boolean =>
  Object.entries(attribs).some(([name, value]) => TRANSLATED.test(name) && /^[\w-]*[\p{L}\d][._][\p{L}\d][\w.-]*$/u.test(value) && !isHreflangCode(value.replace(/_/g, '-')));
/** Knockout names what it binds in the value: `data-bind="text: title"` */
const KNOCKOUT_TEXT = /(?:^|,)\s*(?:text|html)\s*:/;

/** `document.querySelector(".lang").textContent = current`: an inline script sets the text of one element to a value */
const SETS_TEXT = /\bdocument\s*\.\s*(?:querySelector\(\s*(["'])([.#][\w-]+)\1|getElementById\(\s*(["'])([\w-]+)\3)\s*\)\s*\.\s*(?:innerHTML|innerText|textContent)\s*=(?!=|\s*["'`])/g;

/** The elements an inline script writes the text of as it is read, not in a function that may never be called */
const writtenInline = oncePerDocument(($: CheerioAPI): ReadonlySet<Element> => {
  const written = new Set<Element>();
  for (const script of $('script:not([src])').toArray()) {
    const code = $(script).text();
    for (const set of code.matchAll(SETS_TEXT)) {
      const before = code.slice(0, set.index);
      if (before.split('{').length !== before.split('}').length) continue;
      const el = $(set[2] ?? `[id="${set[4]}"]`).get(0);
      if (el) written.add(el as Element);
    }
  }
  return written;
});

/** Whether a script writes the text of an element, or of a part of it: the HTML then says nothing of what is read */
export function isWrittenByScript($: CheerioAPI, el: Element): boolean {
  return [el, ...$(el).find('*').toArray()].some(
    (part) => (WRITES_TEXT.some((name) => part.attribs[name]) || KNOCKOUT_TEXT.test(part.attribs['data-bind'] ?? '') || isTranslated(part as Element) || writtenInline($).has(part)) && $(part).closest('[aria-hidden="true"]').length === 0
  );
}

/** What the source holds and a page with scripts on does not show: a lazy image's copy in `<noscript>` is markup, not words */
const NOT_SHOWN = 'noscript, script, style, template';

/** The text of an element as it is written, without what no visitor with scripts on meets */
export function shownText($: CheerioAPI, el: Element, leaveOut = NOT_SHOWN): string {
  const node = $(el);
  if (node.find(leaveOut).length === 0) return writtenText(node);
  const copy = node.clone();
  copy.find(leaveOut).remove();
  return writtenText(copy);
}

/**
 * The text of an element a screen reader reads: what `aria-hidden="true"`
 * takes out, such as the word an icon font draws its arrow with, is no name.
 */
export function readText($: CheerioAPI, el: Element): string {
  return visibleText(shownText($, el, `[aria-hidden="true"], ${NOT_SHOWN}`));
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
  if ($(el).closest('[aria-hidden="true"]').length > 0 || isOffPage($, el)) return null;
  const stated = Number($(el).attr('aria-level'));
  if (Number.isInteger(stated) && stated > 0) return stated;
  const own = /^h([1-6])$/i.exec(el.name)?.[1];
  // A role="heading" without a level is read as level 2 (WAI-ARIA 1.2)
  return own ? Number(own) : 2;
}

/** What a link is called: its label, its text, or what the image or icon inside it says */
export function linkName($: CheerioAPI, el: Element): string {
  const link = $(el);
  // aria-labelledby wins over aria-label, and joins the texts it names (Accessible Name and Description Computation 1.2)
  const labelled = (link.attr('aria-labelledby') ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => {
      const target = $(`[id="${quoted(id)}"]`).get(0) as Element | undefined;
      return target ? visibleText(target.attribs['aria-label']) || visibleText(shownText($, target)) : '';
    })
    .filter(Boolean)
    .join(' ');
  if (labelled) return labelled;
  const label = visibleText(link.attr('aria-label'));
  if (label) return label;
  const text = visibleText(shownText($, el));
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

/** Whether a heading is a placeholder its page marks as loading (`aria-busy="true"`, as skeleton screens do): a script writes the text */
export function isLoading($: CheerioAPI, el: Element): boolean {
  return $(el).closest('[aria-busy="true"]').length > 0 || $(el).find('[aria-busy="true"]').length > 0;
}
