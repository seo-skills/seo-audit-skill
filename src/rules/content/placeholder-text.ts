import type { CheerioAPI } from 'cheerio';
import type { AnyNode } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, fail, pass, warn } from '../define-rule.js';
import { isDocumentationUrl } from './page-kind.js';
import { GIVES_EXAMPLE } from './utils/example-words.js';
import { CLOAK } from './utils/text-extractor.js';
import { collectVisibleText } from './utils/visible-text.js';

/** Template syntax that only makes sense before render. */
const TEMPLATE = [/\{\{[^{}]{1,80}\}\}/, /\{%[^%]{1,80}%\}/, /<%[\s\S]{1,80}%>/, /\[object Object\]/];

/** Notes left for the author, not for the reader. */
const NOTE = /\b(?:TODO|FIXME)\s*:/;

/** Words for the syntax itself: text that uses one is explaining it */
const NAMES_SYNTAX =
  /\b(?:(?:merge|liquid|smart|personali[sz]ation|template|dynamic)[\s-]+(?:tags?|fields?|variables?|syntax)|placeholders?|shortcodes?|handlebars|mustache|jinja2?|liquid)\b/i;
/** An address with a part to fill in: `https://example.com/apps/{{app_id}}` */
const ADDRESS_PATTERN = /https?:\/\/[^\s{}[\]]*(?:\{\{[^{}]{1,80}\}\}[^\s{}[\]]*)+/g;

/** A paragraph and the like: a sentence with bold or coloured parts is several text nodes in one of these */
const BLOCK = 'p, li, dd, dt, td, th, h1, h2, h3, h4, h5, h6, blockquote, figcaption, label, button, div, section, article, main, body';
const OWN_SYNTAX = /\{\{.*?\}\}|\{%.*?%\}|<%.*?%>/gs;

const templateIn = (text: string): string | undefined => TEMPLATE.map((pattern) => text.match(pattern)?.[0]).find(Boolean);

/**
 * The template syntax a page shows on purpose: a product page that explains
 * merge tags, a guide that quotes a prompt. The paragraph says so in words
 * outside the braces, or with an "e.g." before them; a paragraph of nothing
 * but syntax right after such a one continues the example.
 */
function shownExamples($: CheerioAPI): Set<string> {
  const shown = new Set<string>();
  const shownBlocks = new Set<AnyNode>();
  $('body, body *')
    .toArray()
    .filter((el) => el.children.some((node) => node.type === 'text' && templateIn(node.data) !== undefined))
    .forEach((el) => {
      const block = $(el).closest(BLOCK);
      const text = block.text();
      const template = templateIn(text);
      if (template === undefined || template === '[object Object]') return;
      if (
        NAMES_SYNTAX.test(text.replace(OWN_SYNTAX, ' ')) ||
        GIVES_EXAMPLE.test(text.slice(0, text.indexOf(template))) ||
        (shownBlocks.has(block.prev().get(0)!) && !/\p{L}/u.test(text.replace(OWN_SYNTAX, '')))
      ) {
        shownBlocks.add(block.get(0)!);
        for (const node of el.children) if (node.type === 'text') shown.add(node.data);
      }
    });
  return shown;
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

    // What a cloak hides in the source is on the page once a script has run, filled in or not
    const { $, rendered$ } = context;
    const pages = rendered$ && $(CLOAK).text().includes('{{') ? [$, rendered$] : [$];
    const chunks = pages.flatMap((page) => collectVisibleText(page));
    const shown = new Set(chunks.some((chunk) => templateIn(chunk)) ? pages.flatMap((page) => [...shownExamples(page)]) : []);
    const documentation = isDocumentationUrl(context.url);
    /** Documentation writes the form of an address this way */
    const isAddressPattern = (chunk: string): boolean => documentation && templateIn(chunk.replace(ADDRESS_PATTERN, ' ')) === undefined;
    for (const chunk of chunks) {
      const template = templateIn(chunk);
      const list = shown.has(chunk) || isAddressPattern(chunk) ? examples : templates;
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
