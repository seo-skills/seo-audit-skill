import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { oncePerDocument } from '../../pages/page-document.js';
import { cssByScope, scopeOf } from '../../pages/page-styles.js';

/** The value an inline style gives a property, in lower case; '' when it gives none */
export const styleValue = (style: string, name: string): string =>
  new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(style)?.[1].trim().toLowerCase() ?? '';

/** Taken out of the layout by its own markup, on a phone at least: `hidden xl:grid` and `max-md:hidden` have no box there */
function removesItsBox(el: Element): boolean {
  const { style = '', class: className = '' } = el.attribs;
  return (
    'hidden' in el.attribs ||
    (el.name === 'dialog' && !('open' in el.attribs)) ||
    styleValue(style, 'display') === 'none' ||
    /(?:^|\s)(?:hidden|d-none|max-(?:sm|md|lg|xl|2xl):!?hidden)(?:\s|$)/.test(className)
  );
}

/** Hidden by its own markup: a popup in the HTML is usually closed until a script opens it */
function hidesItself(el: Element): boolean {
  const { style = '', class: className = '' } = el.attribs;
  return (
    removesItsBox(el) ||
    'inert' in el.attribs ||
    el.attribs['aria-hidden'] === 'true' ||
    styleValue(style, 'visibility') === 'hidden' ||
    /^0(?:\.0+)?$/.test(styleValue(style, 'opacity')) ||
    styleValue(style, 'pointer-events') === 'none' ||
    /(?:^|\s)(?:invisible|opacity-0|pointer-events-none)(?:\s|$)/.test(className)
  );
}

/** Whether the element, or anything around it, is hidden by its own markup */
export function isHidden($: CheerioAPI, el: AnyNode): boolean {
  return [el, ...$(el).parents().toArray()].some((node) => hidesItself(node as Element));
}

/**
 * Whether the element has no box on a phone, by its own markup or that of
 * something around it. Narrower than `isHidden`: an element that is only
 * invisible (`opacity-0`, `aria-hidden`) still takes its room.
 */
export function hasNoBox($: CheerioAPI, el: AnyNode): boolean {
  return [el, ...$(el).parents().toArray()].some((node) => removesItsBox(node as Element));
}

/** Whether an inline `clip-path: inset(...)` cuts all of the element away: opposite sides that meet or cross */
export function isClippedAway(style: string): boolean {
  const inset = /^inset\(([^)]*)\)/.exec(styleValue(style, 'clip-path'))?.[1];
  if (inset === undefined) return false;
  const sides = inset.split(/\bround\b/)[0].trim().split(/\s+/).map((side) => (/^-?[\d.]+%$/.test(side) ? parseFloat(side) : /^0(?:px)?$/.test(side) ? 0 : NaN));
  const [top, right = top, bottom = top, left = right] = sides;
  return top + bottom >= 100 || left + right >= 100;
}

/** Tailwind names that move an element by all of its own length, or to the far edge of the screen */
const MOVED_AWAY = /(?:^|\s)!?(?:-?translate-[xy]-(?:full|\[-?100%\])|-?(?:left|right|top|bottom|start|end|inset-x|inset-y)-full)(?=\s|$)/;

/** A distance of the element's whole length, or of the whole screen */
const WHOLE = '-?(?:1\\d\\d|[2-9]\\d\\d)(?:\\.\\d+)?(?:%|vw|vh)';
const MOVED_BY_STYLE = new RegExp(`translate(?:x|y|3d)?\\((?:[^,)]*,\\s*)?${WHOLE}`);

/**
 * Whether the element, or anything around it, is moved off the screen: a
 * drawer that waits beside it, `fixed right-0 top-0 h-full translate-x-full`,
 * until a script takes the last name away. A name for wider screens only
 * (`md:translate-x-full`) leaves it on a phone's.
 */
export function isOffScreen($: CheerioAPI, el: AnyNode): boolean {
  return [el, ...$(el).parents().toArray()].some((node) => {
    const { style = '', class: className = '' } = (node as Element).attribs;
    return MOVED_AWAY.test(className) || MOVED_BY_STYLE.test(styleValue(style, 'transform'));
  });
}

/** Whether a selector names the element as it is when the page opens, not under a pointer or a focus */
function matchesAtRest($: CheerioAPI, el: Element, selector: string): boolean {
  try {
    return !/:(?!not|is|where|first|last|nth|only|root)/.test(selector) && $(el).is(selector);
  } catch {
    // A selector this parser does not know
    return false;
  }
}

const ownRules = oncePerDocument(($: CheerioAPI) => new Map([...cssByScope($)].map(([scope, css]) => [scope, topLevelRules(css)])));

/** The declarations of the plain rules in the page's own `<style>` that apply to an element at rest, in their order; a rule under `@media` is not read */
export function ownDeclarations($: CheerioAPI, el: Element, about: RegExp): string[] {
  return (ownRules($).get(scopeOf($, el)) ?? []).filter(({ selectors, body }) => about.test(body) && selectors.some((selector) => matchesAtRest($, el, selector))).map(({ body }) => body);
}

/** Whether a plain rule of the page's own `<style>` whose declarations pass `test` applies to an element; a rule under `@media` is not read */
export function hasOwnRule($: CheerioAPI, el: Element, test: RegExp): boolean {
  return ownDeclarations($, el, test).length > 0;
}

/**
 * Whether every plain rule of the page's own `<style>` that moves the element
 * moves it off the screen: `.drawer{transform:translate3d(100%,0,0)}`, with no
 * other rule that brings it back.
 */
export function isMovedAwayByOwnRule($: CheerioAPI, el: Element): boolean {
  const moves = ownDeclarations($, el, /(?:^|;)\s*transform\s*:/i);
  return moves.length > 0 && moves.every((body) => MOVED_BY_STYLE.test(styleValue(body, 'transform')));
}

/** The plain rules of a stylesheet: comments and every @-block (media, keyframes, layers) left out */
export function topLevelRules(css: string): Array<{ selectors: string[]; body: string }> {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@(?:import|charset|namespace|layer)[^;{]*;/gi, '');
  const rules: Array<{ selectors: string[]; body: string }> = [];
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf('{', at);
    if (open === -1) break;
    const prelude = text.slice(at, open).trim();
    let depth = 1;
    let end = open + 1;
    while (end < text.length && depth > 0) {
      if (text[end] === '{') depth++;
      else if (text[end] === '}') depth--;
      end++;
    }
    if (!prelude.startsWith('@')) {
      rules.push({ selectors: prelude.split(',').map((selector) => selector.trim()), body: text.slice(open + 1, end - 1) });
    }
    at = end;
  }
  return rules;
}
