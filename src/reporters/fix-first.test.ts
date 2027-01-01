/**
 * The list is in the order of points, which is not that of priority: a rule is
 * worth more in a category with little else measured, and priority does not know.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import '../rules/loader.js';
import { getAuditDetail } from '../dashboard/queries.js';
import { storedFindings } from '../mcp/stored-findings.js';
import { fail, pass, warn } from '../rules/define-rule.js';
import { getAuditsDatabase } from '../storage/index.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { buildCategoryResult } from '../scoring/scoring.js';
import type { AuditResult, RuleResult } from '../types.js';
import { fixFirst } from './fix-first.js';

const URL = 'https://shop.test/';
const at = (result: RuleResult, weight: number): RuleResult => ({ ...result, weight, details: { pageUrl: URL } });
const RESULT: AuditResult = {
  url: URL,
  overallScore: 60,
  categoryResults: [
    buildCategoryResult('core', [
      at(fail('core-title-length', 'Too long'), 8),
      ...['core-title-present', 'core-h1-present', 'core-canonical-present', 'core-description-present'].map((id) => at(pass(id, 'Fine'), 25)),
    ]),
    buildCategoryResult('social', [at(warn('social-og-title', 'Missing'), 5)]),
  ],
  timestamp: '2026-10-15T00:00:00.000Z',
  crawledPages: 1,
};
const byPoints = ['social-og-title', 'core-title-length'];

describe('the order of what to fix first', () => {
  let auditId: string;
  beforeAll(() => ({ auditId } = saveAuditToDatabase(RESULT)));

  it('is by points where priority says the opposite, live, stored and over MCP', () => {
    const detail = getAuditDetail(getAuditsDatabase(), auditId)!;
    const { findings } = storedFindings(getAuditsDatabase(), detail, { sort: 'points' }) as { findings: Array<{ ruleId: string; priority: number; points: number }> };
    const priority = (ruleId: string) => findings.find((finding) => finding.ruleId === ruleId)!.priority;
    expect(priority(byPoints[1]!), 'this data must tell the two orders apart').toBeGreaterThan(priority(byPoints[0]!));
    for (const result of [RESULT, detail.result as AuditResult]) {
      const { fixes } = fixFirst(result);
      expect(fixes.map(({ ruleId }) => ruleId)).toEqual(byPoints);
      expect(fixes[0]!.points).toBeGreaterThan(fixes[1]!.points);
    }
    expect(findings.map(({ ruleId }) => ruleId)).toEqual(byPoints);
  });
});
