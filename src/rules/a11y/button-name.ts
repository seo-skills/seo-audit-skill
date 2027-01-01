import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { hiddenByClass, isOffPage, isWrittenByScript, readText, visibleText } from './visible-text.js';
import { agree, counted } from '../count.js';

/** Input types whose `value` is the text drawn on the button, and so its name */
const VALUE_NAMED_INPUTS = new Set(['submit', 'button', 'reset']);

/**
 * Input types the browser labels itself when there is no `value` attribute.
 * HTML Standard, Submit Button and Reset Button states: "If the element has a
 * value attribute, the button's label must be the value of that attribute;
 * otherwise, it must be an implementation-defined string that means 'Submit'"
 * (or 'Reset') (https://html.spec.whatwg.org/multipage/input.html#submit-button-state-(type=submit)).
 * HTML-AAM uses that implicit value as the accessible name, and axe-core's
 * input-button-name rule passes these inputs. A `type="button"` input has no
 * default label, and an empty `value=""` replaces the default with nothing.
 */
const DEFAULT_LABELLED_INPUTS = new Set(['submit', 'reset']);

/**
 * Whether a button-like element has an accessible name. On an
 * `<input type="submit|button|reset">` the value attribute is the button's
 * label (HTML Accessibility API Mappings, "input type=button, submit and
 * reset accessible name computation").
 */
export function hasName($: CheerioAPI, el: Element): boolean {
  const node = $(el);
  if (node.attr('aria-label')?.trim()) return true;
  if (el.tagName?.toLowerCase() === 'input') {
    const type = (node.attr('type') ?? '').trim().toLowerCase();
    if (VALUE_NAMED_INPUTS.has(type) && node.attr('value')?.trim()) return true;
    if (DEFAULT_LABELLED_INPUTS.has(type) && node.attr('value') === undefined) return true;
  }
  if (node.attr('aria-labelledby')?.trim()) return true;
  if (node.attr('title')?.trim()) return true;
  if (readText($, el)) return true;
  return namedByChild($, el) || namedByLabel($, el);
}

/**
 * A `<button>` and an `<input>` are labelable elements, so a `<label>` with
 * text names them as it names a text field: a switch drawn without words
 * beside its label (https://html.spec.whatwg.org/multipage/forms.html#category-label).
 */
function namedByLabel($: CheerioAPI, el: Element): boolean {
  if (el.name !== 'button' && el.name !== 'input') return false;
  const id = $(el).attr('id');
  const around = $(el).closest('label').filter((_, label) => $(label).attr('for') === undefined).toArray();
  const pointing = id ? $('label[for]').toArray().filter((label) => $(label).attr('for') === id) : [];
  return [...around, ...pointing].some((label) => readText($, label as Element) !== '');
}

/** An icon inside may carry the name: `<img alt>`, or `<svg role="img" aria-label>` */
export function namedByChild($: CheerioAPI, el: Element): boolean {
  return $(el)
    .find('img, [aria-label]')
    .toArray()
    .some((child) => $(child).closest('[aria-hidden="true"]').length === 0 && visibleText($(child).attr('aria-label') || imageName(child)) !== '');
}

/** An image is called by its `alt`, and by its `title` where it has none; `alt=""` says it is decoration (HTML-AAM, "img element") */
const imageName = ({ name, attribs }: Element): string | undefined => (name === 'img' ? (attribs['alt'] ?? attribs['title']) : attribs['alt']);

/** Two states a script takes a button's name from, by the last word of their `data-` attributes */
const STATE_PAIRS = [['collapse', 'expand'], ['open', 'close'], ['show', 'hide'], ['play', 'pause'], ['mute', 'unmute'], ['light', 'dark'], ['on', 'off'], ['more', 'less']];

/**
 * Whether an empty button carries a name for each of its two states
 * (`data-collapse="Collapse sidebar" data-expand="Expand sidebar"`): a script
 * puts the one that holds in its `aria-label`, which the source does not show.
 */
function holdsStateNames({ attribs }: Element): boolean {
  const states = new Set(
    Object.entries(attribs)
      .filter(([name, value]) => name.startsWith('data-') && /^\p{L}[\p{L}\p{M}'’-]*(?:\s+\p{L}[\p{L}\p{M}'’-]*)+$/u.test(value.trim()))
      .map(([name]) => name.split('-').at(-1))
  );
  return STATE_PAIRS.some((pair) => pair.every((state) => states.has(state)));
}

/** Buttons a result names; the count is of all of them */
const LISTED = 8;

/** `byScript` counts the buttons whose text a framework's script writes: the source does not say it */
function unnamedButtons($: CheerioAPI): { unnamed: string[]; total: number; byScript: number } {
  const unnamed: string[] = [];
  let total = 0;
  let byScript = 0;
  $('button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"]').each((_, el) => {
    if (hasName($, el) || $(el).closest('[aria-hidden="true"]').length > 0 || isOffPage($, el) || hiddenByClass($, el)) return;
    if (isWrittenByScript($, el) || holdsStateNames(el)) {
      byScript++;
      return;
    }
    total++;
    if (unnamed.length >= LISTED) return;
    const node = $(el);
    unnamed.push(node.attr('id') || node.attr('class') || node.prop('tagName')?.toString() || 'button');
  });
  return { unnamed, total, byScript };
}

/**
 * Rule: Button accessible name
 *
 * A button whose only content is an icon has no name for a screen reader.
 * Form labels cover text inputs and selects; they skip button elements.
 */
export const buttonNameRule = defineRule({
  id: 'a11y-button-name',
  name: 'Button Accessible Name',
  description: 'Checks that buttons and role=button controls have an accessible name',
  category: 'a11y',
  weight: 6,
  run: ({ $, rendered$ }: AuditContext) => {
    let { unnamed, total, byScript } = unnamedButtons($);
    // A script may name the button once it runs, and a reader hears that name
    if (total + byScript > 0 && rendered$) {
      ({ unnamed, total, byScript } = unnamedButtons(rendered$));
      // The script has run: a text it left empty is empty
      total += byScript;
      byScript = 0;
    }

    if (total === 0 && byScript > 0) {
      return notMeasured(
        'a11y-button-name',
        `${counted(byScript, 'button')} ${agree(byScript, 'has', 'have')} a name a script writes; what ${agree(byScript, 'it says', 'they say')} needs a rendered check`,
        { unnamed: [], writtenByScript: byScript },
        'needs-render'
      );
    }

    if (total === 0) {
      return pass('a11y-button-name', 'Buttons have accessible names, or the page has none', {
        unnamed: [],
      });
    }

    return warn('a11y-button-name', `${counted(total, 'button')} ${agree(total, 'has', 'have')} no accessible name`, {
      unnamed,
      totalUnnamed: total,
      ...(byScript > 0 && { writtenByScript: byScript }),
      recommendation:
        'Give the button text, an aria-label, or an img alt (a value on an input button). An icon alone is not a name.',
    });
  },
});
