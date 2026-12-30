/**
 * What a render measured travels in rule details: the LCP element and its
 * sub-parts, the largest layout shift and its cause, the phone-layout
 * readings and the axe violations a static rule also covers. Saved, read
 * back and printed as JSON, nothing is lost.
 */
import { describe, it, expect, afterEach } from 'vitest';
import '../rules/loader.js';
import { tempDatabase } from './audits-db/test-fixtures.js';
import { saveAuditToDatabase } from './save-audit.js';
import { getAuditDetail } from '../dashboard/queries.js';
import { renderJsonReport } from '../reporters/json.js';
import { buildCategoryResult } from '../scoring/scoring.js';
import { createTestContext } from '../testing/test-context.js';
import { lcpRule } from '../rules/perf/lcp.js';
import { clsRule } from '../rules/perf/cls.js';
import { lcpHintsRule } from '../rules/perf/lcp-hints.js';
import { lcpSubpartsRule } from '../rules/perf/lcp-subparts.js';
import { clsUnsizedImageRule } from '../rules/perf/cls-unsized-image.js';
import { fontSizeRule } from '../rules/mobile/font-size.js';
import { axeGroupRules } from '../rules/a11y/axe-rules.js';
import type { AuditResult, StoredAuditResult, CoreWebVitals, RuleResult } from '../types.js';

const PAGE_URL = 'https://example.com/page';

const CWV: CoreWebVitals = {
  lcp: 3400,
  lcpElement: 'main>img.hero',
  lcpResourceUrl: 'https://example.com/hero.jpg',
  lcpParts: { ttfb: 300, loadDelay: 2100, loadTime: 600, renderDelay: 400 },
  lcpNode: { tag: 'img', loading: 'lazy', currentSrc: 'https://example.com/hero.jpg' },
  cls: 0.3,
  clsLargestShiftTarget: 'p#para',
  clsShift: {
    time: 812,
    value: 0.3,
    sources: ['p#para'],
    precedingImages: [{ element: 'article>img', src: 'https://example.com/photo.jpg', sized: false, loadedAt: 805, height: 400 }],
  },
};

async function measuredAudit(): Promise<AuditResult> {
  const context = createTestContext('<html><body><img src="/hero.jpg" alt=""></body></html>', { url: PAGE_URL, cwv: CWV });
  context.renderedHtml = context.html;
  context.mobileProbes = {
    fontSizes: { sampledNodes: 4, sampledChars: 100, smallChars: 70, small: [{ element: 'footer>p', fontSize: 9, text: 'Terms' }] },
  };
  context.probes = {
    axe: {
      version: '4.14.1',
      violations: [{ id: 'button-name', impact: 'critical', tags: ['wcag2a'], help: 'Buttons must have discernible text', helpUrl: '', nodes: 1, targets: ['header>button.menu'] }],
    },
  };
  const page = (r: RuleResult): RuleResult => ({ ...r, details: { ...r.details, pageUrl: PAGE_URL } });
  const perf = await Promise.all([lcpRule, clsRule, lcpHintsRule, lcpSubpartsRule, clsUnsizedImageRule].map(async (rule) => page(await rule.run(context))));
  const advisory = new Set(['perf-lcp-subparts', 'perf-cls-unsized-image']);
  const names = axeGroupRules.find((rule) => rule.id === 'a11y-axe-names')!;
  return {
    url: PAGE_URL,
    overallScore: 50,
    timestamp: '2026-12-05T00:00:00.000Z',
    crawledPages: 1,
    categoryResults: [
      buildCategoryResult('perf', perf.map((r) => ({ ...r, weight: 10, ...(advisory.has(r.ruleId) && { advisory: true }) }))),
      buildCategoryResult('mobile', [{ ...page(await fontSizeRule.run(context)), weight: 15 }]),
      buildCategoryResult('a11y', [{ ...page(await names.run(context, {})), weight: 1, advisory: true }]),
    ],
  };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

describe('render measurements in stored audits', () => {
  it('come back from the database exactly as saved', async () => {
    const temp = tempDatabase();
    cleanups.push(temp.cleanup);
    const audit = await measuredAudit();
    const saved = saveAuditToDatabase(audit, { db: temp.db });
    const loaded = getAuditDetail(temp.db, saved.auditId)!.result;

    const rows = (result: StoredAuditResult) =>
      new Map(result.categoryResults.flatMap((c) => c.results).map((r) => [r.ruleId, r]));
    const before = rows(audit);
    const after = rows(loaded);
    for (const ruleId of [
      'cwv-lcp',
      'cwv-cls',
      'perf-lcp-hints',
      'perf-lcp-subparts',
      'perf-cls-unsized-image',
      'mobile-font-size',
      'a11y-axe-names',
    ]) {
      expect(after.get(ruleId)?.details, ruleId).toEqual(before.get(ruleId)?.details);
      expect(after.get(ruleId)?.message, ruleId).toBe(before.get(ruleId)?.message);
    }
    expect(after.get('cwv-lcp')?.details?.['parts']).toEqual(CWV.lcpParts);
    expect(after.get('perf-cls-unsized-image')?.details?.['image']).toEqual(CWV.clsShift!.precedingImages[0]);
    expect(after.get('a11y-axe-names')?.details?.['staticRuleViolations']).toHaveLength(1);
  });

  it('appear in the JSON report', async () => {
    const json = JSON.parse(renderJsonReport(await measuredAudit()));
    const all = json.categoryResults.flatMap((c: { results: RuleResult[] }) => c.results) as RuleResult[];
    const lcp = all.find((r) => r.ruleId === 'cwv-lcp')!;
    expect(lcp.details).toMatchObject({ element: 'main>img.hero', parts: CWV.lcpParts });
    const shift = all.find((r) => r.ruleId === 'perf-cls-unsized-image')!;
    expect(shift.details).toMatchObject({ image: { src: 'https://example.com/photo.jpg', sized: false } });
    expect(all.find((r) => r.ruleId === 'mobile-font-size')!.details).toMatchObject({ measured: 'phone-width render', smallChars: 70 });
  });
});
