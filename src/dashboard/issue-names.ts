/**
 * What an issue is called on a screen: the headline of its fix, as the fix
 * queue has it. A check's own name says what is right ("External Links
 * Valid"), which reads wrong beside a number of pages where it is not.
 *
 * It goes beside `ruleName`, which stays what it was, as `issueName`.
 */
import { headlineOf } from '../reporters/fix-brief.js';
import { RULES_WITH_KINDS, fixForKind, type KindedFinding } from '../reporters/fix-kinds.js';
import { getFixSuggestion } from '../reporters/fix-suggestions.js';
import { getRuleById } from '../rules/registry.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { FolderRow } from '../storage/audits-db/site-views-model.js';

export type NameIssue = (rule: { ruleId: string; ruleName: string }) => string;

const KINDED = new Set(RULES_WITH_KINDS);

/**
 * The names of an audit's issues. A check that finds several kinds of thing is
 * called by what it found, so its finding is read; of two audits, the first
 * that has one says it.
 */
export function issueNames(db: AuditsDatabase, ...audits: number[]): NameIssue {
  let kinds: Map<string, string> | null = null;
  const kindOf = (ruleId: string): string | undefined => {
    if (!KINDED.has(ruleId)) return undefined;
    if (!kinds) {
      kinds = new Map();
      for (const audit of audits) {
        for (const rule of db.getRuleSummaries(audit)) {
          if (!KINDED.has(rule.ruleId) || kinds.has(rule.ruleId) || rule.notMeasured || rule.affectedPages === 0) continue;
          kinds.set(rule.ruleId, fixForKind({ ...rule, warnedPages: rule.affectedPages - rule.failedPages }) ?? getFixSuggestion(rule.ruleId));
        }
      }
    }
    return kinds.get(ruleId);
  };
  return ({ ruleId, ruleName }) => headlineOf(kindOf(ruleId) ?? getFixSuggestion(ruleId), getRuleById(ruleId)?.name ?? ruleName);
}

/** The same for one finding, while its audit still runs */
export const nameOfResult = (finding: KindedFinding, ruleName: string): string => headlineOf(fixForKind(finding) ?? getFixSuggestion(finding.ruleId), ruleName);

export const withIssueNames = <T extends { ruleId: string; ruleName: string }>(rows: readonly T[], name: NameIssue): Array<T & { issueName: string }> => rows.map((row) => ({ ...row, issueName: name(row) }));

/** The same for the checks named beside each folder, at every level */
export const withFolderIssueNames = (row: FolderRow, name: NameIssue): FolderRow => ({
  ...row,
  topRules: withIssueNames(row.topRules, name),
  children: row.children && row.children.map((child) => withFolderIssueNames(child, name)),
});
