/** "All checks": which tab a check is under, and how many there are of each */

import type { CategoryResult, RuleResult } from '../../src/types.js';
import { isNotMeasured } from '../../src/rules/define-rule.js';
import { reasonOf } from './audit-state.js';
import { matchesFind } from './fixes.js';
import { formatRuleIdAsName } from './format.js';

export const CHECK_STATES = ['fail', 'warn', 'pass', 'advisory', 'notmeasured'] as const;
export type CheckState = (typeof CHECK_STATES)[number];
export type FilterStatus = 'all' | CheckState;

/**
 * A check's one state. An advisory finding is not a fail: it is under
 * Advisory, so "Fails" here is the same number as in the fix queue.
 */
export function checkState(rule: RuleResult): CheckState {
  if (isNotMeasured(rule)) return 'notmeasured';
  if (rule.advisory) return 'advisory';
  return rule.status as 'fail' | 'warn' | 'pass';
}

/** Each check once, by its worst result */
export function checksOf(category: Pick<CategoryResult, 'results'>): RuleResult[] {
  const checks = new Map<string, RuleResult>();
  for (const rule of category.results) {
    const known = checks.get(rule.ruleId);
    if (!known || rule.score < known.score) checks.set(rule.ruleId, rule);
  }
  return [...checks.values()];
}

export function countChecks(checks: readonly RuleResult[]): Record<FilterStatus, number> {
  const counts = { all: checks.length, fail: 0, warn: 0, pass: 0, advisory: 0, notmeasured: 0 };
  for (const check of checks) counts[checkState(check)] += 1;
  return counts;
}

export interface CheckFilter {
  state: FilterStatus;
  find: string;
  /** Only checks that took no reading for this reason */
  reason: string | null;
}

export function matchesCheck(check: RuleResult, filter: Omit<CheckFilter, 'state'>, name: string | undefined): boolean {
  if (filter.reason && !(isNotMeasured(check) && reasonOf(check) === filter.reason)) return false;
  return matchesFind(filter.find, name ?? formatRuleIdAsName(check.ruleId), check.ruleId, check.message);
}

export const isFilterStatus = (value: string | null): value is FilterStatus =>
  value === 'all' || (CHECK_STATES as readonly string[]).includes(value ?? '');
