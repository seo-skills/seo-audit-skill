import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { oncePerDocument } from '../../../pages/page-document.js';
import { BLOCK, UNDRAWN } from './text-extractor.js';
import { saidByOthers, saidByReaders } from './others-words.js';

/** Elements whose text is not page copy a visitor reads. */
const SKIP = new Set(['script', 'style', 'noscript', 'textarea', 'svg', 'template', 'pre', 'code']);

/**
 * Visible text nodes under body, skipping code, scripts, stylesheets, and the
 * `{{ }}` of a template that is cloaked, hidden or under a condition until a script fills it.
 * Read once per document: three rules ask for it.
 *
 * @param $ - Parsed page
 * @returns One string per text node that survived the skip list: the body's
 *          own first, then each element's own, in document order
 */
export const collectVisibleText = oncePerDocument(($: CheerioAPI): readonly string[] => visibleTextBeside($, new Set()));

/** The same without what readers wrote and what the page quotes */
export const collectOwnText = oncePerDocument(($: CheerioAPI): readonly string[] => visibleTextBeside($, saidByOthers($)));

/** The same without what readers wrote */
export const collectTextBesideComments = oncePerDocument(($: CheerioAPI): readonly string[] => visibleTextBeside($, saidByReaders($)));

function visibleTextBeside($: CheerioAPI, others: ReadonlySet<AnyNode>): readonly string[] {
  const chunks: string[] = [];
  /** Elements in the skip list or inside one; a parent comes before its children */
  const skipped = new Set<AnyNode>();
  const cloaked = new Set<AnyNode>($(UNDRAWN).get());
  for (const el of [...$('body').get(), ...$('body *').get()] as Element[]) {
    if (SKIP.has(el.name) || others.has(el) || (el.parent && skipped.has(el.parent))) {
      skipped.add(el);
      continue;
    }
    if (el.parent && cloaked.has(el.parent)) cloaked.add(el);
    for (const node of el.children) {
      if (cloaked.has(el) && node.type === 'text' && node.data.includes('{{')) continue;
      if (node.type === 'text' && node.data.trim().length > 0) chunks.push(node.data);
    }
  }
  return chunks;
}

/**
 * Tags whose content never renders as page text: what stands between `<iframe>`
 * and `</iframe>` is for browsers without frames. A <template> renders only
 * when it is a declarative shadow root, and then without its <style>.
 */
const NOT_RENDERED = new Set(['script', 'style', 'noscript', 'iframe', 'noframes']);

/**
 * Body text as a visitor reads it, whitespace collapsed.
 *
 * `$('body').text()` also returns the source of every <script> and <style>
 * and the content of inert <template>s. developer.mozilla.org ships its web
 * components as declarative shadow DOM, and the CSS inside those shadow roots
 * was 81% of what rules counted as the page's text.
 *
 * The walk goes through `children` rather than selectors: Cheerio hangs
 * <template> content off a fragment that selectors do not descend into.
 *
 * Read once per document: a dozen rules ask for it.
 *
 * @param $ - Parsed page
 * @returns The rendered text of <body>
 */
export const bodyText = oncePerDocument(($: CheerioAPI): string => bodyBlocks($).join('').replace(/\s+/g, ' ').trim());

/** The same text as it is written, cut where a block element (a paragraph, a list item, a line break) starts or ends */
export const bodyBlocks = oncePerDocument(($: CheerioAPI): readonly string[] => {
  const blocks: string[] = [];
  let parts: string[] = [];
  const cut = (): void => {
    if (parts.length > 0) blocks.push(parts.join(''));
    parts = [];
  };

  const walk = (node: AnyNode): void => {
    if (node.type === 'text') {
      parts.push(node.data);
      return;
    }
    if ('attribs' in node) {
      const tag = node.name.toLowerCase();
      if (NOT_RENDERED.has(tag)) return;
      if (tag === 'template' && node.attribs['shadowrootmode'] === undefined) return;
    }
    if ('children' in node) {
      const block = 'name' in node && BLOCK.has(node.name);
      if (block) cut();
      for (const child of node.children) walk(child);
      if (block) cut();
    }
  };

  for (const body of $('body').get()) walk(body);
  cut();
  return blocks;
});
