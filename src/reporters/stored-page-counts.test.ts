/**
 * A stored audit keeps five pages of each finding and counts them all. The
 * reports counted the five ("and 2 more" of 76 pages), and called every page
 * failed when some of them only warned.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import '../rules/loader.js';
import type { StoredAuditResult } from '../types.js';
import { renderMarkdownReport } from './markdown-reporter.js';
import { renderLlmReport } from './llm-reporter.js';
import { renderHtmlReport } from './html-reporter.js';
import { renderTerminalReport } from './terminal.js';

const samplePages = Array.from({ length: 5 }, (_, i) => ({ pageUrl: `https://site.test/p${i}`, status: 'fail', message: 'No canonical link' }));
const stored = (failedPages: number, warnedPages: number) =>
  ({
    url: 'https://site.test/', overallScore: 60, timestamp: '2026-12-28T00:00:00.000Z', crawledPages: 76,
    coverage: { pages: samplePages.map((page) => page.pageUrl), detail: 'per-rule' },
    categoryResults: [{
      categoryId: 'core', score: 60, passCount: 0, warnCount: 0, failCount: 1,
      results: [{
        ruleId: 'core-canonical-present', ruleName: 'Canonical', status: 'fail', score: 0, weight: 1, message: 'No canonical link', priority: 1,
        totalPages: 76, measuredPages: 76, affectedPages: failedPages + warnedPages, failedPages, warnedPages, notMeasured: false, samplePages,
      }],
    }],
  }) as unknown as StoredAuditResult;

afterEach(() => vi.restoreAllMocks());

function terminal(result: StoredAuditResult): string {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.join(' ')));
  renderTerminalReport(result);
  return lines.join('\n');
}

describe('the pages of a stored finding', () => {
  it('are all counted beside the ones named', () => {
    expect(renderMarkdownReport(stored(39, 0))).toContain('39 of 76 pages — https://site\\.test/p0, https://site\\.test/p1, https://site\\.test/p2 and 36 more');
  });

  it('are split when some failed and some warned', () => {
    const mixed = stored(18, 21);
    expect(renderMarkdownReport(mixed)).toContain('39 of 76 pages (18 failed, 21 with a warning) —');
    expect(renderLlmReport(mixed)).toContain('pages="39" of="76" failed="18" warned="21"');
    expect(renderHtmlReport(mixed as never)).toContain('39 pages affected (18 failed, 21 with a warning)');
    expect(terminal(mixed)).toContain('(39 pages: 18 failed, 21 with a warning)');
  });

  it('are not split when all ended the same way', () => {
    expect(renderMarkdownReport(stored(39, 0))).not.toContain('with a warning)');
    expect(renderLlmReport(stored(39, 0))).not.toContain('warned=');
  });

  it('may say something else than the first one, whose message is shown', () => {
    const many = stored(39, 0);
    expect(renderMarkdownReport(many)).toContain('**Message (first page; others may differ):** No canonical link');
    expect(renderHtmlReport(many as never)).toContain('No canonical link (first page; others may differ)');
    expect(renderLlmReport(many)).toContain('<msg of="first page">');
    const one = stored(1, 0);
    expect(renderMarkdownReport(one)).toContain('**Message:** No canonical link');
    expect(renderHtmlReport(one as never)).not.toContain('others may differ');
    expect(renderLlmReport(one)).not.toContain('of="first page"');
  });
});
