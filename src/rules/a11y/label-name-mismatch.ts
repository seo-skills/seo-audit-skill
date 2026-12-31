import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { isDrawn, type View } from '../images/css-box.js';
import { FOR_SCREEN_READERS, NOT_ON_PAGE, isInvisible, isOffPage, quoted } from './visible-text.js';

/** Compare on words only: case, punctuation and spacing are not meaningful */
function words(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Scripts that put no space between words, so a word is found inside the text and not between spaces */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u30fc]+/gu;

function holds(name: string, visible: string): boolean {
  if (visible.search(UNSPACED) !== -1) return name.replace(/ /g, '').includes(visible.replace(/ /g, ''));
  // Beside such a script a number ends without a space: "2" is said in "2ページ", and "1" is not in "11ページ"
  return ` ${name.replace(UNSPACED, ' ')} `.includes(` ${visible} `);
}

/** A text written twice in a row, as a caption and its copy for a larger view, is one label */
function once(text: string): string {
  const parts = text.split(' ');
  const half = parts.length / 2;
  const first = parts.slice(0, half).join(' ');
  // Two numbers alike are a rating and a count, "5 (5)"
  return Number.isInteger(half) && /\p{L}/u.test(first) && first === parts.slice(half).join(' ') ? first : text;
}

/** Fields called by a label beside them: the text inside is the value chosen or typed (WAI-ARIA 1.2, "name from: author") */
const HOLDS_A_VALUE = new Set(['combobox', 'listbox', 'textbox', 'searchbox', 'spinbutton', 'slider']);

/** Never the label of the control around it: a picture's fallback, code, and what a field inside holds */
const NOT_A_LABEL = `noscript, script, style, svg, textarea, select, [aria-hidden="true"], ${NOT_ON_PAGE}, ${FOR_SCREEN_READERS}`;

/** The control as one screen shows it, a copy without the parts that are not seen there */
function asSeen($: CheerioAPI, el: Element, view: View): Cheerio<Element> {
  const $seen = $(el).clone();
  const copies = $seen.find('*').toArray();
  const unseen = $(el).find('*').toArray().flatMap((part, at) => (isDrawn($, part, view) === false || isInvisible($, part) ? [copies[at]!] : []));
  $seen.find(NOT_A_LABEL).add(unseen).remove();
  return $seen;
}

/** The name `aria-labelledby` or else `aria-label` gives */
function statedName($: CheerioAPI, el: Element): string {
  const named = (el.attribs['aria-labelledby'] ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => spacedText($(`[id="${quoted(id)}"]`).first()))
    .filter(Boolean)
    .join(' ');
  return named || (el.attribs['aria-label'] ?? '').trim();
}

/** A keyboard shortcut at the end of a label: `⌘K`, `⌘ ⇧ P`, `Ctrl K`, `Alt+S`. "Option 1" is a label */
const SHORTCUT = /\s*(?:(?:[⌘⌥⇧⌃]\s*\+?\s*)+|(?:(?<!\p{L})(?:ctrl|cmd)\s*\+?\s*|(?<!\p{L})(?:alt|shift|option|meta|win)\s*\+\s*)+)(?:[\p{L}\p{N}/.,↵⏎]|enter)$/iu;

/** A text without the shortcut hint at its end; a text that is nothing else stays */
function withoutShortcut(text: string): string {
  const rest = text.replace(SHORTCUT, '').trim();
  return words(rest) ? rest : text;
}

/** An element's text with a space where one element ends and the next begins: a rating and a count are two words */
function spacedText(node: Cheerio<AnyNode>): string {
  const parts: string[] = [];
  const walk = (at: AnyNode): void => {
    if (at.type === 'text') parts.push(at.data);
    else if ('children' in at) {
      parts.push(' ');
      at.children.forEach(walk);
      parts.push(' ');
    }
  };
  node.toArray().forEach(walk);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/** What a button drawn as an "X" is named: the letter is a picture of a cross (WCAG 2.5.3, "symbolic text characters") */
const CLOSES = /(?<!\p{L})(?:close|dismiss|remove|delete|clear|kapat|kaldır|sil|temizle|schlie(?:ß|ss)en|entfernen|fermer|supprimer|cerrar|eliminar|chiudi|rimuovi|fechar|remover|sluiten|verwijderen)(?!\p{L})/iu;

const SCREENS: readonly View[] = ['laptop', 'phone'];

/** The visible text of a control when the name leaves it out, or null */
function labelLeftOut($seen: Cheerio<Element>, name: string): string | null {
  // The key that does the same is a hint beside the label, unless the button shows nothing else
  const $keys = $seen.find('kbd');
  if (words($seen.text()) !== words($keys.text())) $keys.remove();
  const written = withoutShortcut($seen.text().replace(/\s+/g, ' ').trim());
  const visible = withoutShortcut(spacedText($seen));
  if (!visible || !words(written)) return null;
  if (words(written) === 'x' && CLOSES.test(name)) return null;

  // The name may add context ("Search products" for "Search"), so it only
  // has to contain the visible text, not equal it.
  // Whether two parts are one word (`<b>S</b>ave`) or two is the stylesheet's to say.
  if (holds(name, words(written)) || holds(name, words(visible)) || holds(name, once(words(visible)))) return null;

  // A counter in an element of its own ("0" beside "Cart") is no part of the
  // label, when the rest is the name to the word
  const counters = $seen.find('*').toArray().filter((part) => /^\s*(?:\d+\+?|\[\s*\d+\s*\])\s*$/.test($seen.find(part).text()));
  const numbered = counters.map((part) => /^\W*0\d\W*$|^\s*\[\s*\d+\s*\]\s*$/.test($seen.find(part).text()));
  counters.forEach((part) => $seen.find(part).remove());
  const rest = words(spacedText($seen));
  // "[ 01 ]" or "[ 12 ]" before a heading's text numbers the sections; nobody says it to open one
  const isNumbering = counters.length > 0 && counters.every((_, at) => numbered[at]);
  return rest === name || (isNumbering && rest !== '' && holds(name, rest)) ? null : visible;
}

/** Whether the control is a card whose headings are all in its name: said aloud, a heading still opens it */
function headingInName($seen: Cheerio<Element>, name: string): boolean {
  const headings = $seen.find('h1, h2, h3, h4, h5, h6, [role="heading"]').toArray().map((el) => words(spacedText($seen.find(el)))).filter(Boolean);
  return headings.length > 0 && headings.every((heading) => holds(name, heading));
}

/** What is said of the controls found; a name that holds the heading of its card does not break voice control */
function messageFor(total: number, withHeading: number): string {
  const have = `${counted(total, 'control')} ${agree(total, 'has', 'have')} an accessible name that`;
  if (withHeading === total) return `${have} holds ${agree(total, 'its', 'their')} heading and omits the rest of ${agree(total, 'its', 'their')} visible text`;
  const omits = `${have} omits ${agree(total, 'its', 'their')} visible text`;
  if (withHeading === 0) return `${omits}, breaking voice control`;
  return `${omits}: ${total - withHeading} ${agree(total - withHeading, 'breaks', 'break')} voice control, ${withHeading} ${agree(withHeading, 'holds its', 'hold their')} heading and ${agree(withHeading, 'omits', 'omit')} only the rest`;
}

/**
 * Rule: Check accessible names contain their visible label
 *
 * Speech-recognition users say what they see: "click Submit". If the visible
 * text is "Submit" but aria-label is "Send form", the command matches nothing
 * and the control cannot be operated by voice. A list box or a search field is
 * called by the label beside it: what it shows is its value.
 */
export const labelNameMismatchRule = defineRule({
  id: 'a11y-label-name-mismatch',
  name: 'Accessible Name Matches Visible Label',
  description: 'Checks that aria-label text contains the element visible text',
  category: 'a11y',
  weight: 3,
  run: (context: AuditContext) => {
    const { $, url } = context;

    const mismatched: { tag: string; visible: string; accessible: string; headingInName?: true }[] = [];

    $('button[aria-label], a[href][aria-label], [role="button"][aria-label]').each((_, el) => {
      if (isOffPage($, el) || $(el).closest('[aria-hidden="true"]').length > 0) return;
      if (HOLDS_A_VALUE.has((el.attribs['role'] ?? '').trim().toLowerCase())) return;
      const accessible = statedName($, el);
      if (!accessible) return;
      // A phone and a wide screen can each have their own text: "All" on one, "See all" on the other
      const name = words(accessible);
      const view = SCREENS.find((screen) => labelLeftOut(asSeen($, el, screen), name));
      if (!view) return;
      const visible = labelLeftOut(asSeen($, el, view), name)!;

      mismatched.push({
        tag: ((el as { tagName?: string }).tagName ?? '?').toLowerCase(),
        visible: visible.slice(0, 60),
        accessible: accessible.slice(0, 60),
        ...(headingInName(asSeen($, el, view), name) && { headingInName: true as const }),
      });
    });

    const details = { url, mismatched };

    if (mismatched.length > 0) {
      return warn(
        'a11y-label-name-mismatch',
        messageFor(mismatched.length, mismatched.filter((one) => one.headingInName).length),
        details
      );
    }

    return pass('a11y-label-name-mismatch', 'Accessible names contain their visible labels', details);
  },
});
