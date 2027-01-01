/**
 * The lists of findings have what advisory rules found and the totals do not:
 * "Found 4 failing checks" stood over "Failures: 0". Each report says how many
 * of its listed findings are advisory, and keeps both numbers.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../rules/loader.js';
import { categories } from '../categories/index.js';
import { buildAuditResult, buildCategoryResult } from '../scoring/scoring.js';
import { tallyResults } from '../scoring/rule-tally.js';
import { getAuditDetail } from '../dashboard/queries.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { tempDatabase } from '../storage/audits-db/test-fixtures.js';
import type { AuditResult, RuleResult } from '../types.js';
import { renderHtmlReport } from './html-reporter.js';
import { renderLlmReport } from './llm-reporter.js';
import { renderMarkdownReport } from './markdown-reporter.js';
import { renderTerminalReport } from './terminal.js';

const PAGE = 'https://example.com/';
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

const row = (ruleId: string, status: 'pass' | 'warn' | 'fail', advisory = false): RuleResult => ({
  ruleId,
  status,
  score: { pass: 100, warn: 50, fail: 0 }[status],
  weight: 5,
  message: `${ruleId} says ${status}`,
  details: { pageUrl: PAGE },
  ...(advisory && { advisory: true }),
});

/** No scored failure and one scored warning, beside two failures and one warning of advisory rules */
const ROWS = [
  row('core-title-present', 'pass'),
  row('core-description-length', 'warn'),
  row('core-canonical-loop', 'fail', true),
  row('core-title-length', 'fail', true),
  row('core-canonical-header', 'warn', true),
  row('core-canonical-present', 'pass', true),
];

function audit(rows: RuleResult[]): AuditResult {
  const category = { ...buildCategoryResult('core', rows), rules: tallyResults(rows), results: rows.filter((r) => r.status !== 'pass') };
  return buildAuditResult(PAGE, [category], categories, '2026-12-25T00:00:00.000Z', 1, undefined, undefined, { pages: [PAGE], detail: 'per-page' });
}

function terminal(result: AuditResult): string {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  renderTerminalReport(result);
  return log.mock.calls.map((args) => args.join(' ')).join('\n').replace(ANSI, '');
}

afterEach(() => vi.restoreAllMocks());

describe('findings of advisory rules beside the totals that leave them out', () => {
  const result = audit(ROWS);

  it('are told apart in Markdown', () => {
    const text = renderMarkdownReport(result);
    expect(text).toContain('Found 2 failing checks (2 advisory, not scored), most important first:');
    expect(text).toContain('Found 2 checks with a warning (1 advisory, not scored), most important first:');
    expect(text).toContain('Failures | 0 |');
    expect(text).toContain('Warnings | 1 |');
  });

  it('are told apart in the terminal, above the list and at the end', () => {
    const text = terminal(result);
    expect(text).toContain('Total: 1 passed, 1 warnings, 0 errors; advisory, not scored: 2 errors, 1 warning');
    expect(text).toContain('0 failed • advisory, not scored: 2 failed, 1 warning');
  });

  it('are told apart in the LLM report', () => {
    const text = renderLlmReport(result);
    expect(text).toContain('warnings="1" failures="0" notMeasured="0" advisoryWarnings="1" advisoryFailures="2"/>');
    expect(text).toContain('<issues count="4" total="4" advisory="3">');
  });

  it('are told apart in the HTML report, on the tabs and on each card', () => {
    const html = renderHtmlReport(result);
    expect(html).toContain('Failures <span class="filter-tab-count">2</span> <span class="filter-tab-advisory">(2 advisory, not scored)</span>');
    expect(html).toContain('Warnings <span class="filter-tab-count">2</span> <span class="filter-tab-advisory">(1 advisory, not scored)</span>');
    expect(html.match(/Advisory: reported, not scored/g)).toHaveLength(3);
  });

  it('are not mentioned where there are none', () => {
    const scored = audit([row('core-title-present', 'fail'), row('core-canonical-present', 'pass', true)]);
    expect(renderMarkdownReport(scored)).toContain('Found 1 failing check, most important first:');
    expect(terminal(scored)).not.toContain('advisory, not scored');
    expect(renderLlmReport(scored)).not.toMatch(/advisory(?:Warnings|Failures)?="/);
    expect(renderHtmlReport(scored)).not.toContain('class="filter-tab-advisory"');
  });
});

describe('a stored audit, which has one row for all pages of a rule', () => {
  it('counts what advisory rules found by page, as the run itself did', () => {
    const { db, cleanup } = tempDatabase();
    try {
      const on = (ruleId: string, status: 'pass' | 'warn' | 'fail', page: number, advisory = true) => ({ ...row(ruleId, status, advisory), details: { pageUrl: `${PAGE}${page}` } });
      const rows = [
        // One rule that fails on some pages and warns on others: its row says "fail"
        ...[1, 2, 3].map((page) => on('core-canonical-loop', 'fail', page)),
        ...[4, 5].map((page) => on('core-canonical-loop', 'warn', page)),
        ...[1, 2, 3, 4].map((page) => on('core-canonical-header', 'warn', page)),
        on('core-canonical-header', 'pass', 5),
        ...[1, 2, 3, 4, 5].map((page) => on('core-description-length', 'fail', page, false)),
      ];
      const live = { ...audit(rows), crawledPages: 5 };
      const { auditId } = saveAuditToDatabase(live, { db });
      const stored = getAuditDetail(db, auditId)!.result as AuditResult;
      const attribute = 'advisoryWarnings="6" advisoryFailures="3"';
      expect(renderLlmReport(live)).toContain(attribute);
      expect(renderLlmReport(stored)).toContain(attribute);
      const total = /advisory, not scored: 3 errors, 6 warnings/;
      expect(terminal(live)).toMatch(total);
      vi.restoreAllMocks();
      expect(terminal(stored)).toMatch(total);
    } finally {
      cleanup();
    }
  });
});
