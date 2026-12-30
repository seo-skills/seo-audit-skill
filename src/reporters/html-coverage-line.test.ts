/**
 * The HTML report says how much of the site its score covers.
 *
 * The console, markdown and LLM reports carry one sentence about coverage.
 * The HTML report had none: a crawl that fetched 10 of its 81 pages before
 * its time limit showed "10 pages" and a score, like a crawl of a ten-page
 * site that ran to its end.
 */
import { describe, it, expect } from 'vitest';
import { renderHtmlReport } from './html-reporter.js';
import { renderMarkdownReport } from './markdown-reporter.js';
import { coverageLine } from './coverage-line.js';
import type { AuditCoverage, AuditResult } from '../types.js';

const PAGES = ['https://example.com/', 'https://example.com/a', 'https://example.com/b'];

function result(coverage?: Partial<AuditCoverage>): AuditResult {
  return {
    url: 'https://example.com',
    overallScore: 100,
    categoryResults: [
      {
        categoryId: 'core',
        score: 100,
        passCount: PAGES.length,
        warnCount: 0,
        failCount: 0,
        notMeasuredCount: 0,
        results: PAGES.map((url) => ({
          ruleId: 'core-title',
          status: 'pass' as const,
          score: 100,
          weight: 1,
          message: 'Title is present',
          details: { pageUrl: url },
        })),
      },
    ],
    timestamp: new Date().toISOString(),
    crawledPages: PAGES.length,
    ...(coverage && { coverage: { pages: PAGES, detail: 'per-page', ...coverage } }),
  };
}

describe('html report coverage line', () => {
  it('says how many pages were measured when the crawl did not reach them all', () => {
    const html = renderHtmlReport(result({ attempted: 81, measured: 10, rateLimited: 0, failed: 0, notFetched: 71 }));
    expect(html).toContain('<p class="score-coverage">Measured 10 of 81 pages · 71 not fetched</p>');
  });

  it('says what else the score does not cover, in the words of the other reports', () => {
    const partial = result({ attempted: 8, measured: 7, rateLimited: 0, failed: 0, notFetched: 0, loops: 1, robotsBlocked: 2 });
    const sentence = coverageLine(partial);
    expect(sentence).toBe('Measured 7 of 8 pages · Redirect loops: 1 · Robots.txt: 2 linked URLs not crawled');
    expect(renderHtmlReport(partial)).toContain(`<p class="score-coverage">${sentence}</p>`);
    expect(renderMarkdownReport(partial)).toContain(`> ${sentence}`);
  });

  it('adds no line when every page was measured and nothing was left out', () => {
    const html = renderHtmlReport(result({ attempted: 3, measured: 3, rateLimited: 0, failed: 0, notFetched: 0 }));
    expect(html).not.toContain('<p class="score-coverage">');
  });

  it('adds no line to an audit stored before coverage existed', () => {
    expect(renderHtmlReport(result())).not.toContain('<p class="score-coverage">');
  });
});
