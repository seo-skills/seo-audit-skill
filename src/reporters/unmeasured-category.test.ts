/**
 * A category in which nothing could be measured has no score. The reports
 * printed the 0 it is stored with, in red, as if the site had failed it all.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../rules/loader.js';
import type { AuditResult } from '../types.js';
import { renderHtmlReport } from './html-reporter.js';
import { renderLlmReport } from './llm-reporter.js';
import { renderMarkdownReport } from './markdown-reporter.js';
import { renderTerminalReport } from './terminal.js';

const audit = (failCount: number) =>
  ({
    schemaVersion: 1, url: 'https://site.test/', overallScore: 90, timestamp: '2026-12-28T00:00:00.000Z', crawledPages: 1,
    categoryResults: [
      { categoryId: 'core', score: 90, passCount: 9, warnCount: 0, failCount: 1, results: [] },
      { categoryId: 'legal', score: 0, passCount: 0, warnCount: 0, failCount, notMeasuredCount: 1, results: [] },
    ],
  }) as unknown as AuditResult;

afterEach(() => vi.restoreAllMocks());

function terminal(result: AuditResult): string {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.join(' ')));
  renderTerminalReport(result);
  return lines.join('\n');
}

describe('a category in which nothing could be measured', () => {
  it('is shown as not measured, never as 0', () => {
    const result = audit(0);
    expect(renderMarkdownReport(result)).toMatch(/\| Legal[^|]*\| not measured \|/);
    expect(renderLlmReport(result)).toContain('<cat id="legal" score="not-measured"');
    expect(renderHtmlReport(result)).toMatch(/">Not measured<\/span>/);
    expect(renderHtmlReport(result)).not.toContain('>0/100<');
    const lines = terminal(result);
    expect(lines).toMatch(/Legal.*not measured/);
    expect(lines).not.toMatch(/Legal.* 0%/);
  });

  it('is told apart from one that failed everything', () => {
    const result = audit(1);
    expect(renderMarkdownReport(result)).toMatch(/\| Legal[^|]*\| 0 /);
    expect(renderLlmReport(result)).toContain('<cat id="legal" score="0"');
    expect(renderHtmlReport(result)).toContain('>0/100<');
    expect(terminal(result)).toMatch(/Legal.* 0%/);
  });
});
