/**
 * The text of elements with the words of its blocks apart. `.text()` joins
 * them: `<a><div>Staff</div><div>All records</div></a>` read as "StaffAll
 * records", where a browser draws two lines and a screen reader says two words.
 */
import type { AnyNode } from 'domhandler';

/** What starts on a line of its own, or in a cell of its own, and `<br>` */
const APART: ReadonlySet<string> = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'button', 'dd', 'details', 'dialog', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'legend', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
]);

/** As `.text()`, with a space where a block begins or ends and none is written. Inline elements add none: `<b>Sa</b>le` is one word */
export function writtenText(nodes: Iterable<AnyNode>): string {
  let text = '';
  let apart = false;
  const read = (node: AnyNode): void => {
    if (node.type === 'text') {
      if (node.data === '') return;
      if (apart && text !== '' && !/\s$/.test(text) && !/^\s/.test(node.data)) text += ' ';
      apart = false;
      text += node.data;
      return;
    }
    if (!('children' in node)) return;
    const block = 'name' in node && APART.has(node.name);
    if (block) apart = true;
    for (const child of node.children) read(child);
    if (block) apart = true;
  };
  for (const node of nodes) read(node);
  return text;
}
