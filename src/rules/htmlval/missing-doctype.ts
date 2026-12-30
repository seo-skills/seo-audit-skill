import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';

/**
 * Whether a DOCTYPE comes before anything but white space, a byte order mark
 * and comments, which the HTML standard allows there ("Writing HTML documents")
 */
function startsWithDoctype(html: string): boolean {
  let rest = html.trimStart();
  while (rest.startsWith('<!--')) {
    const end = rest.indexOf('-->', 4);
    if (end === -1) return false;
    rest = rest.slice(end + 3).trimStart();
  }
  return /^<!doctype\s/i.test(rest);
}

/**
 * Rule: Check that the HTML document begins with a DOCTYPE declaration
 *
 * A missing DOCTYPE causes browsers to render in quirks mode, which can
 * lead to inconsistent rendering and unexpected layout behavior.
 */
export const missingDoctypeRule = defineRule({
  id: 'htmlval-missing-doctype',
  name: 'DOCTYPE Declaration',
  description: 'Checks that the HTML document starts with a <!DOCTYPE> declaration',
  category: 'htmlval',
  weight: 15,
  run: async (context: AuditContext) => {
    if (startsWithDoctype(context.html)) {
      return pass(
        'htmlval-missing-doctype',
        'DOCTYPE declaration is present'
      );
    }

    return fail(
      'htmlval-missing-doctype',
      'Missing DOCTYPE declaration. Add <!DOCTYPE html> at the beginning of the document',
      { found: false }
    );
  },
});
