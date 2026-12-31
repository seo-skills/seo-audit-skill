/**
 * Which rules a run asks, and with what options.
 */
import type { AuditRule, AuditRunOptions, CategoryDefinition, RuleOptionValues } from '../types.js';
import { categories } from '../categories/index.js';
import { defaultRuleOptions, resolveRuleOptions } from '../rules/define-rule.js';
import { isRuleEnabled } from '../rules/pattern-matcher.js';
import { getRuleById, getRulesByCategory } from '../rules/registry.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';

export class RuleSelection {
  /** The categories to audit: those asked for, or all of them */
  readonly categories: CategoryDefinition[];
  /** Effective options per rule, resolved once per auditor */
  private resolvedOptions = new Map<string, RuleOptionValues>();

  constructor(private readonly options: Pick<ResolvedAuditorOptions, 'categories' | 'enableRules' | 'disableRules' | 'ruleOptions'>) {
    this.categories = options.categories.length === 0 ? categories : categories.filter((cat) => options.categories.includes(cat.id));
  }

  /** A category's rules, minus anything `rules.enable` / `rules.disable` excludes */
  enabledIn(categoryId: string): AuditRule[] {
    return getRulesByCategory(categoryId).filter((rule) => isRuleEnabled(rule.id, this.options.enableRules, this.options.disableRules));
  }

  /** Whether the rule's category is audited and `rules.enable` / `rules.disable` keep it */
  willRun(ruleId: string): boolean {
    const rule = getRuleById(ruleId);
    return (
      rule !== undefined &&
      this.categories.some((category) => category.id === rule.category) &&
      isRuleEnabled(rule.id, this.options.enableRules, this.options.disableRules)
    );
  }

  /** A rule's declared defaults with the configured `rule_options` over them */
  optionsFor(rule: AuditRule): RuleOptionValues {
    let values = this.resolvedOptions.get(rule.id);
    if (!values) {
      values = resolveRuleOptions(rule, this.options.ruleOptions[rule.id]);
      this.resolvedOptions.set(rule.id, values);
    }
    return values;
  }

  /**
   * Configured option values that differ from the rules' defaults.
   *
   * Recorded on the run because a threshold change moves verdicts without
   * the site changing. Undefined when every rule ran on its defaults.
   */
  changedOptions(): Record<string, Record<string, unknown>> | undefined {
    const changed: Record<string, Record<string, unknown>> = {};
    for (const [ruleId, configured] of Object.entries(this.options.ruleOptions)) {
      const rule = getRuleById(ruleId);
      if (!rule?.options) continue;
      const defaults = defaultRuleOptions(rule);
      for (const [key, value] of Object.entries(configured)) {
        if (!(key in rule.options)) continue;
        if (JSON.stringify(value) === JSON.stringify(defaults[key])) continue;
        (changed[ruleId] ??= {})[key] = value;
      }
    }
    return Object.keys(changed).length > 0 ? changed : undefined;
  }
}

/** The ids of the rules a run with these filters asks, of the rules there are now */
export function askedRules(run: Pick<AuditRunOptions, 'categories' | 'enableRules' | 'disableRules'> | null): string[] {
  const selection = new RuleSelection({ categories: run?.categories ?? [], enableRules: run?.enableRules ?? [], disableRules: run?.disableRules ?? [], ruleOptions: {} });
  return selection.categories.flatMap((category) => selection.enabledIn(category.id)).map((rule) => rule.id);
}
