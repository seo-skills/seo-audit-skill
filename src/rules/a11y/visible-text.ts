import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { inTemplate } from '../../crawler/image-source.js';
import { topLevelRules } from '../mobile/markup.js';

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
export function isOffPage($: CheerioAPI, el: Element): boolean {
  return $(el).closest(NOT_ON_PAGE).length > 0 || inTemplate(el);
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

const switchedOff = new WeakMap<CheerioAPI, Set<string>>();

/** Class names the page's own `<style>` takes off the page for good: `.hidden{display:none!important}` */
function offByCss($: CheerioAPI): Set<string> {
  let names = switchedOff.get($);
  if (!names) {
    names = new Set();
    for (const { selectors, body } of topLevelRules($('style').toArray().map((el) => $(el).text()).join('\n'))) {
      if (!/(?:^|;)\s*display\s*:\s*none\s*!important/i.test(body)) continue;
      for (const selector of selectors) if (/^\.[\w-]+$/.test(selector)) names.add(selector.slice(1));
    }
    switchedOff.set($, names);
  }
  return names;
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
    const names = classes.split(/\s+/);
    if (names.some((name) => off.has(name))) return 'stated';
    if ((names.includes('hidden') || names.includes('d-none')) && !SHOWN_SOMEWHERE.test(classes)) named = true;
  }
  return named ? 'named' : null;
}

/** What the source holds and a page with scripts on does not show: a lazy image's copy in `<noscript>` is markup, not words */
const NOT_SHOWN = 'noscript, script, style, template';

/** The text of an element as it is written, without what no visitor with scripts on meets */
export function shownText($: CheerioAPI, el: Element, leaveOut = NOT_SHOWN): string {
  const node = $(el);
  if (node.find(leaveOut).length === 0) return node.text();
  const copy = node.clone();
  copy.find(leaveOut).remove();
  return copy.text();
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
  const label = visibleText(link.attr('aria-label'));
  if (label) return label;
  for (const id of (link.attr('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)) {
    const target = $(`[id="${quoted(id)}"]`).get(0) as Element | undefined;
    const text = target ? visibleText(shownText($, target)) : '';
    if (text) return text;
  }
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
