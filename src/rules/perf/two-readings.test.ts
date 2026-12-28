import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { CoreWebVitals } from '../../types.js';
import { fcpRule } from './fcp.js';
import { lcpRule } from './lcp.js';
import { lcpSubpartsRule } from './lcp-subparts.js';
import { responseTimeRule } from './response-time.js';
import { ttfbRule } from './ttfb.js';

const page = (responseTime: number, cwv: CoreWebVitals) => createTestContext('<p>x</p>', { responseTime, cwv });
const BOTH = '17311ms in the render, 104ms in the audit\'s own request of the page';

describe('a first byte the render waited long for and the plain request did not', () => {
  const slow = page(104, { ttfb: 17_311, fcp: 17_900, lcp: 18_050, lcpParts: { ttfb: 17_311, loadDelay: 0, loadTime: 0, renderDelay: 739 } });

  it.each([ttfbRule, fcpRule, lcpRule, lcpSubpartsRule, responseTimeRule])('$id is not measured, and gives both numbers', async (rule) => {
    const result = await rule.run(slow);
    expect(result.status).toBe('not-measured');
    expect(result.message).toContain(BOTH);
  });

  it('keeps the measurements', async () => {
    expect((await ttfbRule.run(slow)).details).toMatchObject({ value: 17_311, responseTimeMs: 104 });
    expect((await lcpRule.run(slow)).details).toMatchObject({ value: 18_050, parts: { ttfb: 17_311 }, renderTtfbMs: 17_311, responseTimeMs: 104 });
  });

  it('is judged when the plain request was slow too, or the wait was not a poor one', async () => {
    expect((await ttfbRule.run(page(801, { ttfb: 17_311 }))).status).toBe('fail');
    expect((await ttfbRule.run(page(104, { ttfb: 1800 }))).status).toBe('warn');
    expect((await lcpRule.run(page(2000, { ttfb: 3000, lcp: 4500 }))).status).toBe('fail');
  });

  it('leaves a paint that is slow without that wait to its own verdict', async () => {
    // 3000 ms of first byte, 100 ms in the plain request: 2900 ms too many
    expect((await fcpRule.run(page(100, { ttfb: 3000, fcp: 4699 }))).status).toBe('not-measured');
    expect((await fcpRule.run(page(100, { ttfb: 3000, fcp: 4700 }))).status).toBe('fail');
    expect((await lcpRule.run(page(100, { ttfb: 3000, lcp: 5399 }))).status).toBe('not-measured');
    const late = page(100, { ttfb: 3000, lcp: 5400, lcpParts: { ttfb: 3000, loadDelay: 100, loadTime: 100, renderDelay: 2200 } });
    expect((await lcpRule.run(late)).status).toBe('fail');
    const parts = await lcpSubpartsRule.run(late);
    expect(parts.status).toBe('warn');
    expect(parts.message).toContain('the connection and server answering the page request');
  });
});

it('a good LCP says when it was read', async () => {
  expect((await lcpRule.run(page(100, { lcp: 650 }))).message).toBe(
    'LCP is 0.65s, one sample from the render, read about 1s after the page loaded (good, under 2.5s); an element drawn later is not seen'
  );
  expect((await fcpRule.run(page(100, { fcp: 650 }))).message).toContain('one sample from the render');
});
