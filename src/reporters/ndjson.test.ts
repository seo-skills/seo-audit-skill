import { describe, expect, it } from 'vitest';
import type { AuditResult, RuleResult } from '../types.js';
import { jsonBytes, renderJsonReport, streamJson } from './json.js';
import { readNdjson, streamNdjson } from './ndjson.js';

const finding = (ruleId: string, pageUrl: string): RuleResult => ({ ruleId, status: 'fail', score: 0, message: 'A line\nbreak', details: { pageUrl, empty: undefined } }) as RuleResult;
const result = {
  schemaVersion: 10,
  url: 'https://example.com/',
  overallScore: 81,
  timestamp: '2026-01-01T00:00:00.000Z',
  crawledPages: 2,
  coverage: { detail: 'per-page', pages: ['https://example.com/', 'https://example.com/a'] },
  categoryResults: [
    { categoryId: 'core', score: 70, passCount: 1, warnCount: 0, failCount: 2, rules: [], results: [finding('core-title-present', 'https://example.com/'), finding('core-title-present', 'https://example.com/a')] },
    { categoryId: 'perf', score: 100, passCount: 3, warnCount: 0, failCount: 0, rules: [], results: [] },
  ],
  pageMetrics: [{ url: 'https://example.com/', render: 'off', metrics: { word_count: 10 } }, { url: 'https://example.com/a', render: 'off', metrics: {} }],
  extras: { crawl: { phases: { crawl: { ms: 1, requests: 2 } } } },
} as unknown as AuditResult;

const text = (() => {
  let written = '';
  streamNdjson(result, (chunk) => (written += chunk));
  return written;
})();
const lines = text.trimEnd().split('\n');

describe('the NDJSON report', () => {
  it('is one record a line, the audit first and the end last', () => {
    expect(text.endsWith('\n')).toBe(true);
    expect(lines.map((line) => JSON.parse(line).record)).toEqual(['audit', 'category', 'category', 'extra', 'page', 'page', 'result', 'result', 'end']);
    expect(JSON.parse(lines[0]!)).toMatchObject({ ndjsonVersion: 1, schemaVersion: 10, overallScore: 81 });
    expect(JSON.parse(lines[6]!)).toMatchObject({ categoryId: 'core', ruleId: 'core-title-present', details: { pageUrl: 'https://example.com/' } });
    expect(JSON.parse(lines.at(-1)!)).toEqual({ record: 'end', results: 2, pages: 2 });
  });

  it('holds what the JSON report holds', () => {
    expect(readNdjson(lines)).toEqual(JSON.parse(renderJsonReport(result)));
    const small = { url: 'x', categoryResults: [] } as unknown as AuditResult;
    let written = '';
    streamNdjson(small, (chunk) => (written += chunk));
    expect(readNdjson(written.trimEnd().split('\n'))).toEqual({ url: 'x', categoryResults: [] });
  });

  it('is refused when it was cut short, or is something else', () => {
    expect(() => readNdjson(lines.slice(0, -1))).toThrow('no end record');
    expect(() => readNdjson([...lines.slice(0, 3), lines[3]!.slice(0, 9)])).toThrow('Line 4');
    expect(() => readNdjson(['{"overallScore":1}'])).toThrow('no audit record');
    expect(() => readNdjson(['{"record":"audit","ndjsonVersion":2}'])).toThrow('version 2');
  });
});

describe('the JSON report without indentation', () => {
  it('is the same document', () => {
    let compact = '';
    streamJson(result, (chunk) => (compact += chunk), 0);
    expect(compact).toBe(JSON.stringify(result));
    expect(JSON.parse(compact)).toEqual(JSON.parse(renderJsonReport(result)));
    expect(jsonBytes(result).toString('utf-8')).toBe(JSON.stringify(result, null, 2));
  });
});
