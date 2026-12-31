/** "All checks": which tab a check is under, and how many there are of each */

import type { CategoryResult, RuleResult } from '../../src/types.js';
import type { RuleSummary } from '../../src/dashboard/contract.js';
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

/**
 * The sentence under the tabs of a crawl: how many of these checks fail and
 * warn, as the tabs count them, and how often over all pages. A single page
 * has nothing to add up. Nor has a search that found no issue: "no check
 * fails" would read as said of the whole report.
 */
export function issueSentence(checks: readonly RuleResult[], pages: number, narrowed = false): string | null {
  if (pages < 2) return null;
  const { fail, warn } = countChecks(checks);
  if (fail + warn === 0) return narrowed ? null : `No check fails or warns on any of the ${pages.toLocaleString()} pages.`;
  // A stored check's row speaks for every page it failed or warned on
  const times = checks
    .filter((check) => ['fail', 'warn'].includes(checkState(check)))
    .reduce((sum, check) => sum + ((check as Partial<RuleSummary>).affectedPages ?? 1), 0);
  const say = (n: number, verb: string, noun: boolean) => `${n.toLocaleString()} ${noun ? (n === 1 ? 'check ' : 'checks ') : ''}${verb}${n === 1 ? 's' : ''}`;
  const what = [fail > 0 && say(fail, 'fail', true), warn > 0 && say(warn, 'warn', fail === 0)].filter(Boolean).join(' and ');
  return `${what}, ${times.toLocaleString()} ${times === 1 ? 'time' : 'times'} in total across ${pages.toLocaleString()} pages.`;
}

export interface CheckFilter {
  state: FilterStatus;
  find: string;
  /** Only checks that took no reading for this reason */
  reason: string | null;
}

export function matchesCheck(check: RuleResult, filter: Omit<CheckFilter, 'state'>, name: string | undefined, /** What it is called as an issue */ issue?: string): boolean {
  if (filter.reason && !(isNotMeasured(check) && reasonOf(check) === filter.reason)) return false;
  return matchesFind(filter.find, name ?? formatRuleIdAsName(check.ruleId), issue, check.ruleId, check.message);
}

export const isFilterStatus = (value: string | null): value is FilterStatus =>
  value === 'all' || (CHECK_STATES as readonly string[]).includes(value ?? '');
