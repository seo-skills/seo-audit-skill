import type { CheerioAPI } from 'cheerio';
import type { AnyNode } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, fail, pass, warn } from '../define-rule.js';
import { isDocumentationUrl } from './page-kind.js';
import { GIVES_EXAMPLE } from './utils/example-words.js';
import { UNDRAWN } from './utils/text-extractor.js';
import { inCodeBoxes } from './utils/code-boxes.js';
import { isNamedInTitle } from './utils/others-words.js';
import { collectOwnText } from './utils/visible-text.js';

/** Template syntax that only makes sense before render. */
const TEMPLATE = [/\{\{[^{}]{1,80}\}\}/, /\{%[^%]{1,80}%\}/, /<%[\s\S]{1,80}%>/, /\[object Object\]/];

/** The count of a slider's pages, which its script writes as the slider starts */
const SLIDER_COUNT = /\{\{(?:current_slide_index|total_slide_count)\}\}/g;

/** Notes left for the author, not for the reader. */
const NOTE = /\b(?:TODO|FIXME)\s*:/;
/** "Simply add a // TODO: comment": a sentence about such notes */
const SHOWN_NOTE = /\p{L}.*(?:\/\/|["'“‘`])\s*(?:TODO|FIXME)\s*:/su;

/** Words for the syntax itself: text that uses one is explaining it */
const NAMES_SYNTAX =
  /\b(?:(?:merge|liquid|smart|personali[sz]ation|template|dynamic)[\s-]+(?:tags?|fields?|variables?|syntax)|placeholders?|shortcodes?|handlebars|mustache|jinja2?|liquid)\b/i;
/**
 * Everyday words for it, which a label may be too: "Tags: {{ post.tags }}" is
 * left over. They count in a sentence.
 */
const NAMES_SYNTAX_IN_WORDS = /(?<!\p{L})(?:tags?|variables?|twig|markup|templates?|etiket\p{L}*|değişken\p{L}*|kod(?:u|lar\p{L}*)?|şablon\p{L}*)(?!\p{L}|\s*:)/iu;
const SENTENCE_WORDS = 5;
/** Words before a list or a quotation that say what it shows: "Available tags:", "Example of a welcome mail" */
const LEADS_TO_SYNTAX = /(?<!\p{L})(?:tags?|variables?|twig|markup|templates?|examples?|samples?|etiket\p{L}*|değişken\p{L}*|kod(?:u|lar\p{L}*)?|şablon\p{L}*|örne[kğ]\p{L}*|beispiele?|exemples?|ejemplos?|esemp[io]|exemplos?)(?!\p{L})/iu;
const wordsIn = (text: string): number => text.split(/\s+/).filter((word) => /\p{L}/u.test(word)).length;
/** An error a text quotes: showing as “[object Object]” */
const QUOTED_OBJECT = /["'“‘«„`]\[object Object\]["'”’»“`]/;
/** A sentence that quotes the syntax and nothing else: the link is named "{{ username }}" */
const QUOTED_SYNTAX = /["“«„‘'`]\s*(?:\{\{[^{}]{1,80}\}\}\s*)+["”»“’'`]/;
/** A program shown in boxes that are no `<pre>`: `await api.payouts.create({ account: '{{ID}}' })` */
const IS_PROGRAM = /\bawait [\w.]+\(|\b(?:const|let|var) \w+ = /;
/** A paragraph and the like: a sentence with bold or coloured parts is several text nodes in one of these */
const BLOCK = 'p, li, dd, dt, td, th, h1, h2, h3, h4, h5, h6, blockquote, figcaption, label, button, div, section, article, main, body';
const OWN_SYNTAX = /\{\{.*?\}\}|\{%.*?%\}|<%.*?%>/gs;

const templateIn = (text: string): string | undefined => TEMPLATE.map((pattern) => text.match(pattern)?.[0]).find(Boolean);

/**
 * The template syntax a page shows on purpose: a product page that explains
 * merge tags, a guide that quotes a prompt. The paragraph, or the one that
 * leads to its list or quotation, says so in words outside the braces, or with
 * an "e.g." before them; a paragraph of nothing but syntax right after such a
 * one continues the example.
 */
function shownExamples($: CheerioAPI): Set<string> {
  const shown = new Set<string>();
  const code = $('pre, code').text();
  const codeBoxes = inCodeBoxes($);
  /** A manual shows a tag in its code and names it in a heading: `{{ gallery }}` */
  const isInCode = (template: string): boolean => {
    const name = /^\{[{%]\s*([\w.:%-]+)/.exec(template)?.[1];
    return name !== undefined && new RegExp(`\\{[{%]\\s*${name.replace(/[.]/g, '\\.')}(?![\\w.-])`).test(code);
  };
  const shownBlocks = new Set<AnyNode>();
  $('body, body *')
    .toArray()
    .filter((el) => el.children.some((node) => node.type === 'text' && templateIn(node.data) !== undefined))
    .forEach((el) => {
      const block = $(el).closest(BLOCK);
      const text = block.text();
      const template = templateIn(text);
      if (template === undefined) return;
      if (template === '[object Object]' && !codeBoxes.has(el)) {
        if (QUOTED_OBJECT.test(text)) for (const node of el.children) if (node.type === 'text') shown.add(node.data);
        return;
      }
      const said = text.replace(OWN_SYNTAX, ' ');
      const lead = block.closest('ul, ol, dl, table, blockquote').prev().text();
      if (
        codeBoxes.has(el) ||
        isInCode(template) ||
        IS_PROGRAM.test(said) ||
        (QUOTED_SYNTAX.test(text) && wordsIn(text.slice(0, text.search(QUOTED_SYNTAX))) >= SENTENCE_WORDS) ||
        NAMES_SYNTAX.test(said) ||
        (NAMES_SYNTAX_IN_WORDS.test(said) && wordsIn(said) >= SENTENCE_WORDS) ||
        ((NAMES_SYNTAX.test(lead) || LEADS_TO_SYNTAX.test(lead)) && wordsIn(lead) >= 2) ||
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
 * stringified object, and TODO/FIXME notes in visible text. Code, quotations and
 * readers' comments are not read, and documentation and a page whose title names
 * templates show the syntax on purpose.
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
    const pages = rendered$ && $(UNDRAWN).text().includes('{{') ? [$, rendered$] : [$];
    const chunks = pages.flatMap((page) => collectOwnText(page));
    const shown = new Set(chunks.some((chunk) => templateIn(chunk)) ? pages.flatMap((page) => [...shownExamples(page)]) : []);
    const documentation = isDocumentationUrl(context.url);
    const isAbout = isNamedInTitle($, NAMES_SYNTAX);
    for (const text of chunks) {
      const chunk = text.replace(SLIDER_COUNT, ' ');
      const template = templateIn(chunk);
      const list = documentation || isAbout || shown.has(text) ? examples : templates;
      if (template && list.length < SAMPLE_LIMIT) list.push(template);
      const note = chunk.match(NOTE)?.[0];
      // Nobody writes "TODO: say how" in a manual as an example
      if (note && !isAbout && !SHOWN_NOTE.test(chunk) && notes.length < SAMPLE_LIMIT) notes.push(chunk.replace(/\s+/g, ' ').trim().slice(0, 80));
    }

    if (templates.length > 0) {
      return fail(
        'content-placeholder-text',
        `Visible text contains template syntax: ${templates.join('; ')}. Unless the page shows it as an example, a template was not rendered`,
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
