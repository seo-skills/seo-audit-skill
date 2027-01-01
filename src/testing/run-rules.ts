import { RuleRunner } from '../audit/rule-runner.js';
import type { RuleSelection } from '../audit/rule-selection.js';
import { loadAllRules } from '../rules/loader.js';
import { getRuleById } from '../rules/registry.js';
import type { AuditContext, RuleResult } from '../types.js';

/**
 * Run rules on a page as an audit does, by id. `rule.run()` alone skips what
 * the runner answers in a rule's place: an error page, a redirect, a feed.
 */
export async function runRules(context: AuditContext, ids: Iterable<string>): Promise<Record<string, RuleResult>> {
  await loadAllRules();
  const rules = [...ids].map((id) => {
    const rule = getRuleById(id);
    if (!rule) throw new Error(`No rule ${id}`);
    return rule;
  });
  const selection = { categories: [{ id: 'core', name: 'Core' }], enabledIn: () => rules, optionsFor: () => undefined } as unknown as RuleSelection;
  const quiet = () => {};
  const runner = new RuleRunner(selection, { measureCwv: false, signal: undefined, onCategoryStart: quiet, onCategoryComplete: quiet, onRuleComplete: quiet });
  const categories = await runner.runCategories(context, { kind: 'all' });
  return Object.fromEntries(categories.flatMap(({ results }) => results).map((result) => [result.ruleId, result]));
}
