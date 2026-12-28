import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import type { AnyNode } from 'domhandler';

/**
 * Rule: Detect placeholder/dummy text in the page
 *
 * Lorem ipsum and other placeholder text left in production pages signals
 * incomplete content and harms user trust and search engine quality assessment.
 * Text in a code example (`<pre>`, `<code>`) is shown on purpose and not read.
 */

/** Elements whose text is not the page's own copy */
const NOT_COPY = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'pre', 'code', 'samp', 'kbd']);

/** The page's copy in reading order, so a phrase split by inline tags stays whole */
function pageCopy($: AuditContext['$']): string {
  const parts: string[] = [];
  const pending: AnyNode[] = [...$('body').get()].reverse();
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (node.type === 'text') parts.push(node.data);
    else if ('children' in node && !('name' in node && NOT_COPY.has(node.name))) {
      for (let i = node.children.length - 1; i >= 0; i--) pending.push(node.children[i]);
    }
  }
  return parts.join('');
}

const PLACEHOLDER_PATTERNS = [
  /lorem\s+ipsum/i,
  /dolor\s+sit\s+amet/i,
  /consectetur\s+adipiscing/i,
];

export const loremIpsumRule = defineRule({
  id: 'htmlval-lorem-ipsum',
  name: 'No Placeholder Text',
  description: 'Checks for lorem ipsum and other placeholder text in the page content',
  category: 'htmlval',
  weight: 5,
  run: async (context: AuditContext) => {
    const { $ } = context;
    const bodyText = pageCopy($);

    const matched: string[] = [];
    for (const pattern of PLACEHOLDER_PATTERNS) {
      if (pattern.test(bodyText)) {
        const match = bodyText.match(pattern);
        if (match) {
          matched.push(match[0]);
        }
      }
    }

    if (matched.length > 0) {
      return fail(
        'htmlval-lorem-ipsum',
        `Placeholder/dummy text detected: "${matched[0]}". Remove all placeholder text before publishing`,
        { matchedPhrases: matched, count: matched.length }
      );
    }

    return pass(
      'htmlval-lorem-ipsum',
      'No placeholder text detected'
    );
  },
});
