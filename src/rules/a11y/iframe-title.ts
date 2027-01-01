import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { agree, counted, every } from '../count.js';
import { inTemplate } from '../../crawler/image-source.js';
import { isInvisible, NOT_DRAWN } from './visible-text.js';

/** Where a frame's address stands, the names lazy loaders use included */
const FRAME_SOURCES = ['src', 'srcdoc', 'data-src', 'data-lazy-src', 'data-srcdoc'];
/** No address, or one of an empty document */
const LEADS_NOWHERE = /^\s*(?:about:blank\s*)?$/i;

/** What a frame needs that only takes the answer of a form or a message. One with `allow`, a size or an address under any other name is for somebody to look at */
const OF_A_MAILBOX = /^(?:name|class|style|src|frameborder|tabindex|hidden)$/;

/** Whether nothing says that a script will show something in this frame. An `id` beside a `name` is a habit; alone it is a handle for a script */
function isMailbox({ attribs }: Element): boolean {
  return Object.entries(attribs).every(([name, value]) => OF_A_MAILBOX.test(name) || (name === 'id' && attribs['name'] !== undefined) || (/^(?:width|height)$/.test(name) && /^[01](?:px)?$/.test(value.trim())));
}

/**
 * Rule: Check that frames carry a title
 *
 * A screen reader announces a frame by its title. Without one the user is told
 * only "frame", with no way to decide whether its contents are worth entering.
 * A frame that its own markup hides, such as the hidden one a widget
 * passes messages through, is announced to nobody. Nor is one in a hidden
 * box with no address and no sign that it will show one: a form sends its
 * answer there.
 */
export const iframeTitleRule = defineRule({
  id: 'a11y-iframe-title',
  name: 'Frame Titles',
  description: 'Checks that <iframe> and <frame> elements have a title attribute',
  category: 'a11y',
  weight: 5,
  run: (context: AuditContext) => {
    const { $, url } = context;

    const untitled: { src: string }[] = [];
    let total = 0;
    /** A tag that holds the rest of a sentence and leads nowhere: the word, written without escaping it */
    let swallowing = 0;
    let hiddenFrames = 0;

    $('iframe, frame').each((_, el) => {
      const $el = $(el);
      const hasAddress = FRAME_SOURCES.some((name) => !LEADS_NOWHERE.test($el.attr(name) ?? ''));
      // A frame hidden from assistive technology needs no name. One in a closed window does: it is met when the window
      // opens, and its script gives it the address then
      if ($el.is(`[aria-hidden="true"], ${NOT_DRAWN}`) || inTemplate(el) || isInvisible($, el) || (!hasAddress && isMailbox(el as Element) && $el.parent().closest(NOT_DRAWN).length > 0)) {
        hiddenFrames++;
        return;
      }
      total++;
      if ($el.attr('title')?.trim() || $el.attr('aria-label')?.trim()) return;
      if ($el.attr('aria-labelledby')?.trim()) return;

      if (!hasAddress && /\p{L}+\s+\p{L}+/u.test($el.text().replace(/<[^>]*>/g, ' '))) swallowing++;
      untitled.push({
        src: $el.attr('src')?.slice(0, 200) ?? '(no src)',
      });
    });

    const details = { url, total, untitled, ...(hiddenFrames > 0 && { hiddenFrames }) };

    if (total === 0) {
      return pass('a11y-iframe-title', hiddenFrames > 0 ? 'No visible frames on the page' : 'No frames on the page', details);
    }

    if (untitled.length > 0) {
      const swallowed = swallowing > 0 ? `; ${counted(swallowing, 'frame has', 'frames have')} no address and ${agree(swallowing, 'holds', 'hold')} text, which no visitor sees` : '';
      return fail(
        'a11y-iframe-title',
        `${untitled.length} of ${counted(total, 'frame')} ${agree(untitled.length, 'has', 'have')} no title${swallowed}`,
        {
          ...details,
          ...(swallowing > 0 && {
            recommendation: `${counted(swallowing, 'frame has', 'frames have')} no address and ${agree(swallowing, 'holds', 'hold')} text, which no visitor sees: if the text names the tag, write it as &lt;iframe&gt;`,
          }),
        }
      );
    }

    return pass('a11y-iframe-title', `${every(total, 'frame')} ${agree(total, 'has', 'have')} a title`, details);
  },
});
