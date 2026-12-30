/** `/create?type=wifi` beside `/create`: a reader who counts pages is told which of them stand for another */
import { describe, expect, it } from 'vitest';
import '../rules/loader.js';
import { renderLlmReport } from './llm-reporter.js';
import { renderMarkdownReport } from './markdown-reporter.js';
import type { AuditResult, RuleResult } from '../types.js';

const at = (path: string) => `https://example.com${path}`;
const row = (ruleId: string, path: string, message: string, details = {}): RuleResult => ({ ruleId, status: 'warn', score: 50, weight: 1, message, details: { pageUrl: at(path), ...details } });
const named = (path: string, details = {}) => row('core-canonical-loop', path, `Page is canonicalized to another URL (${at('/create')})`, { canonicalUrl: at('/create'), ...details });
const report = (results: RuleResult[], crawledPages = 3): AuditResult => ({
  url: at('/'), overallScore: 90, timestamp: '2026-12-30T00:00:00.000Z', crawledPages,
  categoryResults: [{ categoryId: 'core', score: 50, passCount: 0, warnCount: results.length, failCount: 0, results }],
});
const long = (path: string) => row('core-title-length', path, 'Title is long');

describe('a finding on pages that name another URL as their canonical', () => {
  it('says how many of them do', () => {
    const result = report([long('/create'), long('/create?type=wifi'), long('/create?type=pdf'), named('/create?type=wifi'), named('/create?type=pdf')]);
    expect(renderMarkdownReport(result)).toContain('; 2 of them name another URL as their canonical');
    expect(renderLlmReport(result)).toContain('canonical-elsewhere="2"');
  });
  it('says nothing where every page stands for itself, or the canonical redirects', () => {
    const result = report([long('/a'), long('/b'), named('/b', { canonicalRedirectsTo: at('/b') })]);
    expect(renderMarkdownReport(result)).not.toContain('of them name');
    expect(renderLlmReport(result)).not.toContain('canonical-elsewhere');
  });
});

describe('the category table', () => {
  it('says what a count is in a crawl, and nothing for one page', () => {
    expect(renderMarkdownReport(report([long('/a')]))).toContain('Each count is one check on one page');
    expect(renderMarkdownReport(report([long('/a')], 1))).not.toContain('Each count is one check');
  });
});
