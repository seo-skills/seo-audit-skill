import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';
import type { Cheerio } from 'cheerio';
import type { AnyNode } from 'domhandler';
import { FOR_SCREEN_READERS, NOT_ON_PAGE } from './visible-text.js';

/** Compare on words only: case, punctuation and spacing are not meaningful */
function words(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Scripts that put no space between words, so a word is found inside the text and not between spaces */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

function holds(name: string, visible: string): boolean {
  if (UNSPACED.test(visible)) return name.replace(/ /g, '').includes(visible.replace(/ /g, ''));
  return ` ${name} `.includes(` ${visible} `);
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

/**
 * Rule: Check accessible names contain their visible label
 *
 * Speech-recognition users say what they see: "click Submit". If the visible
 * text is "Submit" but aria-label is "Send form", the command matches nothing
 * and the control cannot be operated by voice.
 */
export const labelNameMismatchRule = defineRule({
  id: 'a11y-label-name-mismatch',
  name: 'Accessible Name Matches Visible Label',
  description: 'Checks that aria-label text contains the element visible text',
  category: 'a11y',
  weight: 3,
  run: (context: AuditContext) => {
    const { $, url } = context;

    const mismatched: { tag: string; visible: string; accessible: string }[] = [];

    $('button[aria-label], a[href][aria-label], [role="button"][aria-label]').each((_, el) => {
      const $el = $(el);
      if ($el.closest(NOT_ON_PAGE).length > 0) return;
      // What the reader sees: a <noscript> image fallback and an icon's
      // aria-hidden or visually hidden text are not on the button
      const $seen = $el.clone();
      $seen.find(`noscript, script, style, svg, [aria-hidden="true"], ${NOT_ON_PAGE}, ${FOR_SCREEN_READERS}`).remove();
      // The key that does the same is a hint beside the label, unless the button shows nothing else
      const $keys = $seen.find('kbd');
      if (words($seen.text()) !== words($keys.text())) $keys.remove();
      const written = withoutShortcut($seen.text().replace(/\s+/g, ' ').trim());
      const visible = withoutShortcut(spacedText($seen));
      const accessible = $el.attr('aria-label')?.trim();
      if (!visible || !accessible) return;

      const visibleWords = words(written);
      const accessibleWords = words(accessible);
      if (!visibleWords) return;

      // The name may add context ("Search products" for "Search"), so it only
      // has to contain the visible text, not equal it.
      // Whether two parts are one word (`<b>S</b>ave`) or two is the stylesheet's to say.
      if (holds(accessibleWords, visibleWords) || holds(accessibleWords, words(visible))) return;

      // A counter in an element of its own ("0" beside "Cart") is no part of the
      // label, when the rest is the name to the word
      $seen.find('*').filter((__, part) => /^\s*\d+\+?\s*$/.test($(part).text())).remove();
      if (words(spacedText($seen)) === accessibleWords) return;

      mismatched.push({
        tag: ((el as { tagName?: string }).tagName ?? '?').toLowerCase(),
        visible: visible.slice(0, 60),
        accessible: accessible.slice(0, 60),
      });
    });

    const details = { url, mismatched };

    if (mismatched.length > 0) {
      return warn(
        'a11y-label-name-mismatch',
        `${counted(mismatched.length, 'control')} ${agree(mismatched.length, 'has', 'have')} an accessible name that omits ${agree(mismatched.length, 'its', 'their')} visible text, breaking voice control`,
        details
      );
    }

    return pass('a11y-label-name-mismatch', 'Accessible names contain their visible labels', details);
  },
});
