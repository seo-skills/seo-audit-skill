import { describe, expect, it } from 'vitest';
import type { AuditResult } from '../types.js';
import { printedDetails } from './details.js';
import { renderLlmReport } from './llm-reporter.js';
import { renderMarkdownReport } from './markdown-reporter.js';

const DETAILS = {
  gone: undefined,
  nothing: null,
  notANumber: Number.NaN,
  text: '',
  list: [],
  object: {},
  onlyEmpty: [null, {}, ''],
  zero: 0,
  no: false,
  nested: { count: 0, missing: null, names: [], ok: false },
  day: new Date('2026-01-02T00:00:00Z'),
};

function report(details: Record<string, unknown>): AuditResult {
  return {
    url: 'https://example.com',
    overallScore: 50,
    timestamp: '2026-05-08T00:00:00.000Z',
    crawledPages: 1,
    categoryResults: [
      {
        categoryId: 'crawl',
        score: 50,
        passCount: 0,
        warnCount: 1,
        failCount: 0,
        results: [{ ruleId: 'crawl-sitemap-lastmod', status: 'warn', message: 'No dates', details, score: 50 }],
      },
    ],
  };
}

describe('printedDetails', () => {
  it('leaves out what says nothing, and keeps 0 and false', () => {
    expect(printedDetails(DETAILS, { skipEmpty: true })).toEqual([
      ['zero', '0'],
      ['no', 'false'],
      ['nested', '{"count":0,"ok":false}'],
      ['day', '2026-01-02T00:00:00.000Z'],
    ]);
  });

  it('keeps empty values where the report does not ask to skip them', () => {
    const keys = printedDetails(DETAILS).map(([key]) => key);
    expect(keys).toEqual(['text', 'list', 'object', 'onlyEmpty', 'zero', 'no', 'nested', 'day']);
  });
});

describe('details in the reports', () => {
  it('the markdown report prints a value as it is, so it can be copied', () => {
    const md = renderMarkdownReport(report({ pageUrl: 'https://example.com/a_b-c?x=1&y=2', code: 'a `b` c', lines: 'one\ntwo' }));
    expect(md).toContain('  - pageUrl: `https://example.com/a_b-c?x=1&y=2`');
    expect(md).toContain('  - code: `` a `b` c ``');
    expect(md).toContain('  - lines: `one two`');
  });

  it('the LLM report prints no empty field', () => {
    const xml = renderLlmReport(report(DETAILS));
    expect(xml).toContain('>zero=0, no=false, nested={&quot;count&quot;:0,&quot;ok&quot;:false}');
    expect(xml).not.toMatch(/undefined|null|NaN|=\[\]|=\{\}/);
  });

  it('the LLM report has no details element when every field is empty', () => {
    expect(renderLlmReport(report({ mostCommonDate: undefined, dates: [] }))).not.toContain('<details>');
  });

  it('the Markdown report prints neither undefined nor null', () => {
    const markdown = renderMarkdownReport(report(DETAILS));
    expect(markdown).toContain('- zero: `0`');
    expect(markdown).not.toMatch(/undefined|null|NaN/);
    expect(renderMarkdownReport(report({ gone: undefined }))).not.toContain('**Details:**');
  });
});
