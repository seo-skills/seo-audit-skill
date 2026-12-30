import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { counted } from '../count.js';
import { inTemplate } from '../../crawler/image-source.js';
import { isOffPage } from './visible-text.js';

/** What may stand in a list: items, what a screen reader does not meet, and a `<slot>`, whose place the items of the page take */
const ALLOWED_IN_LIST = new Set(['li', 'script', 'template', 'style', 'slot']);

/** A list in a shadow root that has a `<slot>` for items */
const SLOT_IN_LIST = /<(ul|ol|menu)\b[^>]*>(?:(?!<\/\1>)[\s\S])*<slot\b/i;

/**
 * The element an item stands in on the page: a `<slot>` around it has no box,
 * and what is written inside a component goes to the slots of its declarative
 * shadow root, which may be in a list there.
 */
function listAround($: CheerioAPI, item: Element): string {
  let at = item.parent as Element | null;
  while (at?.name === 'slot') at = at.parent as Element | null;
  const root = at && 'attribs' in at ? $(at).children('template[shadowrootmode]') : null;
  if (root && root.length > 0 && SLOT_IN_LIST.test($.html(root))) return 'ul';
  return at && 'attribs' in at ? at.name.toLowerCase() : '';
}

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

    // What a <template> holds is a part a script puts in place, on no page by itself
    const onPage = (_: number, el: Element) => !inTemplate(el);

    $('ul, ol').filter(onPage).each((_, el) => {
      const parentTag = (el as { tagName?: string }).tagName ?? 'list';
      const isPlainList = ['', 'list'].includes(($(el).attr('role') ?? '').trim().toLowerCase());
      $(el)
        .children()
        .each((__, child) => {
          const tag = ((child as { tagName?: string }).tagName ?? '').toLowerCase();
          // `<li role="none">` is no item any more; in a list with a role of its own (a menu) it is as it should be
          const role = ($(child).attr('role') ?? '').trim().toLowerCase();
          if (tag === 'li' && isPlainList && role !== '' && role !== 'listitem' && $(child).closest('[aria-hidden="true"]').length === 0 && !isOffPage($, child)) {
            issues.push({ problem: 'li-with-other-role', detail: `<li role="${role}"> inside <${parentTag}>` });
          }
          if (ALLOWED_IN_LIST.has(tag)) return;
          issues.push({ problem: 'non-list-child', detail: `<${tag}> directly inside <${parentTag}>` });
        });
    });

    $('li').filter(onPage).each((_, el) => {
      const parent = listAround($, el);
      if (parent === 'ul' || parent === 'ol' || parent === 'menu') return;
      issues.push({ problem: 'orphan-li', detail: `<li> inside <${parent || 'nothing'}>` });
    });

    // <dt>/<dd> must be grouped by a <dl>, optionally wrapped in a <div>.
    $('dt, dd').filter(onPage).each((_, el) => {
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
