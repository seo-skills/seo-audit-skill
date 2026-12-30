import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';
import { readText } from './visible-text.js';

/** Normalise for comparison: case, punctuation and whitespace are not meaningful here; letters of every script are */
function normalise(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

/**
 * Rule: Check for alt text that repeats adjacent text
 *
 * When a linked image's alt text duplicates the link text beside it, a screen
 * reader announces the same phrase twice in a row. The image is decorative in
 * that context and its alt should be empty. So it is for an image beside the
 * link, in a list item whose whole text the alt repeats. An image alone in a
 * link names that link, whatever follows it: its alt stays. A link or button
 * with an `aria-label` is read by that label alone, so nothing in it is twice.
 */
export const redundantAltRule = defineRule({
  id: 'a11y-redundant-alt',
  name: 'Non-Redundant Alt Text',
  description: 'Checks that image alt text does not duplicate adjacent link or caption text',
  category: 'a11y',
  weight: 3,
  run: (context: AuditContext) => {
    const { $, url } = context;

    const redundant: { alt: string; context: string }[] = [];

    $('img[alt]').each((_, el) => {
      const $el = $(el);
      const alt = $el.attr('alt')?.trim();
      // An image a screen reader does not meet is not announced once, let alone twice
      if (!alt || $el.closest('[aria-hidden="true"]').length > 0) return;

      const control = $el.closest('a, button, [role="button"]');
      if (control.attr('aria-label')?.trim() || control.attr('aria-labelledby')?.trim()) return;

      // The text of the link, button, figure or list item around it, excluding this image's own alt.
      const container = $el.closest('a, button, [role="button"], figure, li').get(0) as Element | undefined;
      if (!container) return;

      // A label a screen reader does not read is not read twice
      const surrounding = readText($, container);
      if (!surrounding) return;

      const words = normalise(alt);
      if (words !== '' && words === normalise(surrounding)) {
        redundant.push({ alt: alt.slice(0, 80), context: surrounding.slice(0, 80) });
      }
    });

    const details = { url, redundant };

    if (redundant.length > 0) {
      return warn(
        'a11y-redundant-alt',
        `${counted(redundant.length, 'image')} ${agree(redundant.length, 'has', 'have')} alt text identical to ${agree(redundant.length, 'its', 'their')} surrounding text, so it is announced twice`,
        details
      );
    }

    return pass('a11y-redundant-alt', 'No redundant alt text found', details);
  },
});
