/** The numbers above "All checks" are of the checks under them. */
import { describe, expect, it } from 'vitest';
import type { CategoryResult, RuleResult } from '../../src/types.js';
import { checksOf, checkState, countChecks, isFilterStatus, matchesCheck } from './checks.js';
import { matchesFind, onePageMessage } from './fixes.js';

const rule = (ruleId: string, status: RuleResult['status'], over: Partial<RuleResult> = {}): RuleResult =>
  ({ ruleId, status, score: { pass: 100, warn: 50, fail: 0 }[status as 'pass'] ?? 0, message: `about ${ruleId}`, ...over }) as RuleResult;

describe('all checks', () => {
  it('counts a check once, by its worst page', () => {
    const checks = checksOf({ results: [rule('a', 'warn'), rule('a', 'fail'), rule('b', 'pass')] } as Pick<CategoryResult, 'results'>);
    expect(countChecks(checks)).toEqual({ all: 2, fail: 1, warn: 0, pass: 1, advisory: 0, notmeasured: 0 });
  });

  it('puts an advisory finding under Advisory, never under Fails', () => {
    expect(checkState(rule('a', 'fail', { advisory: true }))).toBe('advisory');
    expect(isFilterStatus('advisory')).toBe(true);
    expect(isFilterStatus('nonsense')).toBe(false);
  });

  it('finds a check by its name, id or message', () => {
    const any = { find: '', reason: null };
    expect(matchesCheck(rule('core-title', 'fail'), any, 'Title present')).toBe(true);
    for (const find of ['TITLE pres', 'core-title', 'about']) expect(matchesCheck(rule('core-title', 'fail'), { ...any, find }, 'Title present')).toBe(true);
    expect(matchesCheck(rule('core-title', 'fail'), { ...any, find: 'image' }, 'Title present')).toBe(false);
    expect(matchesFind('b a', 'a', null, 'b')).toBe(true);
  });
});

describe('a message that is one page’s', () => {
  const deep = { message: 'Page is 6 clicks from the entry point', affectedPages: 4274, samplePages: [{ pageUrl: 'https://x.test/a', status: 'warn' as const, message: 'Page is 6 clicks from the entry point' }] };
  it('is said to be of that page', () => {
    expect(onePageMessage(deep as never)).toBe('https://x.test/a');
  });
  it('is not when every page has the same words, or there is one page', () => {
    const same = { message: 'No description', affectedPages: 3, samplePages: [{ pageUrl: 'https://x.test/a', status: 'fail', message: 'No description' }] };
    expect(onePageMessage(same as never)).toBeNull();
    const twice = { ...deep, samplePages: [...deep.samplePages, { ...deep.samplePages[0], pageUrl: 'https://x.test/b' }] };
    expect(onePageMessage(twice as never)).toBeNull();
    expect(onePageMessage({ ...deep, affectedPages: 1 } as never)).toBeNull();
  });
});
