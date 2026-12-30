/**
 * One entry for many pages gives the numbers of one of them. It says whose
 * they are, and a rule that said two things is one check.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../rules/loader.js';
import { renderLlmReport } from './llm-reporter.js';
import { renderMarkdownReport } from './markdown-reporter.js';
import { notMeasuredGroups } from './not-measured.js';
import { renderTerminalReport } from './terminal.js';
import type { AuditResult, RuleResult } from '../types.js';

const row = (ruleId: string, page: string, message: string, status: RuleResult['status'] = 'fail'): RuleResult => ({
  ruleId, status, score: 0, weight: status === 'not-measured' ? 0 : 1, message, details: { pageUrl: `https://example.com${page}` }, ...(status === 'not-measured' && { reason: 'needs-render' as const }),
});
const report = (results: RuleResult[]): AuditResult => ({
  url: 'https://example.com/', overallScore: 90, timestamp: '2026-12-30T00:00:00.000Z', crawledPages: 3,
  categoryResults: [{ categoryId: 'perf', score: 50, passCount: 0, warnCount: 0, failCount: results.length, results }],
});
function terminal(result: AuditResult): string {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void lines.push(args.join(' ')));
  renderTerminalReport(result);
  return lines.join('\n');
}
afterEach(() => vi.restoreAllMocks());

const size = (page: string, nodes: number) => row('perf-dom-size', page, `DOM has ${nodes} nodes`);

describe('a finding whose numbers differ between pages', () => {
  it('says they are those of the first page, in each report', () => {
    const result = report([size('/a', 5859), size('/b', 3100)]);
    expect(renderMarkdownReport(result)).toContain('Message (numbers of the first page; others differ):');
    expect(terminal(result)).toContain('(numbers of the first page; others differ)');
    expect(renderLlmReport(result)).toContain('<msg numbers="first page">');
  });
  it('says nothing when every page has the same', () => {
    const result = report([size('/a', 5859), size('/b', 5859)]);
    expect(renderMarkdownReport(result)).not.toContain('first page');
    expect(terminal(result)).not.toContain('first page');
    expect(renderLlmReport(result)).not.toContain('numbers=');
  });
});

describe('the number of failing checks', () => {
  it('counts a rule that said two things once', () => {
    const result = report([size('/a', 5859), row('perf-dom-size', '/b', 'DOM is too deep'), row('perf-page-weight', '/b', 'Too heavy')]);
    expect(renderMarkdownReport(result)).toContain('Found 2 failing checks');
  });
});

describe('a check not measured for two reasons', () => {
  it('is listed with what it said on the most pages', () => {
    const said = (page: string, message: string) => row('a11y-color-contrast', page, message, 'not-measured');
    const [group] = notMeasuredGroups(report([said('/a', 'No colours'), said('/b', 'Colours are fine'), said('/c', 'Colours are fine')]));
    expect(group!.checks).toEqual([{ ruleId: 'a11y-color-contrast', message: 'Colours are fine' }]);
  });
});
