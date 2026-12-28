import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { counted } from '../count.js';
import { NOT_ON_PAGE } from './visible-text.js';

/** Elements a list may legitimately contain besides <li> */
const ALLOWED_IN_LIST = new Set(['li', 'script', 'template']);

/**
 * Rule: Check list markup structure
 *
 * Screen readers announce lists as "list, N items". Stray children throw that
 * count off, and an <li> outside a list parent is not announced as a list item
 * at all. Nor is an `<li>` a role turns into something else in a list that is
 * still announced as one.
 */
export const listStructureRule = defineRule({
  id: 'a11y-list-structure',
  name: 'List Structure',
  description: 'Checks that lists contain only list items and that items sit inside a list',
  category: 'a11y',
  weight: 4,
  run: (context: AuditContext) => {
    const { $, url } = context;

    const issues: { problem: string; detail: string }[] = [];

    $('ul, ol').each((_, el) => {
      const parentTag = (el as { tagName?: string }).tagName ?? 'list';
      const isPlainList = ['', 'list'].includes(($(el).attr('role') ?? '').trim().toLowerCase());
      $(el)
        .children()
        .each((__, child) => {
          const tag = ((child as { tagName?: string }).tagName ?? '').toLowerCase();
          // `<li role="none">` is no item any more; in a list with a role of its own (a menu) it is as it should be
          const role = ($(child).attr('role') ?? '').trim().toLowerCase();
          if (tag === 'li' && isPlainList && role !== '' && role !== 'listitem' && $(child).closest(`[aria-hidden="true"], ${NOT_ON_PAGE}`).length === 0) {
            issues.push({ problem: 'li-with-other-role', detail: `<li role="${role}"> inside <${parentTag}>` });
          }
          if (ALLOWED_IN_LIST.has(tag)) return;
          issues.push({ problem: 'non-list-child', detail: `<${tag}> directly inside <${parentTag}>` });
        });
    });

    $('li').each((_, el) => {
      const parentTag = ($(el).parent().get(0) as { tagName?: string } | undefined)?.tagName;
      const parent = (parentTag ?? '').toLowerCase();
      if (parent === 'ul' || parent === 'ol' || parent === 'menu') return;
      issues.push({ problem: 'orphan-li', detail: `<li> inside <${parent || 'nothing'}>` });
    });

    // <dt>/<dd> must be grouped by a <dl>, optionally wrapped in a <div>.
    $('dt, dd').each((_, el) => {
      const tag = ((el as { tagName?: string }).tagName ?? '').toLowerCase();
      if ($(el).closest('dl').length > 0) return;
      issues.push({ problem: 'orphan-definition', detail: `<${tag}> outside any <dl>` });
    });

    const details = { url, issues: issues.slice(0, 25), total: issues.length };

    if (issues.length > 0) {
      return fail('a11y-list-structure', `${counted(issues.length, 'list structure problem')} found`, details);
    }

    return pass('a11y-list-structure', 'List markup is well-formed', details);
  },
});
