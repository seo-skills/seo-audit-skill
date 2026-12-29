/**
 * One finding per problem.
 *
 * A live crawl emits one rule result per rule per page. The markdown report
 * turned that into one `### rule-id` section per page — forty identical
 * sections on a forty-page site — and the LLM report into forty `<issue>`
 * elements, which is forty times the tokens for one problem and reads to a
 * model as forty separate problems.
 */
import { describe, it, expect } from 'vitest';
import '../rules/loader.js';
import { collectFindings } from './findings.js';
import { renderMarkdownReport } from './markdown-reporter.js';
import { renderLlmReport, MAX_ISSUES } from './llm-reporter.js';
import type { AuditResult, RuleResult, CategoryResult } from '../types.js';

const PAGES = ['https://e.com/', 'https://e.com/a', 'https://e.com/b'];

function res(ruleId: string, pageUrl: string, status: RuleResult['status'] = 'fail'): RuleResult {
  return {
    ruleId,
    status,
    score: status === 'fail' ? 0 : 50,
    weight: 5,
    message: 'Something is wrong',
    details: { pageUrl },
  };
}

function crawl(results: RuleResult[]): AuditResult {
  const categoryResults: CategoryResult[] = [
    {
      categoryId: 'perf',
      score: 40,
      passCount: 0,
      warnCount: results.filter((r) => r.status === 'warn').length,
      failCount: results.filter((r) => r.status === 'fail').length,
      notMeasuredCount: 0,
      results,
    },
  ];
  return {
    url: 'https://e.com',
    overallScore: 40,
    categoryResults,
    timestamp: new Date().toISOString(),
    crawledPages: PAGES.length,
    coverage: { pages: PAGES, detail: 'per-page' },
  };
}

describe('collectFindings', () => {
  it('collapses one rule seen on three pages into one finding', () => {
    const findings = collectFindings(crawl(PAGES.map((p) => res('perf-render-blocking', p))));
    expect(findings).toHaveLength(1);
    expect(findings[0].pageCount).toBe(3);
    expect(findings[0].pages).toEqual(PAGES);
  });

  it('groups messages that differ only in a varying number', () => {
    const results = PAGES.map((p, i) => ({
      ...res('perf-render-blocking', p),
      message: `Blocking for ${(i + 1) * 120}ms`,
    }));
    expect(collectFindings(crawl(results))).toHaveLength(1);
  });

  it('keeps genuinely different messages apart', () => {
    const results = [
      { ...res('perf-render-blocking', PAGES[0]), message: 'A script blocks' },
      { ...res('perf-render-blocking', PAGES[1]), message: 'A stylesheet blocks' },
    ];
    expect(collectFindings(crawl(results))).toHaveLength(2);
  });

  it('puts failures above warnings', () => {
    const findings = collectFindings(
      crawl([res('perf-render-blocking', PAGES[0], 'warn'), res('perf-asset-size', PAGES[0], 'fail')])
    );
    expect(findings[0].status).toBe('fail');
  });

  it('actually ranks by impact, not just by page count', () => {
    // The first cut read the priority back off the finding it had just
    // initialised to 0, and `0 ?? compute` is 0 — so every finding ranked zero
    // and the order silently fell through to page count. Every test still
    // passed, because grouping was correct and only the order was wrong.
    const findings = collectFindings(
      crawl([
        // Weight 1 in a 1% category, seen on all three pages.
        ...PAGES.map((p) => ({ ...res('legal-cookie-consent', p), message: 'Low impact' })),
        // Weight 20 in a 10% category, seen on one.
        { ...res('perf-render-blocking', PAGES[0]), message: 'High impact' },
      ])
    );
    expect(findings.map((f) => f.ruleId)).toEqual(['perf-render-blocking', 'legal-cookie-consent']);
    expect(findings[0].priority).toBeGreaterThan(findings[1].priority);
    expect(findings[0].priority).toBeGreaterThan(0);
  });

  it('excludes passes', () => {
    expect(collectFindings(crawl([res('perf-render-blocking', PAGES[0], 'pass')]))).toHaveLength(0);
  });
});

describe('markdown report', () => {
  const md = renderMarkdownReport(crawl(PAGES.map((p) => res('perf-render-blocking', p))));

  it('writes one section, not one per page', () => {
    expect(md.split('\n').filter((l) => l.startsWith('### '))).toHaveLength(1);
  });

  it('says which pages the finding covers', () => {
    expect(md).toMatch(/\*\*Affects:\*\* 3 of 3 pages/);
  });
});

describe('llm report', () => {
  it('emits one issue, not one per page', () => {
    const xml = renderLlmReport(crawl(PAGES.map((p) => res('perf-render-blocking', p))));
    expect((xml.match(/<issue /g) ?? []).length).toBe(1);
    expect(xml).toContain('pages="3"');
  });

  it('caps a long list and says how much it left out', () => {
    // Derived from the cap rather than hardcoded: this test asserted 50 and
    // silently became a test of nothing when the cap moved to 150.
    const total = MAX_ISSUES + 10;
    const many = Array.from({ length: total }, (_, i) => ({
      ...res(`perf-rule-${i}`, PAGES[0]),
      // Distinct rule ids, so normalising the number in the message does not
      // fold them into one finding.
      message: `Problem of kind alpha`,
    }));
    const xml = renderLlmReport(crawl(many));
    expect((xml.match(/<issue /g) ?? []).length).toBe(MAX_ISSUES);
    expect(xml).toContain(`total="${total}"`);
    expect(xml).toContain('omitted="10"');
  });

  it('does not claim omission when nothing is omitted', () => {
    const xml = renderLlmReport(crawl([res('perf-render-blocking', PAGES[0])]));
    expect(xml).not.toContain('omitted=');
  });
});

describe('what the score counts comes first', () => {
  const advisory = (r: RuleResult): RuleResult => ({ ...r, advisory: true });
  // perf-render-blocking weighs far more than perf-font-loading
  const result = crawl([
    ...PAGES.map((p) => advisory(res('perf-render-blocking', p))),
    advisory(res('perf-dom-size', PAGES[0], 'warn')),
    res('perf-font-loading', PAGES[0], 'warn'),
    res('perf-asset-size', PAGES[0]),
    { ...res('perf-lcp-hints', PAGES[0], 'not-measured'), weight: 0 },
  ]);
  const ORDER = ['perf-asset-size', 'perf-font-loading', 'perf-render-blocking', 'perf-dom-size'];

  it('puts an advisory failure below a scored warning, and a check that took no reading last', () => {
    expect(collectFindings(result).map((f) => f.ruleId)).toEqual([...ORDER, 'perf-lcp-hints']);
  });

  it('in the agent report and within each section of the markdown report', () => {
    expect([...renderLlmReport(result).matchAll(/<issue [^>]*rule="([^"]+)"/g)].map((m) => m[1])).toEqual(ORDER);
    const headings = [...renderMarkdownReport(result).matchAll(/^### (.+)$/gm)].map((m) => m[1].replace(/\\/g, ''));
    expect(headings).toEqual(['perf-asset-size', 'perf-render-blocking', 'perf-font-loading', 'perf-dom-size']);
  });
});

describe('a finding whose pages name something else', () => {
  const failed = (page: string, file: string): RuleResult => ({
    ...res('js-failed-requests', page),
    message: `1 data request failed while rendering: fetch HTTP 503: https://e.com/${file}`,
    details: { pageUrl: page, failed: file },
  });
  const result = crawl([failed(PAGES[0], 'one'), failed(PAGES[1], 'both'), failed(PAGES[2], 'both')]);

  it('is one, with the message of the most pages and those pages first', () => {
    const [finding, ...rest] = collectFindings(result);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ pageCount: 3, pages: [PAGES[1], PAGES[2], PAGES[0]], details: { failed: 'both' } });
    expect(finding.others).toEqual([{ message: expect.stringContaining('/one'), details: { pageUrl: PAGES[0], failed: 'one' }, pages: [PAGES[0]], pageCount: 1 }]);
  });

  it('keeps every page, message and detail in the markdown and agent reports', () => {
    const markdown = renderMarkdownReport(result).replace(/\\/g, '');
    expect(markdown.match(/^### /gm)).toHaveLength(1);
    expect(markdown).toContain('**Message (on 2 of 3 pages; the others are below):**');
    expect(markdown).toContain('- https://e.com/: 1 data request failed while rendering: fetch HTTP 503: https://e.com/one');
    expect(markdown).toContain('  - failed: `one`');
    const agent = renderLlmReport(result);
    expect(agent).toMatch(/<msg of="2 of the pages">/);
    expect(agent).toMatch(/<others count="1">\s*<other pages="1" on="https:\/\/e\.com\/">.*\/one \(pageUrl=https:\/\/e\.com\/, failed=one\)/);
  });

  it('says how many the agent report had no room for, and names the rules its limit cut', () => {
    const agent = renderLlmReport(crawl([...result.categoryResults[0].results, res('perf-asset-size', PAGES[0], 'warn')]), 'lines', 1);
    expect(agent).toContain('<others count="1" omitted="1"');
    expect(agent).toContain('<also-found>perf-asset-size</also-found>');
  });
});
