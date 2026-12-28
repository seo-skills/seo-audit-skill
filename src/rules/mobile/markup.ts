import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

/** The value an inline style gives a property, in lower case; '' when it gives none */
export const styleValue = (style: string, name: string): string =>
  new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(style)?.[1].trim().toLowerCase() ?? '';

/** Hidden by its own markup: a popup in the HTML is usually closed until a script opens it */
function hidesItself(el: Element): boolean {
  const { style = '', class: className = '' } = el.attribs;
  return (
    'hidden' in el.attribs ||
    'inert' in el.attribs ||
    el.attribs['aria-hidden'] === 'true' ||
    (el.name === 'dialog' && !('open' in el.attribs)) ||
    styleValue(style, 'display') === 'none' ||
    styleValue(style, 'visibility') === 'hidden' ||
    /^0(?:\.0+)?$/.test(styleValue(style, 'opacity')) ||
    styleValue(style, 'pointer-events') === 'none' ||
    /(?:^|\s)(?:hidden|invisible|opacity-0|pointer-events-none|d-none)(?:\s|$)/.test(className)
  );
}

/** Whether the element, or anything around it, is hidden by its own markup */
export function isHidden($: CheerioAPI, el: AnyNode): boolean {
  return [el, ...$(el).parents().toArray()].some((node) => hidesItself(node as Element));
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
