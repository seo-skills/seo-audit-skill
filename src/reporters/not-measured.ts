/**
 * The checks a run could not take a reading for, grouped by why.
 *
 * "57 not measured" says nothing to act on; "31 need a browser render: rerun
 * with --render" does. The dashboard groups them the same way, under the same
 * labels (`ui/lib/audit-state.ts`; a test holds the two together). What to do
 * about each is a command-line flag here and a switch on a form there.
 */
import type { NotMeasuredReason, RuleResult, StoredAuditResult } from '../types.js';
import { isNotMeasured } from '../rules/define-rule.js';
import { isIgnoredByConfig } from '../rules/overrides.js';
import { waitingPages } from './interrupted.js';
import { addWording, mostCommonFirst, type Wording } from './findings.js';

const REASONS: Record<NotMeasuredReason, { label: string; action?: string }> = {
  'not-applicable': { label: 'did not apply' },
  'needs-render': { label: 'needs a browser render', action: 'rerun with --render, or with the option the check names' },
  'not-requested': { label: 'not asked for in this run', action: 'rerun with --render, or with the option the check names' },
  'needs-crawl': { label: 'needs a crawl', action: 'rerun with --crawl' },
  'could-not-verify': { label: 'could not verify', action: 'rerun later; the site or a third party did not answer' },
  'not-compared': { label: 'not compared', action: 'only indexable, self-canonical pages are compared' },
  'probe-failed': { label: 'check failed to run', action: 'rerun with --render; the page did not answer the check' },
  disabled: { label: 'turned off in config', action: 'turn it on in seomator.toml' },
  unsupported: { label: 'not supported here' },
  'rule-error': { label: 'check failed to run', action: 'report it: this is a bug in the check, not your site' },
};

/**
 * A reason's words. A stored audit can come from a newer build with a reason
 * this one does not know, and an old one has none at all.
 */
export function notMeasuredReason(reason: string | undefined): { label: string; action?: string } {
  if (reason === undefined) return { label: 'other reasons', action: 'each check says why' };
  return Object.hasOwn(REASONS, reason) ? REASONS[reason as NotMeasuredReason] : { label: `not measured (${reason})` };
}

export interface NotMeasuredGroup {
  /** The stored reason, or `waiting`; undefined for a row from before reasons were kept */
  reason: string | undefined;
  label: string;
  action?: string;
  /** Each check once, with what it said on the most pages */
  checks: Array<{ ruleId: string; message: string }>;
}

/** In place of the reason of the few pages a check answered for, when the rest wait for the end of an interrupted crawl */
export const WAITING = { label: 'waits for the end of the crawl', action: 'finish the crawl with --resume' };

/** Not-measured checks by reason, largest group first; a check that had two reasons is in both */
export function notMeasuredGroups(result: StoredAuditResult): NotMeasuredGroup[] {
  const groups = new Map<string | undefined, Map<string, Map<string, Wording>>>();
  for (const found of result.categoryResults.flatMap((category): RuleResult[] => category.results)) {
    if (!isNotMeasured(found) || isIgnoredByConfig(found)) continue;
    let checks = groups.get(found.reason);
    if (!checks) groups.set(found.reason, (checks = new Map()));
    let wordings = checks.get(found.ruleId);
    if (!wordings) checks.set(found.ruleId, (wordings = new Map()));
    addWording(wordings, found, [], 1);
  }
  const waiting: NotMeasuredGroup['checks'] = [];
  for (const checks of groups.values()) {
    for (const ruleId of [...checks.keys()]) {
      const pages = waitingPages(result, ruleId);
      if (pages === null) continue;
      checks.delete(ruleId);
      if (!waiting.some((check) => check.ruleId === ruleId)) waiting.push({ ruleId, message: pages[0]!.toUpperCase() + pages.slice(1) });
    }
  }
  const listed: NotMeasuredGroup[] = [...groups]
    .filter(([, checks]) => checks.size > 0)
    .map(([reason, checks]) => ({
      reason,
      ...notMeasuredReason(reason),
      checks: [...checks].map(([ruleId, wordings]) => ({ ruleId, message: mostCommonFirst(wordings)[0].message })).sort((a, b) => a.ruleId.localeCompare(b.ruleId)),
    }));
  if (waiting.length > 0) listed.push({ reason: 'waiting', ...WAITING, checks: waiting.sort((a, b) => a.ruleId.localeCompare(b.ruleId)) });
  return listed.sort((a, b) => b.checks.length - a.checks.length || a.label.localeCompare(b.label));
}
