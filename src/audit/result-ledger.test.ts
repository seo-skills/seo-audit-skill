import { describe, expect, it } from 'vitest';
import '../rules/loader.js';
import { getRulesByCategory } from '../rules/registry.js';
import { PACK_AFTER, ResultLedger } from './result-ledger.js';
import { buildCategoryResult } from '../scoring/scoring.js';
import { isListed, tallyResults } from '../scoring/rule-tally.js';
import type { RuleResult, RuleStatus } from '../types.js';

const rules = getRulesByCategory('core');
const SCORE = { pass: 100, warn: 50, fail: 0, 'not-measured': 50 };

/** Every core rule's result for a page, a mix that differs from page to page */
function pageResults(page: number): RuleResult[] {
  return rules.map((rule, i) => {
    const status = (['pass', 'fail', 'warn', 'not-measured', 'pass'] as RuleStatus[])[(page * 7 + i * 3) % 5]!;
    return {
      ruleId: rule.id,
      status,
      score: SCORE[status],
      message: `${rule.id} ${status} on ${page}`,
      weight: status === 'not-measured' ? 0 : rule.weight,
      ...(rule.advisory && { advisory: true }),
      details: { pageUrl: `https://ledger.test/${page}` },
    };
  });
}

function filled(pages: number, includePassed = false): { ledger: ResultLedger; all: RuleResult[] } {
  const ledger = new ResultLedger(['core'], includePassed);
  const results = Array.from({ length: pages }, (_, page) => pageResults(page));
  // Arrive as a crawl hands them over: out of order, each page in two parts
  const order = results.map((_, page) => page).sort((a, b) => (a % 3) - (b % 3) || b - a);
  for (const page of order) ledger.add(page, 'core', results[page]!.filter((_, i) => i % 2 === 0));
  for (const page of [...order].reverse()) ledger.add(page, 'core', results[page]!.filter((_, i) => i % 2 === 1));
  return { ledger, all: results.flat() };
}

describe('the result ledger', () => {
  it.each([3, 200])('gives %i pages the counts, score and results of keeping everything', (pages) => {
    const { ledger, all } = filled(pages);
    const [category] = ledger.categoryResults();
    const kept = buildCategoryResult('core', all);
    const { results, rules: counts, ...totals } = category!;
    const { results: _, ...expected } = kept;
    expect(totals).toEqual(expected);
    expect(counts).toEqual(tallyResults(all));
    expect(results).toEqual(all.filter(isListed));
    expect(ledger.packedBytes() > 0).toBe(all.filter(isListed).length >= PACK_AFTER);
  });

  it.each([3, 200])('lists the passes of %i pages too when asked, as results did before schema 10', (pages) => {
    const { ledger, all } = filled(pages, true);
    const [category] = ledger.categoryResults();
    expect(category!.results).toEqual(all);
    expect(category!.rules).toEqual(tallyResults(all));
  });

  it('keeps what a rule said on the first five pages it passed on', () => {
    const { ledger, all } = filled(200);
    const passes = all.filter((row) => row.ruleId === rules[0]!.id && row.status === 'pass').slice(0, 5);
    const { passSample, otherPasses } = ledger.tally('core', rules[0]!.id)!;
    expect([passSample!, ...otherPasses!].map((page) => page.message)).toEqual(passes.map((row) => row.message));
  });

  it('puts an override set on the counts onto packed results too', () => {
    const [category] = filled(200).ledger.categoryResults();
    const rule = category!.rules![1]!;
    rule.overridden = { severity: 'low' } as never;
    const marked = category!.results.filter((row) => row.overridden);
    expect(marked.length).toBeGreaterThan(0);
    expect(new Set(marked.map((row) => row.ruleId))).toEqual(new Set([rule.ruleId]));
  });
});
