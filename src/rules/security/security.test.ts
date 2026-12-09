import { describe, it, expect } from 'vitest';
import { createTestContext } from '../test-context.js';
import { evaluateGate } from '../../gate.js';
import type { RuleResult } from '../../types.js';
import { hstsRule } from './hsts.js';
import { xContentTypeRule } from './x-content-type.js';

/** The exit code of a run with one result and fail_ci on its rule */
function gateExit(result: RuleResult): number {
  const ruleId = result.ruleId;
  return evaluateGate(
    {
      url: 'https://example.com/',
      overallScore: 90,
      timestamp: '2026-12-09T00:00:00.000Z',
      crawledPages: 1,
      categoryResults: [
        {
          categoryId: 'security',
          score: 90,
          passCount: 0,
          warnCount: 0,
          failCount: 0,
          results: [{ ...result, details: { ...result.details, pageUrl: 'https://example.com/' } }],
        },
      ],
    },
    { failUnder: 70, overrides: { [ruleId]: { fail_ci: true } } }
  ).exitCode;
}

describe('security-hsts', () => {
  const page = (url: string, headers: Record<string, string> = {}) =>
    createTestContext('<html></html>', { url, headers });

  it('is not applicable on a page served over HTTP: security-https owns it', async () => {
    const result = await hstsRule.run(page('http://example.com/'));
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('not-applicable');
    expect(gateExit(result)).toBe(0);
  });

  it('judges the URL that served the page, not the one requested', async () => {
    const result = await hstsRule.run({ ...page('http://example.com/'), finalUrl: 'https://example.com/' });
    expect(result.status).toBe('fail');
  });

  it('still fails a missing header and warns on a max-age under a year over HTTPS', async () => {
    expect((await hstsRule.run(page('https://example.com/'))).status).toBe('fail');
    const short = await hstsRule.run(page('https://example.com/', { 'strict-transport-security': 'max-age=86400' }));
    expect(short.status).toBe('warn');
    const year = await hstsRule.run(page('https://example.com/', { 'strict-transport-security': 'max-age=31536000' }));
    expect(year.status).toBe('pass');
  });
});

describe('security-x-content-type-options (advisory)', () => {
  it('reports a missing nosniff without moving the score', async () => {
    const result = await xContentTypeRule.run(createTestContext('<html></html>'));
    expect(result.status).toBe('fail');
    expect(xContentTypeRule.advisory).toBe(true);
  });
});
