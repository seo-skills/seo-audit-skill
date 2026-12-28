import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';

const EXPECTED: Record<string, string> = {
  email: 'email',
  tel: 'tel',
};

/**
 * Rule: Autocomplete tokens on email and telephone fields
 *
 * A missing or wrong autocomplete token makes the browser offer the wrong
 * saved value. WCAG 1.3.5 asks for it on fields about the visitor; the HTML
 * does not say whose address a field takes, so the message does. Other input types are left to form-label checks.
 */
export const autocompleteRule = defineRule({
  id: 'a11y-autocomplete',
  name: 'Autocomplete Tokens',
  description: 'Checks that email and tel inputs set the matching autocomplete token',
  category: 'a11y',
  weight: 3,
  run: (context: AuditContext) => {
    const missing: Array<{ type: string; name?: string }> = [];

    context.$('input[type="email"], input[type="tel"]').each((_, el) => {
      const node = context.$(el);
      const type = (node.attr('type') || '').toLowerCase();
      const expected = EXPECTED[type];
      if (!expected) return;
      const tokens = (node.attr('autocomplete') || '').toLowerCase().split(/\s+/).filter(Boolean);
      if (tokens.includes(expected)) return;
      missing.push({ type, ...(node.attr('name') ? { name: node.attr('name') } : {}) });
    });

    if (missing.length === 0) {
      return pass('a11y-autocomplete', 'Email and telephone inputs set autocomplete, or the page has none', {
        missing: [],
      });
    }

    return warn(
      'a11y-autocomplete',
      `${counted(missing.length, 'email or telephone input')} ${agree(missing.length, 'is', 'are')} missing the matching autocomplete token, needed where ${agree(missing.length, 'it asks', 'they ask')} for the visitor's own data`,
      {
        missing,
        recommendation: 'Set autocomplete="email" on email fields and autocomplete="tel" on telephone fields that ask for the visitor\'s own data. A field for somebody else\'s address or number needs none.',
      }
    );
  },
});
