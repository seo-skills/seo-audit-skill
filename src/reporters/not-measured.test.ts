/** Not-measured checks by reason, in every report a person reads, and values that need their name */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../rules/loader.js';
import { renderTerminalReport } from './terminal.js';
import { renderMarkdownReport } from './markdown-reporter.js';
import { renderHtmlReport } from './html-reporter.js';
import { notMeasuredGroups, notMeasuredReason } from './not-measured.js';
import type { AuditResult, RuleResult } from '../types.js';

const row = (ruleId: string, more: Partial<RuleResult> = {}): RuleResult => ({
  ruleId, status: 'not-measured', score: 0, weight: 0, message: `${ruleId} took no reading`, details: { pageUrl: 'https://example.com/' }, ...more,
});

function report(results: RuleResult[], extras?: AuditResult['extras']): AuditResult {
  return {
    url: 'https://example.com/', overallScore: 90, timestamp: '2026-12-27T00:00:00.000Z', crawledPages: 1, ...(extras && { extras }),
    categoryResults: [{
      categoryId: 'core', score: 90, passCount: 0,
      warnCount: results.filter((r) => r.status === 'warn').length, failCount: 0,
      notMeasuredCount: results.filter((r) => r.status === 'not-measured').length, results,
    }],
  } as AuditResult;
}

function terminal(result: AuditResult): string {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void lines.push(args.join(' ')));
  renderTerminalReport(result);
  return lines.join('\n').replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '');
}
afterEach(() => vi.restoreAllMocks());

const mixed = report([
  row('core-a', { reason: 'needs-render' }),
  row('core-a', { reason: 'needs-render', details: { pageUrl: 'https://example.com/b' } }),
  row('core-b', { reason: 'needs-render' }),
  row('core-c', { reason: 'not-applicable' }),
  row('core-old'),
  row('core-hidden', { reason: 'disabled', overridden: { priority: 'ignore' } } as Partial<RuleResult>),
]);

describe('not-measured checks by reason', () => {
  it('counts each check once per reason, largest group first', () => {
    expect(notMeasuredGroups(mixed).map((g) => [g.reason, g.checks.map((c) => c.ruleId)])).toEqual([
      ['needs-render', ['core-a', 'core-b']],
      ['not-applicable', ['core-c']],
      [undefined, ['core-old']],
    ]);
  });

  it('uses the labels the dashboard uses', () => {
    // Read as text: `ui/` is outside this TypeScript project
    const source = readFileSync(new URL('../../ui/lib/audit-state.ts', import.meta.url), 'utf8');
    const table = source.slice(source.indexOf('NOT_MEASURED_REASONS:'), source.indexOf('};'));
    const labels = [...table.matchAll(/^ {2}'?([\w-]+)'?: \{ label: '([^']+)'/gm)];
    expect(labels).toHaveLength(10);
    for (const [, reason, label] of labels) expect(notMeasuredReason(reason).label).toBe(label);
    expect(notMeasuredReason('from-a-newer-build').label).toBe('not measured (from-a-newer-build)');
  });

  it('says so in the terminal, and still lists every check with its reason', () => {
    const text = terminal(mixed);
    expect(text).toContain('needs a browser render: 2 checks; rerun with --render');
    expect(text).toContain('did not apply: 1 check\n');
    expect(text).toMatch(/core-c .*\(not measured: did not apply\)/);
    expect(text).toMatch(/core-old .*\(not measured\)/);
  });

  it('is a section in Markdown and HTML, with each check named', () => {
    const markdown = renderMarkdownReport(mixed);
    expect(markdown).toContain('| needs a browser render | 2 | rerun with \\-\\-render, or with the option the check names |');
    expect(markdown).toContain('- `core-c`: core\\-c took no reading');
    const html = renderHtmlReport(mixed);
    expect(html).toContain('id="not-measured"');
    expect(html).toContain('Not measured: did not apply');
    expect(renderHtmlReport(report([]))).not.toContain('id="not-measured"');
  });
});

describe('what a terminal line leaves unsaid', () => {
  it('names a value that means nothing alone, and not one that does', () => {
    const text = terminal(report([row('core-x', { status: 'warn', weight: 1, details: { linkCount: 31, tags: ['a'], href: 'https://example.com/x', found: 'two words' } })]));
    expect(text).toContain('→ linkCount: 31');
    expect(text).toContain('→ tags: ["a"]');
    expect(text).toContain('→ https://example.com/x');
    expect(text).toContain('→ two words');
  });

  it('counts the custom values and pages it does not print', () => {
    const pages = Array.from({ length: 12 }, (_, i) => `https://example.com/${i}`);
    const custom = {
      searches: [{ name: 'no lorem', expect: 'absent', severity: 'warn', checked: 12, failing: 12, stopped: 0, failingPages: pages }],
      extractions: [{ name: 'price', pages: pages.map((url) => ({ url, values: ['1', '2', '3', '4', '5'] })) }],
    };
    const result = report([], { custom } as unknown as AuditResult['extras']);
    const text = terminal(result);
    expect(text).toContain('1, 2, 3 (+2 more)');
    expect(text).toContain('... +9 more pages');
    expect(renderHtmlReport(result)).toContain('and 2 more; the JSON report lists every page');
  });
});
