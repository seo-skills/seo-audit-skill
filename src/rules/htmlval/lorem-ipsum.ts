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

/**
 * Words of the filler itself. Its name alone is what an article about design, a
 * work of art or a reader may be called, and stands for filler only as {@link namedAlone}.
 */
const PLACEHOLDER_PATTERNS = [
  /lorem\s+ipsum\s+(?:dolor\s+sit|is\s+(?:simply\s+)?(?:a\s+)?dummy\s+text)/i,
  /dolor\s+sit\s+amet/i,
  /consectetur\s+adipiscing/i,
];

const NAME = /^\W*(lorem\s+ipsum(?:\s+dolor)?)\W*$/i;
/** Elements with a text of their own: a title, a paragraph, a box. Part of a line (`<em>`) is not one */
const OWN_TEXT = 'h1, h2, h3, h4, h5, h6, p, li, dt, dd, td, th, button, figcaption, blockquote, div, section, article';
/** A reader signs comments with any name */
const SIGNED = '[class*="comment" i], [id*="comment" i], [class*="author" i], [rel~="author"]';

/** The name of the filler where it is all that a heading, a paragraph or a box says, and no link's words: a tag may be called so */
function namedAlone($: AuditContext['$']): string | undefined {
  for (const el of $(OWN_TEXT).toArray()) {
    const name = NAME.exec($(el).text())?.[1];
    if (name && $(el).closest([...NOT_COPY, 'a'].join(', ')).length === 0 && $(el).find('a').length === 0 && $(el).closest(SIGNED).length === 0) return name;
  }
  return undefined;
}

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

    if (matched.length === 0 && /lorem\s+ipsum/i.test(bodyText)) {
      const name = namedAlone($);
      if (name) matched.push(name);
    }

    if (matched.length > 0) {
      return fail(
        'htmlval-lorem-ipsum',
        `Placeholder/dummy text detected: "${matched[0]}". Replace it with the page's own words, unless the page shows it as an example`,
        { matchedPhrases: matched, count: matched.length }
      );
    }

    return pass(
      'htmlval-lorem-ipsum',
      'No placeholder text detected'
    );
  },
});
