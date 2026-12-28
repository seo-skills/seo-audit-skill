import { isTag, type Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { writtenChildren, writtenParent } from '../../pages/parse-html.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { renderedAnotherPage } from '../js/utils/refresh-page.js';

/**
 * DOM size thresholds based on Lighthouse recommendations
 */
const THRESHOLDS = {
  nodes: { good: 800, warning: 1500 },
  depth: { good: 32, warning: 48 },
  children: { good: 60 },
};

export interface DomStats {
  totalNodes: number;
  maxDepth: number;
  maxChildren: number;
  deepestSelector: string;
  widestSelector: string;
}

/**
 * Calculate DOM statistics
 */
export function calculateDomStats($: AuditContext['$']): DomStats {
  let totalNodes = 0;
  let maxDepth = 0;
  let maxChildren = 0;
  let deepestSelector = '';
  let widestSelector = '';

  const describe = (el: Element): string => {
    const tagName = el.name.toLowerCase();
    const className = el.attribs['class']?.split(' ')[0];
    return el.attribs['id'] ? `${tagName}#${el.attribs['id']}` : className ? `${tagName}.${className}` : tagName;
  };

  // A parent comes before its children, so its depth is known by then. An
  // element whose parent is not in the map is a child of <body>: depth 1
  const depths = new Map<unknown, number>();
  $('body *').each((_, el) => {
    totalNodes++;

    const depth = (depths.get(writtenParent(el)) ?? 0) + 1;
    depths.set(el, depth);
    if (depth > maxDepth) {
      maxDepth = depth;
      deepestSelector = describe(el);
    }

    const childCount = writtenChildren(el).filter(isTag).length;
    if (childCount > maxChildren) {
      maxChildren = childCount;
      widestSelector = describe(el);
    }
  });

  return { totalNodes, maxDepth, maxChildren, deepestSelector, widestSelector };
}

/**
 * Rule: Check DOM size for performance impact
 *
 * Large DOM trees increase memory usage, slow style calculations,
 * and cause expensive reflows. Recommended limits:
 * - Total nodes: <800 (good), <1500 (acceptable)
 * - Max depth: <32 levels
 * - Max children per element: <60
 *
 * With a render, the DOM the browser ended with is measured, scripts' elements
 * included, as Lighthouse does; without one, the HTML's own. The numbers
 * kept as page metrics are the HTML's in both, so runs with and without a
 * render stay comparable; the rendered ones are under `rendered`.
 */
export const domSizeRule = defineRule({
  id: 'perf-dom-size',
  name: 'DOM Size',
  description: 'Checks DOM size for performance impact (nodes, depth, children)',
  category: 'perf',
  weight: 15,
  run: (context: AuditContext) => {
    // A page that sent the browser elsewhere is measured by its own HTML
    const rendered = context.rendered$ && !renderedAnotherPage('perf-dom-size', context) ? context.rendered$ : undefined;
    const inHtml = calculateDomStats(context.$);
    const stats = rendered ? calculateDomStats(rendered) : inHtml;

    const issues: string[] = [];
    let severity: 'pass' | 'warn' | 'fail' = 'pass';

    // Check total nodes
    if (stats.totalNodes > THRESHOLDS.nodes.warning) {
      issues.push(`${stats.totalNodes.toLocaleString()} DOM nodes (recommended: <${THRESHOLDS.nodes.good})`);
      severity = 'fail';
    } else if (stats.totalNodes > THRESHOLDS.nodes.good) {
      issues.push(`${stats.totalNodes.toLocaleString()} DOM nodes (recommended: <${THRESHOLDS.nodes.good})`);
      severity = 'warn';
    }

    // Check max depth
    if (stats.maxDepth > THRESHOLDS.depth.warning) {
      issues.push(`Max depth: ${stats.maxDepth} (recommended: <${THRESHOLDS.depth.good})`);
      if (severity !== 'fail') severity = 'fail';
    } else if (stats.maxDepth > THRESHOLDS.depth.good) {
      issues.push(`Max depth: ${stats.maxDepth} at ${stats.deepestSelector}`);
      if (severity === 'pass') severity = 'warn';
    }

    // Check max children
    if (stats.maxChildren > THRESHOLDS.children.good) {
      issues.push(`Max children: ${stats.maxChildren} in ${stats.widestSelector} (recommended: <${THRESHOLDS.children.good})`);
      if (severity === 'pass') severity = 'warn';
    }

    const details = {
      ...inHtml,
      ...(rendered && { rendered: stats }),
      thresholds: THRESHOLDS,
    };

    if (severity === 'fail') {
      return fail('perf-dom-size', `DOM size is too large: ${issues.join('; ')}`, details);
    }

    if (severity === 'warn') {
      return warn('perf-dom-size', `DOM size could be optimized: ${issues.join('; ')}`, details);
    }

    return pass(
      'perf-dom-size',
      `DOM size is optimal (${stats.totalNodes.toLocaleString()} nodes, depth ${stats.maxDepth})`,
      details
    );
  },
});
