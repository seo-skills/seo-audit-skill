/** The numbers above "All checks" are of the checks under them. */
import { describe, expect, it } from 'vitest';
import type { CategoryResult, RuleResult } from '../../src/types.js';
import { checksOf, checkState, countChecks, issueSentence, isFilterStatus, matchesCheck } from './checks.js';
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

describe('the sentence under the tabs', () => {
  const on = (status: 'fail' | 'warn', ...pages: number[]) => pages.map((affectedPages, i) => rule(`${status}-${i}`, status, { affectedPages } as Partial<RuleResult>));
  const quiet = [rule('p', 'pass', { affectedPages: 0 } as Partial<RuleResult>), rule('n', 'fail', { advisory: true, affectedPages: 6 } as Partial<RuleResult>)];

  it.each([
    ['fails and warnings', [...on('fail', 6, 4), ...on('warn', 5, 1, 1)], 6, '2 checks fail and 3 warn, 17 times in total across 6 pages.'],
    ['one of each', [...on('fail', 1), ...on('warn', 1)], 2, '1 check fails and 1 warns, 2 times in total across 2 pages.'],
    ['only fails', on('fail', 6, 4), 6, '2 checks fail, 10 times in total across 6 pages.'],
    ['only warnings', on('warn', 6, 4), 6, '2 checks warn, 10 times in total across 6 pages.'],
    ['one issue on one page', on('fail', 1), 6, '1 check fails, 1 time in total across 6 pages.'],
    ['one warning on one page', on('warn', 1), 6, '1 check warns, 1 time in total across 6 pages.'],
    ['large numbers', [...on('fail', 1200), ...on('warn', 34)], 1500, `1 check fails and 1 warns, ${(1234).toLocaleString()} times in total across ${(1500).toLocaleString()} pages.`],
    ['neither', [], 6, 'No check fails or warns on any of the 6 pages.'],
  ])('%s, with passes and advisory notes left out', (_, checks, pages, said) => {
    expect(issueSentence([...checks, ...quiet], pages)).toBe(said);
  });

  it('is not there for a single page, nor for a search that found no issue', () => {
    expect(issueSentence(on('fail', 1), 1)).toBeNull();
    expect(issueSentence(quiet, 6, true)).toBeNull();
    expect(issueSentence(on('fail', 3), 6, true)).toBe('1 check fails, 3 times in total across 6 pages.');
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
