/**
 * Every rule's outcomes in a finished audit, for tests that ask what a rule
 * said about a page. Not a test file itself.
 *
 * An audit lists what did not pass and counts the passes; here each pass is
 * a row again. Its message and details are known for one page of the rule
 * (`passSample`), and are left out for the others.
 */
import type { AuditResult, CategoryResult, RuleResult } from '../types.js';
import { passedPages, ruleTallies } from '../scoring/rule-tally.js';

export function allResults(result: Pick<AuditResult, 'categoryResults' | 'coverage' | 'url'>): RuleResult[] {
  const pagesOf = passedPages(result);
  return result.categoryResults.flatMap((category) => categoryRows(category, pagesOf));
}

function categoryRows(category: CategoryResult, pagesOf: ReturnType<typeof passedPages>): RuleResult[] {
  const passes = ruleTallies(category).flatMap((rule) =>
    pagesOf(rule).map((pageUrl): RuleResult => {
      const known = rule.passSample?.pageUrl === pageUrl ? rule.passSample : undefined;
      return {
        ruleId: rule.ruleId,
        status: 'pass',
        score: 100,
        message: known?.message ?? '',
        weight: rule.weight,
        ...(rule.advisory && { advisory: true }),
        details: known?.details ?? { pageUrl },
      };
    })
  );
  return [...category.results.filter((row) => row.status !== 'pass'), ...passes];
}
