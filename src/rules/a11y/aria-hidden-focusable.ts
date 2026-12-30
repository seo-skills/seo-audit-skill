import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, fail } from '../define-rule.js';
import type { Element } from 'domhandler';
import { isOffPage, hiddenByClass, quoted } from './visible-text.js';
import { agree, counted } from '../count.js';

/** Elements that are keyboard-focusable without needing a tabindex */
const NATIVELY_FOCUSABLE =
  'a[href], button, input:not([type="hidden"]), select, textarea, iframe, [tabindex]';

/**
 * Parts a script opens and closes. While closed they carry
 * `aria-hidden="true"`, and their stylesheet takes them off the page, which
 * takes their controls out of the tab order: a gallery's lightbox, a tooltip,
 * an accordion's panel. Where the stylesheet only fades them out the keyboard
 * still gets in, and the HTML cannot tell the two apart.
 */
const OPENED_BY_SCRIPT = ['dialog', 'alertdialog', 'tooltip', 'menu', 'listbox', 'tabpanel', 'region']
  .map((role) => `[role="${role}"][aria-hidden="true"]`)
  .join(', ');

/**
 * Rule: Check aria-hidden is not applied over focusable content
 *
 * `aria-hidden="true"` removes an element from the accessibility tree but not
 * from the tab order. A focusable descendant therefore becomes reachable by
 * keyboard while being invisible to a screen reader — the user lands on a
 * control that announces nothing.
 *
 * Whether an element is on the page at all is for the stylesheet to say. A
 * closed dialog or panel, a part whose class is `hidden`, and a link that is itself `aria-hidden` (the `#`
 * beside a heading), are therefore not measured without a render.
 */
export const ariaHiddenFocusableRule = defineRule({
  id: 'a11y-aria-hidden-focusable',
  name: 'aria-hidden Not Over Focusable Content',
  description: 'Checks that aria-hidden is not on the body or wrapping focusable elements',
  category: 'a11y',
  weight: 4,
  run: (context: AuditContext) => {
    const { $, url } = context;

    const issues: { problem: string; detail: string }[] = [];
    const undecided: { problem: string; detail: string }[] = [];
    // What a button that says it is closed controls: a level of a menu in the sidebar
    const closedBy = $('[aria-controls][aria-expanded="false"]')
      .toArray()
      .flatMap((el) => ($(el).attr('aria-controls') ?? '').split(/\s+/).filter(Boolean))
      .map((id) => `[id="${quoted(id)}"][aria-hidden="true"]`);
    const closedParts = [OPENED_BY_SCRIPT, ...closedBy].join(', ');
    // Nothing inside an inert, hidden or closed element, and no disabled control, takes focus.
    // A negative tabindex on the hidden element itself is the correct fix
    // A window with its own close control is opened by a script, and closed while it is aria-hidden
    const hasDismiss = (el: Element): boolean => $(el).find('[data-bs-dismiss], [data-dismiss], [data-a11y-dialog-hide], [data-micromodal-close]').length > 0;
    const takesFocus = (el: Element): boolean => {
      const tabindex = $(el).attr('tabindex');
      if ($(el).attr('disabled') !== undefined || $(el).closest('[inert]').length > 0 || isOffPage($, el)) return false;
      if (hiddenByClass($, el) === 'stated') return false;
      return tabindex === undefined || Number(tabindex) >= 0;
    };

    if ($('body[aria-hidden="true"]').length > 0) {
      issues.push({ problem: 'aria-hidden-body', detail: 'aria-hidden="true" on <body>' });
    }

    $('[aria-hidden="true"]').each((_, el) => {
      const $el = $(el);
      const tag = ((el as { tagName?: string }).tagName ?? '?').toLowerCase();
      if (tag === 'body') return;
      const byClass = hiddenByClass($, el);

      const focusable = $el.find(NATIVELY_FOCUSABLE).filter((__, child) => takesFocus(child));

      if ($el.is(NATIVELY_FOCUSABLE) && takesFocus(el)) {
        undecided.push({ problem: 'focusable-itself', detail: `<${tag}> is itself a control` });
      }
      if (focusable.length > 0) {
        ($el.closest(closedParts).length === 0 && byClass === null && !hasDismiss(el) ? issues : undecided).push({
          problem: 'focusable-descendant',
          detail: `<${tag}> hides ${counted(focusable.length, 'focusable element')}`,
        });
      }
    });

    const details = { url, issues, ...(undecided.length > 0 && { undecided: undecided.slice(0, 10), totalUndecided: undecided.length }) };

    if (issues.length > 0) {
      return fail(
        'a11y-aria-hidden-focusable',
        `${counted(issues.length, 'aria-hidden problem')}: content is hidden from screen readers but still reachable by keyboard`,
        details
      );
    }

    if (undecided.length > 0) {
      return notMeasured(
        'a11y-aria-hidden-focusable',
        `${counted(undecided.length, 'aria-hidden element')} ${agree(undecided.length, 'is or holds', 'are or hold')} controls; whether the stylesheet hides ${agree(undecided.length, 'it', 'them')} from the keyboard too needs a rendered check`,
        details,
        'needs-render'
      );
    }

    return pass('a11y-aria-hidden-focusable', 'aria-hidden is not hiding focusable content', details);
  },
});
