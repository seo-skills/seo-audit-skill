import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';

/**
 * Whether a DOCTYPE comes before anything but white space, a byte order mark
 * and comments, which the HTML standard allows there ("Writing HTML documents").
 * An XML declaration is a comment to the HTML parser, up to its first `>`.
 */
function startsWithDoctype(html: string): boolean {
  let rest = html.trimStart();
  for (;;) {
    const [start, close] = rest.startsWith('<!--') ? [4, '-->'] : rest.startsWith('<?') ? [2, '>'] : [0, ''];
    if (start === 0) break;
    const end = rest.indexOf(close, start);
    if (end === -1) return false;
    rest = rest.slice(end + close.length).trimStart();
  }
  return /^<!doctype\s/i.test(rest);
}

/**
 * Whether the document has its DOCTYPE, with something in front of it: above
 * `<html>`, and not in a comment, a script or the `srcdoc` of a frame.
 */
function hasLateDoctype(html: string): boolean {
  for (const { index } of html.matchAll(/<!doctype\s/gi)) {
    const before = html.slice(0, index).toLowerCase();
    if (/<(?:html|head|body)[\s>]/.test(before)) return false;
    const inside = (start: string, end: string): boolean => before.lastIndexOf(start) > before.lastIndexOf(end);
    const inAttribute = /=\s*["'][^"'<>]*$/.test(before.slice(-200));
    if (!inAttribute && !inside('<!--', '-->') && !inside('<script', '</script')) return true;
  }
  return false;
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

    if (hasLateDoctype(context.html)) {
      return fail('htmlval-missing-doctype', 'The DOCTYPE declaration is not the first thing in the document, so browsers ignore it and use quirks mode', {
        found: false,
        recommendation: 'Remove what stands before <!DOCTYPE html>, or move it into <body>, so that the declaration comes first',
      });
    }

    return fail(
      'htmlval-missing-doctype',
      'Missing DOCTYPE declaration. Add <!DOCTYPE html> at the beginning of the document',
      { found: false }
    );
  },
});
