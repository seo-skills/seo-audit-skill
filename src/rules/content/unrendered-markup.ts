import type { CheerioAPI } from 'cheerio';
import { isTag, type AnyNode } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { GIVES_EXAMPLE } from './utils/example-words.js';
import { isNamedInTitle } from './utils/others-words.js';
import { bodyText, collectOwnText } from './utils/visible-text.js';

/** A letter or digit of a script that puts spaces between words; Chinese or Japanese has none before a bold word */
const WORD = String.raw`(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])[\p{L}\p{N}]`;

/** Markdown that reached the reader as characters instead of formatting. */
const MARKDOWN = [
  // Two marks and no third: `A*** B***` is a masked name, `___ at ___` two blanks to fill in
  // Not two that both stand after a word: "19:15**, 19:45**" are footnotes, "F**k" is masked
  new RegExp(String.raw`(?<!\*|${WORD})\*\*(?!\*)[^*\n]{1,120}\*\*(?!\*)|(?<=${WORD})\*\*(?!\*)[^*\n]{0,119}[^*\n\s\p{L}\p{N}]\*\*(?!\*)`, 'u'),
  // Not a name in code such as __init__, __DIR__ or __{key}__, nor a part of one: file__a1B__.js
  /(?<![\p{L}\p{N}_])__(?![_\s]|(?:[a-z0-9]+|[A-Z0-9]+|\{[^{}\n]*\})__)[^_\n]{1,120}(?<!\s)__(?![\p{L}\p{N}_])/u,
  // Three are bold italics where they hold the words between them, with no letter or space on the wrong side
  /(?<![\p{L}\p{N}*:])\*{3}(?![\s*])[^*\n]{0,120}\p{L}[^*\n]{0,120}(?<!\s)\*{3}(?![\p{L}\p{N}*])/u,
  /(?<![\p{L}\p{N}_:])_{3}(?![\s_])[^_\n]{0,120}\p{L}[^_\n]{0,120}(?<!\s)_{3}(?![\p{L}\p{N}_])/u,
  /\[[^\]\n]{1,120}\]\((?:https?:\/\/|\/)[^)\s]+\)/,
  /!\[[^\]]*\]\([^)\s]+\)/,
];

const markdownIn = (text: string): string | undefined => MARKDOWN.map((pattern) => text.match(pattern)?.[0]).find(Boolean);

const BLOCK = new Set('p li dd dt td th h1 h2 h3 h4 h5 h6 blockquote figcaption div section article main body ul ol table pre figure'.split(' '));
const isBlock = (node: AnyNode): boolean => isTag(node) && BLOCK.has(node.name);

/** Characters of a lead that are read: a lead is a sentence or two, and a line may hold thousands of parts */
const LEAD = 1000;

/** The words that lead to a text: those before it in its block, and the block before that where it ends in a colon */
function leadTo($: CheerioAPI, node: AnyNode): string {
  const introduces = (block: AnyNode): string => (/:\s*$/.test($(block).text()) ? $(block).text() : '');
  let words = '';
  for (let at: AnyNode | null = node; at && !(isTag(at) && at.name === 'body'); at = at.parent) {
    for (let before = at.prev; before; before = before.prev) {
      if (isBlock(before)) return `${introduces(before)} ${words}`;
      words = `${$(before).text()} ${words}`;
      if (words.length > LEAD) return words;
    }
    if (isBlock(at) && words.trim() !== '') return words;
  }
  return words;
}

/** Languages that write bold and italics with these marks, or teach theirs beside Markdown's */
const MARKUP_LANGUAGE = /\b(?:markdown|commonmark|asciidoc(?:tor)?|restructuredtext|mediawiki|wikitext)\b/i;

/** Whether the marks and what they make of the same words stand side by side in a table, as a guide to a markup language shows them */
function showsItsEffect($: CheerioAPI, node: AnyNode, mark: string): boolean {
  const cell = $(node).closest('td, th');
  const words = mark.replace(/^[*_]+|[*_]+$/g, '').trim();
  return cell.siblings('td, th').find('strong, b, em, i').toArray().some((el) => $(el).text().trim() === words);
}

/**
 * The Markdown a page shows on purpose: the page names Markdown or a language
 * like it, and the words that lead to the marks give an example. Or its effect
 * stands beside it.
 */
function shownExamples($: CheerioAPI): Set<string> {
  const shown = new Set<string>();
  const namesLanguage = MARKUP_LANGUAGE.test(bodyText($));
  const leftOver = new Set<string>();
  for (const el of $('body, body *').toArray()) {
    for (const node of el.children) {
      const mark = node.type === 'text' ? markdownIn(node.data) : undefined;
      if (node.type !== 'text' || mark === undefined) continue;
      const lead = `${leadTo($, node)} ${node.data.slice(0, node.data.indexOf(mark))}`;
      ((namesLanguage && GIVES_EXAMPLE.test(lead)) || showsItsEffect($, node, mark) ? shown : leftOver).add(node.data);
    }
  }
  for (const text of leftOver) shown.delete(text);
  return shown;
}

const SAMPLE_LIMIT = 3;

/**
 * Rule: Unrendered Markdown in visible text
 *
 * A CMS that prints a Markdown field as text leaves **bold** and
 * [label](url) on the page. Text inside code and pre, readers' comments and
 * quotations are not read.
 */
export const unrenderedMarkupRule = defineRule({
  id: 'content-unrendered-markup',
  name: 'Unrendered Markup',
  description: 'Checks visible text for Markdown that was printed instead of rendered',
  category: 'content',
  weight: 6,
  run: (context: AuditContext) => {
    if (isNamedInTitle(context.$, MARKUP_LANGUAGE)) {
      return pass('content-unrendered-markup', 'The page is about a markup language, so the marks it shows are examples', { samples: [] });
    }

    const samples: string[] = [];

    const found = collectOwnText(context.$).filter((chunk) => markdownIn(chunk) !== undefined);
    const examples = found.length > 0 ? shownExamples(context.$) : new Set<string>();
    for (const chunk of found) {
      const match = markdownIn(chunk);
      if (!match || examples.has(chunk)) continue;
      samples.push(match);
      if (samples.length >= SAMPLE_LIMIT) break;
    }

    if (samples.length === 0) {
      return pass(
        'content-unrendered-markup',
        examples.size > 0 ? 'No unrendered Markdown in visible text; the page shows Markdown as an example' : 'No unrendered Markdown in visible text',
        { samples: [] }
      );
    }

    return warn(
      'content-unrendered-markup',
      `Visible text contains Markdown: ${samples.join('; ')}. Unless the page shows it as an example, it was printed and not rendered`,
      {
        samples,
        recommendation:
          'Render the field as HTML before publishing, or stop storing Markdown in a plain-text slot.',
      }
    );
  },
});
