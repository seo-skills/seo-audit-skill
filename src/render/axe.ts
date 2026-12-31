import type { ContrastPair } from '../shared/contrast-pairs.js';
import type { RenderProbe } from './probe.js';

/** One axe rule that found problems on the page */
export interface AxeViolation {
  id: string;
  impact: 'minor' | 'moderate' | 'serious' | 'critical' | null;
  /** WCAG tags, such as wcag2aa or wcag143 */
  tags: string[];
  help: string;
  helpUrl: string;
  /** Elements affected */
  nodes: number;
  /** CSS selectors of the first few */
  targets: string[];
  /** For a contrast rule, the colours it failed on, the most used first. Absent in results stored by older versions */
  colors?: ContrastPair[];
}

export interface AxeResult {
  version: string;
  violations: AxeViolation[];
  /** What a person has to look at before it is a problem: the rules in {@link REVIEWED}. Absent in results stored by older versions */
  needsReview?: AxeViolation[];
}

/**
 * Rules axe never reports as violations: whatever they find is "incomplete",
 * for a person to look at. `configure` below makes it give what they did find
 * apart from what it could not read, such as a sound file that did not load.
 */
const REVIEWED = ['frame-title-unique', 'no-autoplay-audio'];

/** Colour pairs kept of one page */
const MAX_PAIRS = 10;

let source: string | undefined;

/**
 * Runs axe-core in the rendered page: every rule except experimental and
 * deprecated ones, reporting violations, and apart from them what the two
 * {@link REVIEWED} rules found. Other "needs review" results are left out;
 * they are noise as findings (`frame-tested` gives one for every sound iframe).
 *
 * axe downloads every stylesheet of another origin again, by XHR, before it
 * runs. Those requests are not the page's, and one the other server does not
 * allow lands in its console and among its failed requests. None of the rules
 * run here reads them (`css-orientation-lock`, which does, is experimental),
 * so only the media preload stays, which `no-autoplay-audio` needs.
 */
export const AXE_PROBE: RenderProbe = {
  id: 'axe',
  family: 'accessibilityEngine',
  timeoutMs: 15_000,
  script: async () => {
    // Loaded on the first render only: 1.4 MB of script a static run never needs
    if (source === undefined) {
      // CommonJS: wrapped in `default` under ESM, bare under a CJS bundle
      const loaded = (await import('axe-core')) as unknown as { default?: { source: string }; source?: string };
      source = loaded.default?.source ?? loaded.source ?? '';
    }
    return `${source};
(async () => {
  const ids = axe.getRules()
    .filter((rule) => !rule.tags.includes('experimental') && !rule.tags.includes('deprecated'))
    .map((rule) => rule.ruleId);
  const reviewed = ${JSON.stringify(REVIEWED)};
  axe.configure({ rules: reviewed.map((id) => ({ id, reviewOnFail: false })) });
  const result = await axe.run(document, { runOnly: { type: 'rule', values: ids }, resultTypes: ['violations'], preload: { assets: ['media'] } });
  const colorsOf = (nodes) => {
    const pairs = new Map();
    for (const node of nodes) {
      const data = (node.any.find((check) => check.data && check.data.fgColor && check.data.bgColor) || {}).data;
      if (!data) continue;
      const needed = parseFloat(data.expectedContrastRatio);
      const key = data.fgColor + ' ' + data.bgColor + ' ' + needed;
      const pair = pairs.get(key) || { text: data.fgColor, background: data.bgColor, ratio: data.contrastRatio, needed, elements: 0 };
      pair.elements++;
      pairs.set(key, pair);
    }
    return [...pairs.values()].sort((a, b) => b.elements - a.elements).slice(0, ${MAX_PAIRS});
  };
  const found = result.violations.map((v) => ({
      id: v.id,
      impact: v.impact || null,
      tags: v.tags.filter((tag) => /^wcag/.test(tag)),
      help: v.help,
      helpUrl: v.helpUrl,
      nodes: v.nodes.length,
      targets: v.nodes.slice(0, 5).map((node) => [].concat(node.target).join(' ')),
      ...(v.id.startsWith('color-contrast') && { colors: colorsOf(v.nodes) }),
    }));
  return {
    version: axe.version,
    violations: found.filter((v) => !reviewed.includes(v.id)),
    needsReview: found.filter((v) => reviewed.includes(v.id)),
  };
})()`;
  },
};
