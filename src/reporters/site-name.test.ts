import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAuditResult, simpleSpec } from '../storage/audits-db/test-fixtures.js';
import { renderBanner } from './banner.js';
import { renderTerminalReport } from './terminal.js';

afterEach(() => vi.restoreAllMocks());

function printed(run: () => void): string {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.join(' ')));
  run();
  return lines.join('\n').replace(/\u001b\[[0-9;]*m/g, '');
}

describe('the site a terminal report is of', () => {
  it('is named with its port, which tells two sites on one machine apart', () => {
    const local = 'http://127.0.0.1:18952/';
    expect(printed(() => renderBanner({ url: local } as never))).toContain('Auditing: 127.0.0.1:18952');
    expect(printed(() => renderTerminalReport(makeAuditResult(local, simpleSpec(local))))).toContain('127.0.0.1:18952 •');
    expect(printed(() => renderTerminalReport({ ...makeAuditResult(local, {}), overallScore: null, noPages: true } as never))).toContain('127.0.0.1:18952 • 0 pages');
  });

  it('is named without a default port', () => {
    const url = 'https://example.com:443/a';
    expect(printed(() => renderTerminalReport(makeAuditResult(url, simpleSpec(url))))).toMatch(/^example\.com •/m);
  });
});
