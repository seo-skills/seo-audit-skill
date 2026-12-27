import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { oncePerDocument } from '../../../pages/page-document.js';

/** Elements whose text is not page copy a visitor reads. */
const SKIP = new Set(['script', 'style', 'noscript', 'textarea', 'svg', 'template', 'pre', 'code']);

/**
 * Visible text nodes under body, skipping code, scripts, and stylesheets.
 * Read once per document: three rules ask for it.
 *
 * @param $ - Parsed page
 * @returns One string per text node that survived the skip list: the body's
 *          own first, then each element's own, in document order
 */
export const collectVisibleText = oncePerDocument(($: CheerioAPI): readonly string[] => {
  const chunks: string[] = [];
  /** Elements in the skip list or inside one; a parent comes before its children */
  const skipped = new Set<AnyNode>();
  for (const el of [...$('body').get(), ...$('body *').get()] as Element[]) {
    if (SKIP.has(el.name) || (el.parent && skipped.has(el.parent))) {
      skipped.add(el);
      continue;
    }
    for (const node of el.children) {
      if (node.type === 'text' && node.data.trim().length > 0) chunks.push(node.data);
    }
  }
  return chunks;
});

/**
 * Tags whose content never renders as page text. A <template> renders only
 * when it is a declarative shadow root, and then without its <style>.
 */
const NOT_RENDERED = new Set(['script', 'style', 'noscript']);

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
export const bodyText = oncePerDocument(($: CheerioAPI): string => {
  const parts: string[] = [];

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
      for (const child of node.children) walk(child);
    }
  };

  for (const body of $('body').get()) walk(body);
  return parts.join('').replace(/\s+/g, ' ').trim();
});
