import type { AuditContext } from '../../types.js';
import { defineRule, fail, pass, warn } from '../define-rule.js';
import { collectVisibleText } from './utils/visible-text.js';

/** Template syntax that only makes sense before render. */
const TEMPLATE = [/\{\{[^{}]{1,80}\}\}/, /\{%[^%]{1,80}%\}/, /<%[\s\S]{1,80}%>/, /\[object Object\]/];

/** Notes left for the author, not for the reader. */
const NOTE = /\b(?:TODO|FIXME)\s*:/;

/** Words for the syntax itself: text that uses one is explaining it */
const NAMES_SYNTAX =
  /\b(?:(?:merge|liquid|smart|personali[sz]ation|template|dynamic)[\s-]+(?:tags?|fields?|variables?|syntax)|placeholders?|shortcodes?|handlebars|mustache|jinja2?|liquid)\b/i;
/** "e.g.", "for example": what follows in the same text is shown, not left over */
const GIVES_EXAMPLE = /\be\.\s?g\.|\bfor (?:example|instance)\b|\bexamples?:/i;

/**
 * Whether template syntax in a piece of text is there for the reader: a
 * product page that shows what a merge tag looks like. Such text says so in
 * words outside the braces, and an example says so before them.
 */
function isShown(chunk: string, template: string): boolean {
  if (template === '[object Object]') return false;
  const before = chunk.slice(0, chunk.indexOf(template));
  return NAMES_SYNTAX.test(chunk.replace(/\{\{.*?\}\}|\{%.*?%\}|<%.*?%>/gs, ' ')) || GIVES_EXAMPLE.test(before);
}

const SAMPLE_LIMIT = 3;

/**
 * Rule: Placeholder and template leftovers
 *
 * Lorem ipsum is `htmlval-lorem-ipsum`. This rule catches the other things
 * that ship when a template did not render: mustache, Liquid, ERB, a
 * stringified object, and TODO/FIXME notes in visible text.
 */
export const placeholderTextRule = defineRule({
  id: 'content-placeholder-text',
  name: 'Placeholder Text',
  description:
    'Checks visible text for unrendered template syntax and TODO or FIXME notes',
  category: 'content',
  weight: 8,
  run: (context: AuditContext) => {
    const templates: string[] = [];
    const notes: string[] = [];
    const examples: string[] = [];

    for (const chunk of collectVisibleText(context.$)) {
      const template = TEMPLATE.map((pattern) => chunk.match(pattern)?.[0]).find(Boolean);
      const list = template && isShown(chunk, template) ? examples : templates;
      if (template && list.length < SAMPLE_LIMIT) list.push(template);
      const note = chunk.match(NOTE)?.[0];
      if (note && notes.length < SAMPLE_LIMIT) notes.push(chunk.replace(/\s+/g, ' ').trim().slice(0, 80));
    }

    if (templates.length > 0) {
      return fail(
        'content-placeholder-text',
        `Visible text contains unrendered template syntax: ${templates.join('; ')}`,
        {
          templates,
          notes,
          recommendation:
            'Render the template before the page is served. A visitor should not see {{ }}, {% %}, or [object Object].',
        }
      );
    }

    if (notes.length > 0) {
      return warn(
        'content-placeholder-text',
        `Visible text contains author notes: ${notes.join('; ')}`,
        {
          templates,
          notes,
          recommendation: 'Remove TODO and FIXME notes from published copy.',
        }
      );
    }

    return pass(
      'content-placeholder-text',
      examples.length > 0
        ? `No template leftovers in visible text; the page shows template syntax as an example: ${examples.join('; ')}`
        : 'No template leftovers or author notes in visible text',
      { templates: [], notes: [], ...(examples.length > 0 && { examples }) }
    );
  },
});
