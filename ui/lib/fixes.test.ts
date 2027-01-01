import { describe, it, expect } from 'vitest';
import { categories } from '../../src/categories/index.js';
import { CATEGORY_NAMES, agentLine, formatPoints, missingPoints, nextGrade, nextGradeLine, rankedFixes, splitFix, tied, type Fix } from './fixes.js';
import type { AuditResult } from '../../src/types.js';

function result(rules: Array<{ ruleId: string; status: string; points?: number; priority?: number; advisory?: boolean; overridden?: { priority?: 'high' | 'normal' | 'low' | 'ignore' } }>, extra: Partial<AuditResult> = {}): AuditResult {
  return {
    url: 'https://example.com',
    overallScore: 90,
    timestamp: '2026-11-18T00:00:00Z',
    crawledPages: 1,
    categoryResults: [
      {
        categoryId: 'perf',
        score: 80,
        passCount: 0,
        warnCount: 0,
        failCount: 0,
        results: rules.map((r) => ({ message: '', score: 0, ...r })) as AuditResult['categoryResults'][number]['results'],
      },
    ],
    ...extra,
  } as AuditResult;
}

const fix = (points: number): Fix => ({ points } as Fix);

describe('splitFix', () => {
  it('makes the text before a colon or semicolon the headline', () => {
    expect(splitFix('Reduce DOM size: remove unused elements, use virtualization for long lists')).toEqual({
      headline: 'Reduce DOM size',
      rest: 'Remove unused elements, use virtualization for long lists',
    });
    expect(splitFix('Remove loading="lazy" from above-fold images; add fetchpriority="high"')).toEqual({
      headline: 'Remove loading="lazy" from above-fold images',
      rest: 'Add fetchpriority="high"',
    });
  });

  it('keeps a fix with no separator whole and drops a trailing full stop', () => {
    expect(splitFix('Add width and height attributes to prevent layout shifts.')).toEqual({
      headline: 'Add width and height attributes to prevent layout shifts',
      rest: '',
    });
  });

  it('does not split on a colon inside a value', () => {
    // "4.5:1" has no space after the colon
    expect(splitFix('Ensure text has minimum 4.5:1 contrast ratio against background').rest).toBe('');
  });

  it('does not split on the colon of a header, a property or a scheme', () => {
    for (const fix of ['Add X-Frame-Options: DENY or SAMEORIGIN', 'Give the box position: relative', 'Set font-display: swap in @font-face', 'Replace javascript: links with buttons', 'Add a Sitemap: line to robots.txt', 'Serve it for requests with Accept: text/markdown', 'Set the header (for example, max-age: 1)']) {
      expect(splitFix(fix), fix).toEqual({ headline: fix, rest: '' });
    }
    // The first mark that does part two sentences still does
    expect(splitFix('Add X-Frame-Options: DENY; frame-ancestors does the same')).toEqual({ headline: 'Add X-Frame-Options: DENY', rest: 'Frame-ancestors does the same' });
  });
});

describe('rankedFixes', () => {
  it('ranks by points across failures and warnings, not failures first', () => {
    const fixes = rankedFixes(
      result([
        { ruleId: 'narrow-fail', status: 'fail', points: 0.3 },
        { ruleId: 'heavy-warn', status: 'warn', points: 0.4 },
        { ruleId: 'passing', status: 'pass', points: 0 },
        { ruleId: 'unmeasured', status: 'not-measured', points: 0 },
        { ruleId: 'advisory-fail', status: 'fail', points: 0, advisory: true },
      ]),
      undefined
    );
    expect(fixes.map((f) => f.ruleId)).toEqual(['heavy-warn', 'narrow-fail']);
  });

  it('falls back to priority when a payload carries no points', () => {
    const fixes = rankedFixes(
      result([
        { ruleId: 'a', status: 'warn', priority: 10 },
        { ruleId: 'b', status: 'fail', priority: 40 },
      ]),
      undefined
    );
    expect(fixes.map((f) => f.ruleId)).toEqual(['b', 'a']);
  });

  it('leaves ignored findings out without losing their missing score points', () => {
    const audit = result([
      { ruleId: 'visible', status: 'fail', points: 2 },
      { ruleId: 'ignored', status: 'fail', points: 5, overridden: { priority: 'ignore' } },
    ]);
    const all = rankedFixes(audit, undefined, { includeIgnored: true });
    const fixes = rankedFixes(audit, undefined);
    expect(fixes.map((f) => f.ruleId)).toEqual(['visible']);
    expect(missingPoints(all)).toBe(7);
    expect(agentLine(fixes, audit, missingPoints(all))).toBe(
      'One fix in the queue returns 2.0 of the 7.0 points this page is missing.'
    );
  });

  it('applies high and low priority to the order while printing exact points', () => {
    const fixes = rankedFixes(
      result([
        { ruleId: 'ordinary', status: 'fail', points: 2 },
        { ruleId: 'urgent', status: 'fail', points: 1, overridden: { priority: 'high' } },
        { ruleId: 'later', status: 'fail', points: 20, overridden: { priority: 'low' } },
      ]),
      undefined
    );
    expect(fixes.map((f) => f.ruleId)).toEqual(['later', 'urgent', 'ordinary']);
    expect(fixes.map((f) => f.points)).toEqual([20, 1, 2]);
  });
});

describe('formatPoints and tied', () => {
  it('prints one decimal, and never "+0.0" for a fix worth something', () => {
    expect(formatPoints(0.57)).toBe('+0.6');
    expect(formatPoints(0.02)).toBe('+<0.1');
    expect(formatPoints(0)).toBe('+0.0');
  });

  it('calls two fixes tied when they print the same', () => {
    expect(tied(fix(0.571), fix(0.568))).toBe(true);
    expect(tied(fix(0.57), fix(0.43))).toBe(false);
    expect(tied(fix(0.57), undefined)).toBe(false);
  });
});

describe('agentLine', () => {
  const page = result([]);

  it('says what the first five return of what is missing', () => {
    // The 2026-11-18 seomator.com audit: 0.57, 0.57, 0.43, 0.43, 0.38, then more
    const fixes = [0.57, 0.57, 0.43, 0.43, 0.38, 0.35, 0.34].map(fix);
    expect(agentLine(fixes, page)).toBe(
      'Work from the top. The first five return 2.4 of the 3.1 points this page is missing.'
    );
  });

  it('claims "more than the next four" only when it is true', () => {
    expect(agentLine([5, 1, 1, 1, 1, 0.5].map(fix), page)).toMatch(/more than the next four together/);
    expect(agentLine([2, 1, 1, 1, 1, 0.5].map(fix), page)).not.toMatch(/next four/);
  });

  it('speaks to the whole site on a crawl', () => {
    expect(agentLine([0.5, 0.2].map(fix), { ...page, crawledPages: 40 })).toBe(
      'These 2 fixes return all 0.7 points this site is missing.'
    );
  });

  it('puts the cap first while one holds, and has nothing to say when nothing failed', () => {
    const capped = { ...page, scoreCap: { uncappedScore: 88, caps: [{ id: 'noindex', ceiling: 20, reason: '' }] } };
    expect(agentLine([fix(1)], capped)).toBe('Lift the score cap first. Nothing in this queue moves the score until it is gone.');
    expect(agentLine([], page)).toBe('Nothing to fix in what we measured.');
  });
});

describe('nextGrade', () => {
  it('measures to half a point under the threshold, because the grade reads the rounded score', () => {
    // 89.4 rounds to 89 (Good); 89.5 already rounds to 90 (Excellent)
    expect(nextGrade(89.4, [fix(0.3)])).toEqual({ label: 'Excellent', gap: expect.closeTo(0.1, 9), fixes: 1 });
    expect(nextGrade(89.5, [fix(0.3)]).label).toBeNull();
  });

  it('counts the shortest run from the top of the queue that covers the gap', () => {
    // 76.0 -> Good needs 3.5: 2 + 1 is 3.0, the third fix covers it
    expect(nextGrade(76, [2, 1, 1, 1].map(fix))).toEqual({ label: 'Good', gap: 3.5, fixes: 3 });
  });

  it('says so at the top grade', () => {
    expect(nextGradeLine(91.24, [fix(8.76)])).toBe('Top grade. 8.8 points left to 100.');
    expect(nextGradeLine(100, [])).toBe('Top grade, nothing left to fix.');
    expect(nextGradeLine(76, [2, 1, 1, 1].map(fix))).toBe('3.5 points to Good: the first 3 fixes get you there.');
  });
});

describe('CATEGORY_NAMES', () => {
  it('calls every category what the command line and the reports call it', () => {
    expect(CATEGORY_NAMES).toEqual(Object.fromEntries(categories.map((c) => [c.id, c.name])));
  });
});
