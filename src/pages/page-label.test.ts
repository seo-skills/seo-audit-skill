/**
 * A crawl of several hosts has several pages at "/": the reports named each of
 * them by its path alone, so the Link Score list read "/", "/", "/".
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import '../rules/loader.js';
import { coversSeveralHosts, pageLabel } from './page-label.js';
import { renderTerminalReport } from '../reporters/terminal.js';
import { renderHtmlReport } from '../reporters/html-reporter.js';
import { renderMarkdownReport } from '../reporters/markdown-reporter.js';
import { renderLlmReport } from '../reporters/llm-reporter.js';
import type { AuditResult } from '../types.js';

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
afterEach(() => vi.restoreAllMocks());

function terminal(result: AuditResult): string {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void lines.push(args.join(' ')));
  renderTerminalReport(result);
  return lines.join('\n').replace(ANSI, '');
}

function audit(pages: string[]): AuditResult {
  const scores = pages.map((url, i) => ({ url, score: 100 - i * 10 }));
  return {
    url: pages[0],
    overallScore: 40,
    timestamp: '2026-01-01T00:00:00.000Z',
    crawledPages: pages.length,
    categoryResults: [
      {
        categoryId: 'core',
        score: 0,
        passCount: 0,
        warnCount: 0,
        failCount: pages.length,
        notMeasuredCount: 0,
        results: pages.map((pageUrl) => ({ ruleId: 'core-title-present', status: 'fail' as const, score: 0, weight: 5, message: 'No title', details: { pageUrl } })),
      },
    ],
    coverage: { pages, detail: 'per-page' },
    extras: { linkScoreSummary: { pages: pages.length, top: scores, lowestIndexable: scores.slice(-1) } },
  } as unknown as AuditResult;
}

const SEVERAL = audit(['https://www.e.com/', 'https://docs.e.com/', 'https://docs.e.com/api']);
const ONE = audit(['https://www.e.com/', 'https://www.e.com/a', 'https://www.e.com/api']);

describe('pageLabel', () => {
  it('is the path of a single site, and the host and path of several', () => {
    expect(pageLabel('https://e.com/a?b=1', false)).toBe('/a');
    expect(pageLabel('https://e.com/a?b=1', false, { query: true })).toBe('/a?b=1');
    expect(pageLabel('https://e.com', false, { home: 'Homepage' })).toBe('Homepage');
    expect(pageLabel('http://docs.e.com:8080/', true, { home: 'Homepage' })).toBe('docs.e.com:8080/');
    expect(pageLabel('not a url', true)).toBe('not a url');
  });

  it('knows several hosts by the coverage, or by its pages', () => {
    expect(coversSeveralHosts(SEVERAL)).toBe(true);
    expect(coversSeveralHosts(ONE)).toBe(false);
    expect(coversSeveralHosts({})).toBe(false);
  });
});

describe('reports of a crawl of several hosts', () => {
  it('the terminal names the host in its page lists and Link Score', () => {
    const text = terminal(SEVERAL);
    expect(text).toContain('→ docs.e.com/api');
    expect(text).toMatch(/90\.0 {2}docs\.e\.com\/$/m);
    expect(text).not.toMatch(/(→|\d) +\/(api)?$/m);
  });

  it('the HTML report names the host everywhere it shortens a page', () => {
    const html = renderHtmlReport(SEVERAL);
    expect(html).toContain('>docs.e.com/</span></td><td>90.0');
    expect(html).toContain('>docs.e.com/api</option>');
    expect(html).not.toContain('>Homepage<');
    expect(html).not.toContain('>/api<');
  });

  it('markdown and LLM carry the whole URL', () => {
    expect(renderMarkdownReport(SEVERAL)).toContain('| https://docs\\.e\\.com/ | 90.0 |');
    expect(renderLlmReport(SEVERAL)).toContain('https://docs.e.com/');
  });
});

describe('reports of one host', () => {
  it('keep the path alone', () => {
    const text = terminal(ONE);
    expect(text).toContain('→ /api');
    expect(text).toMatch(/90\.0 {2}\/a$/m);
    const html = renderHtmlReport(ONE);
    expect(html).toContain('>Homepage</span></td><td>100.0');
    expect(html).toContain('>/api</option>');
  });
});
