import type { CheerioAPI } from 'cheerio';
import { hasChildren, type AnyNode } from 'domhandler';

/**
 * `.find()` and `.closest()` asked of every block of a page read the page once
 * per block: 20,000 paragraphs took over a minute. These read it once.
 */

/** Every node with an element that matches `selector` somewhere below it */
export function nodesAbove($: CheerioAPI, selector: string): Set<AnyNode> {
  const above = new Set<AnyNode>();
  for (const el of $(selector).toArray()) {
    for (let node = el.parent as AnyNode | null; node && !above.has(node); node = node.parent as AnyNode | null) above.add(node);
  }
  return above;
}

/** Every node that matches `selector` or stands inside one that does */
export function nodesWithin($: CheerioAPI, selector: string): Set<AnyNode> {
  return withDescendants($(selector).toArray());
}

/** The nodes and all that stands below them */
export function withDescendants(nodes: Iterable<AnyNode>): Set<AnyNode> {
  const within = new Set<AnyNode>();
  const work = [...nodes];
  for (let node = work.pop(); node; node = work.pop()) {
    if (within.has(node)) continue;
    within.add(node);
    if (hasChildren(node)) for (const child of node.children) work.push(child);
  }
  return within;
}
