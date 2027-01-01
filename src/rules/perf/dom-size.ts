import { isTag, type Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { writtenChildren, writtenParent } from '../../pages/parse-html.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { counted } from '../count.js';
import { isUnrenderedScriptShell } from '../../pages/script-shell.js';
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
  /** Most children the browser lays out, given when it is not `maxChildren`: a closed list (a drop-down, a datalist), what the markup hides, and scripts and styles get no box */
  widestLaidOut?: { children: number; selector: string };
}

/**
 * Whether the options inside get no box: a drop-down (`<select>` that shows
 * one line) or a `<datalist>`. Chrome gives 272 options of a closed list no
 * layout box, and each one of a `<select multiple>` or `size="5"`. They are
 * nodes all the same and count in the total.
 */
function isClosedList(el: Element): boolean {
  const name = el.name.toLowerCase();
  if (name === 'datalist') return true;
  const select = name === 'optgroup' ? (writtenParent(el) as Element | null) : el;
  return select?.name?.toLowerCase() === 'select' && !('multiple' in select.attribs) && !(parseInt(select.attribs['size'] ?? '', 10) > 1);
}

/** Elements that never get a box, wherever they stand */
const NO_BOX: ReadonlySet<string> = new Set(['script', 'style', 'template', 'noscript', 'link', 'meta']);

/** Hidden by its own markup: nothing in it is laid out until a script shows it */
const isHidden = ({ attribs }: Element): boolean => 'hidden' in attribs || /(?:^|;)\s*display\s*:\s*none/i.test(attribs['style'] ?? '');

/**
 * Calculate DOM statistics
 */
export function calculateDomStats($: AuditContext['$']): DomStats {
  let totalNodes = 0;
  let maxDepth = 0;
  let maxChildren = 0;
  let deepestSelector = '';
  let widestSelector = '';
  let laidOut = 0;
  let laidOutSelector = '';

  const describe = (el: Element): string => {
    const tagName = el.name.toLowerCase();
    const className = el.attribs['class']?.split(' ')[0];
    return el.attribs['id'] ? `${tagName}#${el.attribs['id']}` : className ? `${tagName}.${className}` : tagName;
  };

  // A parent comes before its children, so its depth is known by then. An
  // element whose parent is not in the map is a child of <body>: depth 1
  const depths = new Map<unknown, number>();
  const hidden = new Set<unknown>();
  $('body *').each((_, el) => {
    totalNodes++;

    const depth = (depths.get(writtenParent(el)) ?? 0) + 1;
    depths.set(el, depth);
    if (hidden.has(writtenParent(el)) || isHidden(el)) hidden.add(el);
    if (depth > maxDepth) {
      maxDepth = depth;
      deepestSelector = describe(el);
    }

    const children = writtenChildren(el).filter(isTag);
    const childCount = children.length;
    if (childCount > maxChildren) {
      maxChildren = childCount;
      widestSelector = describe(el);
    }
    if (childCount > laidOut && !hidden.has(el) && !isClosedList(el)) {
      const boxes = children.filter((child) => !NO_BOX.has(child.name)).length;
      if (boxes <= laidOut) return;
      laidOut = boxes;
      laidOutSelector = describe(el);
    }
  });

  return {
    totalNodes,
    maxDepth,
    maxChildren,
    deepestSelector,
    widestSelector,
    ...(laidOut < maxChildren && { widestLaidOut: { children: laidOut, selector: laidOutSelector } }),
  };
}

/**
 * Rule: Check DOM size for performance impact
 *
 * Large DOM trees increase memory usage, slow style calculations,
 * and cause expensive reflows. Recommended limits:
 * - Total nodes: <800 (good), <1500 (acceptable)
 * - Max depth: <32 levels
 * - Max children per element: <60, the options of a drop-down, scripts, styles and what the markup hides left out
 *
 * With a render, the DOM the browser ended with is measured, scripts' elements
 * included, as Lighthouse does; without one, the HTML's own. The numbers
 * kept as page metrics are the HTML's in both, so runs with and without a
 * render stay comparable; the rendered ones are under `rendered`.
 *
 * HTML that is only a shell scripts fill does not pass without a render: its
 * few elements are not the page's. One that is too large as it is still counts,
 * and a short page that shows an image is no shell.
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

    // Check max children, those left out that get no layout: a closed list's
    // options (a list of countries cannot be made shorter), scripts, styles
    const widest = stats.widestLaidOut ?? { children: stats.maxChildren, selector: stats.widestSelector };
    if (widest.children > THRESHOLDS.children.good) {
      issues.push(`Max children: ${widest.children} in ${widest.selector} (recommended: <${THRESHOLDS.children.good})`);
      if (severity === 'pass') severity = 'warn';
    }

    const details = {
      ...inHtml,
      ...(rendered && { rendered: stats }),
      thresholds: THRESHOLDS,
    };

    if (severity === 'fail') {
      return fail('perf-dom-size', `${stats.totalNodes > THRESHOLDS.nodes.warning ? 'DOM size is too large' : 'DOM is nested deeper than recommended'}: ${issues.join('; ')}`, details);
    }

    if (severity === 'warn') {
      return warn('perf-dom-size', `${stats.totalNodes > THRESHOLDS.nodes.good ? 'DOM size could be optimized' : 'DOM is small as a whole, with a part past the recommended size, which seldom slows a page'}: ${issues.join('; ')}`, details);
    }

    if (isUnrenderedScriptShell(context) && context.images.length === 0) {
      return notMeasured(
        'perf-dom-size',
        `The HTML shows next to nothing before its scripts run (${counted(stats.totalNodes, 'element')}); how large the DOM gets takes a browser render to see`,
        details,
        'needs-render'
      );
    }

    return pass(
      'perf-dom-size',
      `DOM size is optimal (${stats.totalNodes.toLocaleString()} nodes, depth ${stats.maxDepth})`,
      details
    );
  },
});
