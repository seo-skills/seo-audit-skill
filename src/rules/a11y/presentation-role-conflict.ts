import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { isOffPage } from './visible-text.js';

/** Global ARIA attributes that force an element back into the accessibility tree */
const GLOBAL_ARIA = [
  'aria-label', 'aria-labelledby', 'aria-describedby', 'aria-current', 'aria-live',
  'aria-atomic', 'aria-busy', 'aria-controls', 'aria-details', 'aria-flowto',
  'aria-keyshortcuts', 'aria-owns', 'aria-relevant', 'aria-roledescription',
];

/** Takes focus with no tabindex; a disabled control and an `<a>` without `href` do not */
const NATIVELY_FOCUSABLE = 'a[href], button:not([disabled]), input:not([type="hidden" i]):not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * Rule: Check role="none"/"presentation" is not contradicted
 *
 * These roles ask the browser to drop an element from the accessibility tree.
 * A global ARIA attribute or focusability overrides that request, so the element
 * is exposed anyway — with semantics the author believed were removed. One
 * under `aria-hidden` or off the page is exposed to nobody.
 */
export const presentationRoleConflictRule = defineRule({
  id: 'a11y-presentation-role-conflict',
  name: 'Presentation Role Conflicts',
  description: 'Checks that role="none"/"presentation" is not negated by ARIA or focusability',
  category: 'a11y',
  weight: 3,
  run: (context: AuditContext) => {
    const { url } = context;
    const $ = withStreamedParts(context.$);

    const conflicts: { tag: string; reason: string }[] = [];

    $('[role="none"], [role="presentation"]').each((_, el) => {
      const $el = $(el);
      if ($el.closest('[aria-hidden="true"]').length > 0 || isOffPage($, el)) return;
      const reasons: string[] = [];
      const tag = ((el as { tagName?: string }).tagName ?? '?').toLowerCase();

      const globals = GLOBAL_ARIA.filter((attr) => $el.attr(attr) !== undefined);
      if (globals.length > 0) {
        reasons.push(`carries ${globals.join(', ')}`);
      }

      const tabindex = $el.attr('tabindex');
      if (tabindex !== undefined && Number(tabindex) >= 0) {
        reasons.push(`focusable via tabindex="${tabindex}"`);
      } else if ($el.is(NATIVELY_FOCUSABLE)) {
        reasons.push(`<${tag}> takes focus by itself`);
      }
      // One element is one conflict, for however many reasons
      if (reasons.length > 0) conflicts.push({ tag, reason: reasons.join('; ') });
    });

    const details = { url, conflicts };

    if (conflicts.length > 0) {
      return warn(
        'a11y-presentation-role-conflict',
        `${counted(conflicts.length, 'element')} with role="none"/"presentation" ${agree(conflicts.length, 'is', 'are')} still exposed to assistive technology`,
        details
      );
    }

    return pass('a11y-presentation-role-conflict', 'No presentation role conflicts', details);
  },
});
