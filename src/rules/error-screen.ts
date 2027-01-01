import type { AuditContext, RuleResult } from '../types.js';
import { showsErrorPage } from '../pages/error-screen.js';
import { notMeasured } from './define-rule.js';

/**
 * The result of a rule that asks a page for content of its own, where the page
 * shows an error in its place; undefined for a page. `technical-soft-404`
 * reports it, and with the right status no such rule runs there.
 */
export function onErrorScreen(ruleId: string, context: AuditContext): RuleResult | undefined {
  const phrase = showsErrorPage(context);
  if (phrase === null) return undefined;
  return notMeasured(ruleId, `Not judged: the page answered 200 but shows an error ("${phrase}"), which technical-soft-404 reports`, undefined, 'not-applicable');
}
