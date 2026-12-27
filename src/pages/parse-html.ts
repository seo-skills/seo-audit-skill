/**
 * Parsing a page nobody vouches for.
 *
 * `parseHtml` is `cheerio.load` for HTML that came from a site. On an ordinary
 * page the two give the same document. It differs where a hostile or broken
 * page would stop the audit, because the libraries under cheerio (parse5 7,
 * domutils 3) have no fixed release that cheerio accepts:
 *
 * - Half a surrogate pair becomes U+FFFD, as when a browser encodes the page.
 *   Two low halves in a row made parse5 throw (GHSA-wp8c-jm64-5g84). Decoded
 *   bytes never hold one; a rendered page's text can, set by its scripts.
 * - A page that leaves very many elements open costs a bounded search for each
 *   tag, where parse5 took minutes inside one call (`bounded-parser.ts`).
 * - Elements nest {@link MAX_DEPTH} deep at most, as in Chrome's parser. A
 *   deeper tree overflowed the call stack or took minutes to search
 *   (GHSA-f3vc-4w2g-4762, GHSA-5pwf-qwq7-cwxj, GHSA-qx47-vpjg-465w,
 *   GHSA-pvqx-4ghw-x6gp).
 * - `.find()` of a single element (`a[href], button`) under one with very many
 *   children tests each descendant itself: domutils first compares every child
 *   with every other one (GHSA-42h4-gpjh-8xhf).
 *
 * Use it wherever a page's HTML is parsed.
 */
import * as cheerio from 'cheerio';
import type { Cheerio, CheerioAPI, CheerioOptions } from 'cheerio';
import { hasChildren, isDocument, isTag, type AnyNode, type ChildNode, type Element, type ParentNode } from 'domhandler';
import { parseBounded } from './bounded-parser.js';
import { NOT_A_TEST } from './page-document.js';

/** Levels of elements, `<html>` the first: Chrome's `kMaximumHTMLParserDOMTreeDepth` */
export const MAX_DEPTH = 512;

/** Children from which `.find()` goes its own way: 1,000 cost cheerio about a millisecond, 100,000 several seconds */
const MANY_CHILDREN = 1000;

/** A selector of more than one element, its attributes and commas put aside */
const COMBINED = /[^\s][\s>+~]+[^\s]/;

export function parseHtml(html: string, options?: CheerioOptions): CheerioAPI {
  // In Node.js since 20; the ES2022 types do not have it
  const wellFormed = (html as string & { toWellFormed(): string }).toWellFormed();
  const $ = load(wellFormed, options);
  limitDepth($.root()[0] as ParentNode);
  searchWideElements($);
  return $;
}

function load(html: string, options?: CheerioOptions): CheerioAPI {
  try {
    return cheerio.load(parseBounded(html, options?.scriptingEnabled), options);
  } catch (error) {
    // parse5 calls itself once for each <template> still open at the end of the page: close them for it
    const templates = error instanceof RangeError ? (html.match(/<template/gi)?.length ?? 0) : 0;
    if (templates === 0) throw error;
    return cheerio.load(parseBounded(html + '</template>'.repeat(templates), options?.scriptingEnabled), options);
  }
}

/** Where the lifted elements were, for what reports the page's own nesting (`perf-dom-size`) */
const parents = new WeakMap<AnyNode, ParentNode>();
const childLists = new WeakMap<AnyNode, ChildNode[]>();

/** The parent an element has in the page's source, whatever its depth */
export function writtenParent(el: Element): ParentNode | null {
  return parents.get(el) ?? el.parent;
}

/** The children an element has in the page's source, whatever its depth */
export function writtenChildren(el: Element): ChildNode[] {
  return childLists.get(el) ?? el.children;
}

/** Lift every element nested deeper than {@link MAX_DEPTH} to that level, in document order */
function limitDepth(root: ParentNode): void {
  let node: AnyNode = root;
  let depth = 0;
  for (;;) {
    const first: ChildNode | undefined = hasChildren(node) ? node.children[0] : undefined;
    if (first && depth === MAX_DEPTH - 1) flatten(node as ParentNode);
    else if (first) {
      node = first;
      depth++;
      continue;
    }
    while (!node.next) {
      if (!node.parent || node.parent === root) return;
      node = node.parent;
      depth--;
    }
    node = node.next;
  }
}

/** Make the elements below `top` its own children; each keeps its text and comments */
function flatten(top: ParentNode): void {
  // The content of a <template> is a document of its own: it stays inside, and is flat too
  const tops = [top];
  for (let parent = tops.pop(); parent; parent = tops.pop()) {
    const children: ChildNode[] = [];
    const work = [...parent.children].reverse();
    let lifted = false;
    while (work.length > 0) {
      const node = work.pop()!;
      children.push(node);
      if (isDocument(node)) {
        tops.push(node);
        continue;
      }
      if (!hasChildren(node)) continue;
      const kept: ChildNode[] = [];
      const deeper: ChildNode[] = [];
      for (const child of node.children) {
        if (isTag(child)) deeper.push(child);
        else if (!isDocument(child)) kept.push(child);
        else if (isDocument(parent)) {
          // A template inside a template's content: one content holds both
          for (const inner of child.children) deeper.push(inner);
          child.children = [];
          kept.push(child);
        } else {
          tops.push(child);
          kept.push(child);
        }
      }
      if (deeper.length === 0) continue;
      lifted = true;
      for (const child of deeper) if (!parents.has(child)) parents.set(child, child.parent!);
      childLists.set(node, node.children);
      adopt(node, kept);
      for (let i = deeper.length - 1; i >= 0; i--) work.push(deeper[i]!);
    }
    if (!lifted) continue;
    childLists.set(parent, parent.children);
    adopt(parent, children);
  }
}

function adopt(parent: ParentNode, children: ChildNode[]): void {
  parent.children = children;
  children.forEach((child, i) => {
    child.parent = parent;
    child.prev = children[i - 1] ?? null;
    child.next = children[i + 1] ?? null;
  });
}

function searchWideElements($: CheerioAPI): void {
  const prototype = $.prototype as Cheerio<AnyNode>;
  const find = prototype.find;
  prototype.find = function (this: Cheerio<AnyNode>, selector?: unknown) {
    const top = this.length === 1 ? this[0]! : undefined;
    if (typeof selector !== 'string' || !top || !hasChildren(top) || top.children.length < MANY_CHILDREN || NOT_A_TEST.test(selector)) {
      return find.call(this, selector as string);
    }
    const matches = $(elementsUnder(top)).filter(selector).toArray();
    // Under `top`, all of "ul a" is looked for: here the ul may be above it, so cheerio has to say
    if (matches.length > 0 && COMBINED.test(selector.replace(/\[[^\]]*\]|\s*,\s*/g, ','))) return find.call(this, selector);
    return this._make(matches);
  } as typeof find;
}

/** Every element below a node, in document order */
function elementsUnder(top: ParentNode): AnyNode[] {
  const found: AnyNode[] = [];
  let node: AnyNode = top;
  for (;;) {
    if (node !== top && isTag(node)) found.push(node);
    if (hasChildren(node) && node.children.length > 0) {
      node = node.children[0]!;
      continue;
    }
    while (!node.next) {
      if (!node.parent || node.parent === top) return found;
      node = node.parent;
    }
    node = node.next;
  }
}
