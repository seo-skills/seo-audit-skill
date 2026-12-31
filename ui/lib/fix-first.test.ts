/**
 * "Fix first" is one list on every surface: the checks, points and order of the
 * dashboard's queue, for a live and a stored audit alike. The issue lists keep
 * failures before warnings, so the check worth most is not their first.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import '../../src/rules/loader.js';
import { rankedFixes } from './fixes.js';
import { summaryDocument } from '../../src/dashboard/audit-json.js';
import { getAuditDetail } from '../../src/dashboard/queries.js';
import type { AuditDetail } from '../../src/dashboard/contract.js';
import { storedFindings } from '../../src/mcp/stored-findings.js';
import { fail, notMeasured, pass, warn } from '../../src/rules/define-rule.js';
import { applyRuleOverrides } from '../../src/rules/overrides.js';
import { buildCategoryResult } from '../../src/scoring/scoring.js';
import { getAuditsDatabase } from '../../src/storage/index.js';
import { saveAuditToDatabase } from '../../src/storage/save-audit.js';
import type { AuditResult, RuleOverrideMark, RuleResult, StoredAuditResult } from '../../src/types.js';
import { formatPoints } from '../../src/reporters/fix-brief.js';
import { CAPPED_POINTS, FIX_FIRST_LIMIT, fixFirst, roundPoints, withFixFirst } from '../../src/reporters/fix-first.js';
import { getFixSuggestion } from '../../src/reporters/fix-suggestions.js';
import { renderLlmReport } from '../../src/reporters/llm-reporter.js';
import { renderMarkdownReport } from '../../src/reporters/markdown-reporter.js';

const PAGES = Array.from({ length: 10 }, (_, i) => `https://shop.test/p${i}`);
const on = (weight: number, result: (i: number) => RuleResult) =>
  PAGES.map((pageUrl, i): RuleResult => {
    const said = result(i);
    return { ...said, weight: said.weight === 0 ? 0 : weight, details: { ...said.details, pageUrl } };
  });

function audit(): AuditResult {
  const result: AuditResult = {
    url: PAGES[0]!,
    overallScore: 60,
    categoryResults: [
      buildCategoryResult('core', [
        // Few pages fail: worth little, and put first in line by the config
        ...on(1, (i) => (i < 3 ? fail('core-favicon-present', 'No favicon') : pass('core-favicon-present', 'Fine'))),
        // Every page warns: worth the most
        ...on(25, () => warn('core-title-present', 'Title is short')),
        ...on(10, (i) => (i < 2 ? fail('core-h1-present', 'No H1') : i < 5 ? warn('core-h1-present', 'Two H1') : pass('core-h1-present', 'Fine'))),
        ...on(5, (i) => (i < 1 ? warn('core-description-present', 'No description') : pass('core-description-present', 'Fine'))),
        ...on(5, () => warn('core-title-unique', 'Same title')),
        ...on(5, () => ({ ...fail('core-nosnippet', 'Blocks snippets'), advisory: true })),
      ]),
      buildCategoryResult('perf', on(5, () => notMeasured('cwv-lcp', 'Not measured'))),
    ],
    timestamp: '2026-10-15T00:00:00.000Z',
    crawledPages: PAGES.length,
    coverage: { pages: PAGES, detail: 'per-page' },
  };
  return applyRuleOverrides(result, { 'core-title-unique': { priority: 'ignore' }, 'core-favicon-present': { priority: 'high' } });
}

const live = audit();
let detail: AuditDetail;
let stored: AuditResult;

beforeAll(() => {
  const marks: Record<string, RuleOverrideMark> = { 'core-title-unique': { priority: 'ignore' }, 'core-favicon-present': { priority: 'high' } };
  const { auditId } = saveAuditToDatabase({ ...audit(), extras: { overrides: marks } });
  detail = getAuditDetail(getAuditsDatabase(), auditId)!;
  stored = detail.result as AuditResult;
});

const llmList = (xml: string) =>
  [...(/<fix-first[\s\S]*?<\/fix-first>/.exec(xml)?.[0] ?? '').matchAll(/<fix rule="([^"]+)" points="([^"]+)" status="(\w+)" pages="(\d+)" of="(\d+)">/g)].map((m) => [m[1], Number(m[2]), m[3], Number(m[4]), Number(m[5])]);

describe('what to fix first', () => {
  it('has the checks, points, pages and order of the dashboard, live and stored', () => {
    const queue = rankedFixes(stored, detail.ruleMetadata);
    const expected = queue.map((fix) => [fix.ruleId, fix.status, fix.affectedPages, fix.measuredPages]);
    expect(expected[0]).toEqual(['core-title-present', 'warn', 10, 10]);
    expect(expected.map(([ruleId]) => ruleId).sort()).toEqual(['core-description-present', 'core-favicon-present', 'core-h1-present', 'core-title-present']);
    // Moved up by its override, over a check worth more; its points stay as they are
    const place = (ruleId: string) => queue.findIndex((fix) => fix.ruleId === ruleId);
    expect(place('core-favicon-present')).toBeLessThan(place('core-description-present'));
    expect(queue[place('core-favicon-present')]!.points).toBeLessThan(queue[place('core-description-present')]!.points);
    for (const result of [live, stored]) {
      const first = fixFirst(result);
      expect(first.fixes.map((fix) => [fix.ruleId, fix.status, fix.pages, fix.measuredPages])).toEqual(expected);
      first.fixes.forEach((fix, i) => expect(fix.points).toBeCloseTo(queue[i]!.points, 9));
      expect(first.fixes[0]).toMatchObject({ categoryId: 'core', fix: getFixSuggestion('core-title-present') });
    }
  });

  it('counts what the config hides as missing, and does not name it', () => {
    const all = rankedFixes(stored, detail.ruleMetadata, { includeIgnored: true });
    const { total, missingPoints } = fixFirst(stored);
    expect(total).toBe(4);
    expect(missingPoints).toBeCloseTo(all.reduce((sum, fix) => sum + fix.points, 0), 9);
    expect(all.length).toBe(5);
  });

  it('is cut to ten, and says of how many', () => {
    expect(FIX_FIRST_LIMIT).toBe(10);
    const cut = fixFirst(live, 2);
    expect([cut.fixes.length, cut.total]).toEqual([2, 4]);
  });

  it('stands before the issues of the LLM report, whose own order is unchanged', () => {
    for (const result of [live, stored]) {
      const xml = renderLlmReport(result);
      expect(xml.indexOf('<fix-first ')).toBeGreaterThan(0);
      expect(xml.indexOf('<fix-first ')).toBeLessThan(xml.indexOf('<issues '));
      expect(llmList(xml)).toEqual(fixFirst(result).fixes.map((fix) => [fix.ruleId, roundPoints(fix.points), fix.status, fix.pages, fix.measuredPages]));
      expect(/<issue severity="(\w+)"/.exec(xml)![1]).toBe('critical');
      const points = new Map(rankedFixes(stored, detail.ruleMetadata).map((fix) => [fix.ruleId, roundPoints(fix.points)]));
      const issues = [...xml.matchAll(/<issue severity="\w+" rule="([^"]+)"[^>]* points="([^"]+)"/g)];
      expect(issues.length).toBeGreaterThanOrEqual(5);
      for (const [, rule, worth] of issues) expect(Number(worth), rule).toBe(points.get(rule!) ?? 0);
    }
  });

  it('is a table before the findings of the Markdown report, with the points as the dashboard prints them', () => {
    for (const result of [live, stored]) {
      const text = renderMarkdownReport(result);
      expect(text.indexOf('## Fix First')).toBeGreaterThan(0);
      expect(text.indexOf('## Fix First')).toBeLessThan(text.indexOf('## Category Breakdown'));
      const rows = [...text.matchAll(/^\| (\S+) \| `([^`]+)` \| (\d+) of (\d+) \|/gm)].map((m) => [m[1]!.replace(/\\/g, ''), m[2], Number(m[3]), Number(m[4])]);
      expect(rows).toEqual(rankedFixes(stored, detail.ruleMetadata).map((fix) => [formatPoints(fix.points), fix.ruleId, fix.affectedPages, fix.measuredPages]));
    }
  });

  it('is in the JSON of a stored audit, beside everything that was there', () => {
    const { result, audit: about } = summaryDocument(detail);
    expect(result.fixFirst).toEqual(fixFirst(stored));
    expect(about).toEqual(detail.audit);
    const { fixFirst: _list, ...rest } = result;
    expect(rest).toEqual(detail.result);
    expect(detail.result).not.toHaveProperty('fixFirst');
  });

  it('is absent, not empty, for an audit that read no page', () => {
    const none = { ...live, overallScore: null, crawledPages: 0, categoryResults: [] } as unknown as StoredAuditResult;
    expect(withFixFirst(none)).not.toHaveProperty('fixFirst');
  });

  it('says that no fix moves a capped score', () => {
    const capped = { ...live, scoreCap: { uncappedScore: 60, caps: [{ id: 'noindex', ceiling: 20, reason: 'Not indexed' }] } };
    expect(fixFirst(capped).note).toBe(CAPPED_POINTS);
    expect(renderLlmReport(capped)).toContain(CAPPED_POINTS);
    expect(renderMarkdownReport(capped)).toContain(CAPPED_POINTS);
    expect(renderLlmReport(live)).not.toContain(CAPPED_POINTS);
    expect(fixFirst(live)).not.toHaveProperty('note');
  });

  it('never rounds a fix that is worth something to 0', () => {
    expect([0.546, 0.01, 0.0042, 0].map(roundPoints)).toEqual([0.55, 0.01, 0.004, 0]);
  });
});

describe('get_findings', () => {
  const ask = (query: Parameters<typeof storedFindings>[2]) => storedFindings(getAuditsDatabase(), detail, query)!;

  it('gives every finding its points, and none to a check that was not measured', () => {
    const points = new Map(rankedFixes(stored, detail.ruleMetadata).map((fix) => [fix.ruleId, roundPoints(fix.points)]));
    const { findings } = ask({});
    expect(findings.map((f) => f.status)).toEqual(['fail', 'fail', 'fail', 'warn', 'warn', 'not-measured']);
    for (const f of findings) expect(f.points, f.ruleId).toBe(f.status === 'not-measured' ? null : (points.get(f.ruleId) ?? 0));
  });

  it('sorts by points in the order of the dashboard, a page at a time too', () => {
    const queue = rankedFixes(stored, detail.ruleMetadata).map((fix) => fix.ruleId);
    const sorted = ask({ sort: 'points' });
    expect(sorted.findings.map((f) => f.ruleId)).toEqual([...queue, 'core-nosnippet', 'cwv-lcp']);
    expect(ask({ sort: 'points', limit: 2, cursor: '2' }).findings.map((f) => f.ruleId)).toEqual(queue.slice(2, 4));
    const page = ask({ sort: 'points', url: PAGES[0] }).findings;
    expect(page.map((f) => f.ruleId)).toEqual([...queue, 'core-nosnippet', 'cwv-lcp']);
    expect(page[0]!.points).toBe(sorted.findings[0]!.points);
  });
});
