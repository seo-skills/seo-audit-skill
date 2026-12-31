/**
 * What to fix first, as the report shows it (DESIGN.md "The numbers").
 *
 * The server attaches `points` to every rule summary: the score points the
 * audit gains if that rule passes (`src/rules/points.ts`). Everything here is
 * presentation over that number — one queue ranked by it, failures and
 * warnings together, the fix text split into a headline, and the agent's one
 * sentence, which may only say what the numbers support.
 */

import type { AuditResult } from '../../src/types.js';
import type { RuleMetadata, RuleSummary } from '../../src/dashboard/contract.js';
import { formatRuleIdAsName } from './format.js';
import { splitFix } from '../../src/reporters/fix-brief.js';
import { categories } from '../../src/categories/index.js';
import { overridePriorityFactor } from '../../src/rules/overrides.js';

export {
  agentLine,
  capHeadline,
  formatPoints,
  missingPoints,
  nextGrade,
  nextGradeLine,
  splitFix,
  tied,
} from '../../src/reporters/fix-brief.js';

/**
 * The screen of one issue. `/audits/:id/issues/:ruleId` still leads to the
 * page list, so the report's own address opens it until that route does.
 */
export const issueScreenHref = (auditId: string, ruleId: string): string => `/audits/${auditId}?issue=${encodeURIComponent(ruleId)}`;

/** The registry's names, so a category reads the same here as in every report */
export const CATEGORY_NAMES: Record<string, string> = Object.fromEntries(
  categories.map((category) => [category.id, category.name])
);

export interface Fix {
  ruleId: string;
  categoryId: string;
  categoryName: string;
  status: 'fail' | 'warn';
  /** The rule's name, for the evidence panel */
  name: string;
  /** The fix text up to its first colon or semicolon: the row's headline */
  headline: string;
  /** The rest of the fix text, sentence-cased; empty when there is none */
  rest: string;
  /** What the check saw: on every page it is about, or on `messageFrom` alone */
  message: string;
  /** The one page `message` is about, when other pages have a message of their own */
  messageFrom: string | null;
  /** The first pages it is on, each with what the check saw there */
  samples: Array<{ url: string; message: string }>;
  /** What the check is for */
  description: string;
  /** Score points this fix returns; 0 when the server sent none */
  points: number;
  /** `[rules.override]` placement, which re-ranks without changing points */
  override?: 'high' | 'normal' | 'low' | 'ignore';
  /** Reported and not scored, so in no queue */
  advisory: boolean;
  priority: number;
  affectedPages: number;
  measuredPages: number;
  /** The affected pages by what the check said there, when it both failed and warned */
  split: { failed: number; warned: number } | null;
  details: Record<string, unknown> | undefined;
}

/**
 * The page a rule's message is about, when it is about one page of several.
 *
 * A crawl keeps one message per rule, the worst page's: "Page is 6 clicks from
 * the entry point" stood for 4,274 pages at any depth. A message that differs
 * between the pages known is one page's own, as is one with a number in it
 * when no second page says the same.
 */
export function onePageMessage(rule: Pick<RuleSummary, 'message' | 'affectedPages' | 'samplePages' | 'details'>): string | null {
  if ((rule.affectedPages ?? 1) <= 1) return null;
  const found = (rule.samplePages ?? []).filter((page) => page.status === 'fail' || page.status === 'warn');
  const same = found.every((page) => page.message === rule.message);
  if (same && (found.length > 1 || !/\d/.test(rule.message))) return null;
  const own = found.find((page) => page.message === rule.message)?.pageUrl;
  return own ?? (typeof rule.details?.pageUrl === 'string' ? rule.details.pageUrl : null);
}

/** Whether every word of a search is in one of the texts, in any order and case */
export function matchesFind(find: string, ...texts: Array<string | null | undefined>): boolean {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = texts.filter(Boolean).join('\n').toLowerCase();
  return words.every((word) => text.includes(word));
}

/** One failing or warning check as something to fix; null for a check in any other state */
export function fixOf(categoryId: string, rule: RuleSummary, meta: RuleMetadata | undefined): Fix | null {
  if (rule.status !== 'fail' && rule.status !== 'warn') return null;
  const { headline, rest } = splitFix(meta?.fix || meta?.name || formatRuleIdAsName(rule.ruleId));
  return {
    ruleId: rule.ruleId,
    categoryId,
    categoryName: CATEGORY_NAMES[categoryId] ?? categoryId,
    status: rule.status,
    name: meta?.name ?? formatRuleIdAsName(rule.ruleId),
    headline,
    rest,
    message: rule.message,
    messageFrom: onePageMessage(rule),
    samples: (rule.samplePages ?? [])
      .filter((page) => page.pageUrl && (page.status === 'fail' || page.status === 'warn'))
      .map((page) => ({ url: page.pageUrl, message: page.message })),
    description: meta?.description ?? '',
    points: rule.points ?? 0,
    ...(rule.overridden?.priority && { override: rule.overridden.priority }),
    advisory: rule.advisory ?? false,
    priority: rule.priority ?? 0,
    affectedPages: rule.affectedPages ?? 1,
    measuredPages: rule.measuredPages ?? 1,
    split: rule.failedPages && rule.warnedPages ? { failed: rule.failedPages, warned: rule.warnedPages } : null,
    details: rule.details,
  };
}

/**
 * Every scored failure and warning, most points first.
 *
 * Advisory findings are left out: they score nothing yet, so they cannot be
 * "what to fix first". Ignored findings are left out unless `includeIgnored`
 * is set, so score totals can still include them. High and low overrides scale
 * the order without changing the points shown.
 * The report lists advisories in a row of their own.
 */
export function rankedFixes(
  result: AuditResult,
  ruleMetadata: Record<string, RuleMetadata> | undefined,
  options: { includeIgnored?: boolean } = {}
): Fix[] {
  const fixes = result.categoryResults.flatMap((category) =>
    (category.results as RuleSummary[]).flatMap((rule) => {
      if (rule.advisory || (!options.includeIgnored && rule.overridden?.priority === 'ignore')) return [];
      return fixOf(category.categoryId, rule, ruleMetadata?.[rule.ruleId]) ?? [];
    })
  );
  // Overrides scale the points-only sort key, not the points printed or the
  // score. The server's priority breaks ties and orders an older payload that
  // sent no points; the rule id makes the order total.
  const rank = (fix: Fix) => fix.points * overridePriorityFactor(fix.override);
  return fixes.sort(
    (a, b) => rank(b) - rank(a) || b.priority - a.priority || a.ruleId.localeCompare(b.ruleId)
  );
}
