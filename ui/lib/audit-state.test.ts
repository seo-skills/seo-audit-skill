/**
 * The wording the audit page uses for runs, reasons and coverage.
 */
import { describe, it, expect } from 'vitest';
import type { AuditResult, RuleResult } from '../../src/types.js';
import { NOT_MEASURED_REASONS, advisoryCount, reasonInfo, completionLabel, coverageText, notMeasuredByReason, renderHint, rerunHref, rerunOptions } from './audit-state.js';

const rule = (ruleId: string, status: RuleResult['status'], extra: Partial<RuleResult> = {}): RuleResult =>
  ({ ruleId, status, message: '', score: 0, ...extra }) as RuleResult;

function audit(results: RuleResult[], extra: Partial<AuditResult> = {}): AuditResult {
  return {
    url: 'https://example.com/',
    overallScore: 80,
    timestamp: '',
    crawledPages: 1,
    categoryResults: [{ categoryId: 'core', score: 80, passCount: 0, warnCount: 0, failCount: 0, results }],
    ...extra,
  } as AuditResult;
}

describe('not-measured reasons', () => {
  it("groups a static run's render-only checks under 'needs a browser render'", () => {
    const result = audit([
      rule('cwv-lcp', 'not-measured', { reason: 'needs-render' }),
      rule('js-rendered-title', 'not-measured', { reason: 'needs-render' }),
      rule('core-unavailable-after', 'not-measured', { reason: 'not-applicable' }),
    ]);
    expect(notMeasuredByReason(result)).toEqual([
      { reason: 'needs-render', label: 'needs a browser render', ruleIds: ['cwv-lcp', 'js-rendered-title'] },
      { reason: 'not-applicable', label: 'did not apply', ruleIds: ['core-unavailable-after'] },
    ]);
  });

  it('gives a reason from a newer build a generic label instead of failing', () => {
    const result = audit([
      rule('cwv-lcp', 'not-measured', { reason: 'from-a-later-release' as RuleResult['reason'] }),
      rule('core-unavailable-after', 'not-measured', { reason: 'not-applicable' }),
    ]);
    expect(notMeasuredByReason(result)).toEqual([
      { reason: 'not-applicable', label: 'did not apply', ruleIds: ['core-unavailable-after'] },
      { reason: 'from-a-later-release', label: 'not measured (from-a-later-release)', ruleIds: ['cwv-lcp'] },
    ]);
    expect(reasonInfo('from-a-later-release').action).toBeUndefined();
    // Not a prototype key either
    expect(reasonInfo('constructor')).toEqual({ label: 'not measured (constructor)' });
    expect(reasonInfo('not-requested').label).toBe('not asked for in this run');
  });

  it('labels every reason, and gives the actionable ones an action', () => {
    expect(NOT_MEASURED_REASONS['needs-render'].action).toContain('Core Web Vitals and the rendered page');
    expect(NOT_MEASURED_REASONS['not-applicable'].action).toBeUndefined();
  });
});

describe('render hint', () => {
  const result = audit([rule('cwv-lcp', 'not-measured', { reason: 'needs-render' }), rule('cwv-cls', 'not-measured', { reason: 'needs-render' })]);
  it('counts the checks a render would add', () => {
    expect(renderHint(result, true)).toBe('2 checks need a browser render · Run again with rendering');
  });
  it('says when this build cannot render', () => {
    expect(renderHint(result, false)).toBe('2 checks need a browser render, which this build cannot do');
  });
  it('says nothing when no check needs a render', () => {
    expect(renderHint(audit([rule('a', 'pass')]), true)).toBeNull();
  });
});

describe('completion and coverage', () => {
  it('names a crawl that missed pages', () => {
    const result = audit([], { coverage: { pages: [], detail: 'per-page', attempted: 5, measured: 4, rateLimited: 1 }, completionState: 'completed-with-gaps' });
    expect(completionLabel(result)).toBe('Completed with gaps');
    expect(coverageText(result)).toContain('Measured 4 of 5 pages');
  });
  it('calls a full run completed', () => {
    expect(completionLabel(audit([]))).toBe('Completed');
    expect(coverageText(audit([]))).toBeNull();
  });
});

describe('advisory and rerun', () => {
  it('counts advisory findings that took a reading', () => {
    expect(advisoryCount(audit([rule('a', 'fail', { advisory: true }), rule('b', 'not-measured', { advisory: true }), rule('c', 'fail')]))).toBe(1);
  });
  it('carries the stored run options into "Run again"', () => {
    const result = audit([], { run: { crawl: true, maxPages: 25, measureCwv: true } as never });
    expect(rerunHref('https://example.com/', result)).toBe('/run?url=https%3A%2F%2Fexample.com%2F&render=1&crawl=1&maxPages=25');
    // Stored without its options: how many pages it had is all it can say
    expect(rerunHref('https://example.com/', audit([]), true)).toBe('/run?url=https%3A%2F%2Fexample.com%2F&render=1&crawl=0');
    expect(rerunHref('https://example.com/', audit([], { crawledPages: 8 }))).toBe('/run?url=https%3A%2F%2Fexample.com%2F&crawl=1');
  });

  it('says what the run left off, so a remembered choice does not come back on', () => {
    const run = { crawl: false, measureCwv: false, categories: ['core', 'links'], staging: true, timeout: 45_000 } as AuditResult['run'];
    const back = rerunOptions(new URL(rerunHref('https://example.com/', audit([], { run })), 'https://x').searchParams);
    expect(back).toEqual({
      measureCwv: false, crawl: false, mobile: false, simulateInteraction: false, categories: ['core', 'links'], staging: true, timeout: 45,
    });
    // Asked for with rendering: that wins over what the run did
    expect(rerunHref('https://example.com/', audit([], { run }), true)).toContain('render=1&crawl=0');
  });

  it('names an audit that did not finish', () => {
    expect(completionLabel(audit([]), 'interrupted')).toBe('Interrupted');
    expect(completionLabel(audit([]), 'running')).toBe('Still running');
  });

  it('carries which hosts the crawl covered, and reads them back whole', () => {
    const run = { crawl: true, includeSubdomains: true, excludeHosts: ['old.example.com'], maxPagesPerHost: 50 } as AuditResult['run'];
    const back = rerunOptions(new URL(rerunHref('https://example.com/', audit([], { run })), 'https://x').searchParams);
    expect(back).toMatchObject({
      includeSubdomains: true,
      hosts: [],
      excludeHosts: ['old.example.com'],
      maxPagesPerHost: 50,
      crawlSitemapUrls: true,
      phoneLayout: false,
    });
    expect(rerunOptions(new URLSearchParams('url=x'))).toEqual({});
  });

  it('carries the crawl-delay, the time limit and the link checks, off as well as on, and only when they are known', () => {
    const back = (run: object) =>
      rerunOptions(new URL(rerunHref('https://example.com/', audit([], { run: { crawl: true, ...run } as AuditResult['run'] })), 'https://x').searchParams);
    expect(back({ ignoreCrawlDelay: true, maxDuration: 900, refresh: true })).toMatchObject({ ignoreCrawlDelay: true, maxDuration: 900, refresh: true });
    expect(back({ ignoreCrawlDelay: false, maxDuration: null, refresh: false })).toMatchObject({ ignoreCrawlDelay: false, maxDuration: 0, refresh: false });
    for (const name of ['ignoreCrawlDelay', 'maxDuration', 'refresh']) expect(back({})).not.toHaveProperty(name);
  });

  it('carries that the sitemap was not checked, apart from its pages not being audited', () => {
    const back = (run: object) =>
      rerunOptions(new URL(rerunHref('https://example.com/', audit([], { run: { crawl: true, ...run } as AuditResult['run'] })), 'https://x').searchParams);
    // The engine stores both as off when the checks are
    expect(back({ checkSitemapUrls: false, crawlSitemapUrls: false })).toMatchObject({ checkSitemapUrls: false, crawlSitemapUrls: true });
    expect(back({ checkSitemapUrls: true, crawlSitemapUrls: false })).toMatchObject({ checkSitemapUrls: true, crawlSitemapUrls: false });
    expect(back({})).toMatchObject({ checkSitemapUrls: true, crawlSitemapUrls: true });
  });
});
