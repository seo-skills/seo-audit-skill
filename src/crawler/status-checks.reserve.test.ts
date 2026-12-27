/**
 * The share of a crawl's time limit kept for the status checks after its pages.
 */
import { describe, it, expect } from 'vitest';
import { checksReserveMs, type ChecksReserve } from './status-checks.js';
import { ASSUMED_CHECK_MS } from './crawl-limits.js';

const HOUR = 3_600_000;

function reserve(over: Partial<ChecksReserve>): number {
  const now = Date.now();
  return checksReserveMs({
    deadline: now + HOUR,
    startedAt: now,
    parallel: 1,
    gapMs: 0,
    allowance: 10,
    reserved: 0,
    formsLeft: () => 0,
    ...over,
  });
}

describe('checksReserveMs', () => {
  it('far from the limit, allows every check its assumed time, shared by the requests in flight', () => {
    expect(reserve({})).toBe(10 * ASSUMED_CHECK_MS);
    expect(reserve({ parallel: 4 })).toBe((10 * ASSUMED_CHECK_MS) / 4);
  });

  it('takes the gap the host asks for when that is longer', () => {
    expect(reserve({ gapMs: 5_000 + ASSUMED_CHECK_MS })).toBe(10 * (5_000 + ASSUMED_CHECK_MS));
  });

  it('never keeps more than half the limit, and nothing when no check may follow', () => {
    expect(reserve({ gapMs: HOUR })).toBe(HOUR / 2);
    expect(reserve({ allowance: 0 })).toBe(0);
  });

  it('near the limit, counts the forms known and the reserved checks, not the allowance', () => {
    const now = Date.now();
    const near = { deadline: now + 1_000, startedAt: now - HOUR, gapMs: 1_000, allowance: 500 };
    expect(reserve({ ...near, formsLeft: () => 3, reserved: 2 })).toBe(5_000);
    expect(reserve({ ...near, formsLeft: () => 0 })).toBe(0);
  });
});
