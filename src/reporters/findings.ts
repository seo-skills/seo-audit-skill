/**
 * One finding per problem, not one per page it appears on.
 *
 * A live crawl produces one rule result per rule per page, so a 40-page site
 * with one render-blocking script gave the markdown report forty identical
 * `### perf-render-blocking` sections and the LLM report forty `<issue>`
 * elements. That is forty times the tokens for one problem, and a model reading
 * it has every reason to conclude there are forty problems.
 *
 * A stored audit arrives already aggregated — one row per rule with page counts
 * — so grouping it is a no-op, and the same code serves both shapes.
 *
 * The terminal reporter has its own copy of this grouping and the HTML reporter
 * a third; both predate this module and neither has been migrated. New callers
 * should use this one.
 */

import type { RuleResult, RuleStatus, StoredAuditResult } from '../types.js';
import type { RuleSummary } from '../dashboard/contract.js';
import { getCategoryById } from '../categories/index.js';
import { withoutAgreement } from '../rules/count.js';
import { getRuleById } from '../rules/registry.js';
import { isNotMeasured } from '../rules/define-rule.js';
import { rulePriority } from '../rules/priority.js';
import { isIgnoredByConfig } from '../rules/overrides.js';
import { measuredPages, pagesOfResult, ruleTallies } from '../scoring/rule-tally.js';
import type { NotMeasuredReason, OverridePriority } from '../types.js';

/** One problem, wherever it was found */
export interface Finding {
  ruleId: string;
  ruleName: string;
  categoryId: string;
  categoryName: string;
  status: RuleStatus;
  message: string;
  details: Record<string, unknown> | undefined;
  /**
   * The message is that of the first page alone: a stored audit has one row for
   * a rule, whatever its other pages said ("No profile", "Only 2 profiles")
   */
  ofFirstPage?: boolean;
  /** Pages this was seen on, in first-seen order; empty for a single-page audit */
  pages: string[];
  /** How many pages it affected — from the stored count when there is one */
  pageCount: number;
  /**
   * Of those, how many failed and how many warned, when a stored audit's row
   * holds both. A live audit has a finding of its own for each
   */
  split?: { failed: number; warned: number };
  /** How many pages the rule could be measured on */
  measuredPages: number;
  priority: number;
  /** `[rules.override]` priority, when the config set one */
  override?: OverridePriority;
  /** From an advisory rule: reported, never counted in the score */
  advisory: boolean;
  /** Why a not-measured finding took no reading */
  reason?: NotMeasuredReason;
}

/** A stored audit arrives already ranked server-side; a live one does not. */
interface Grouping {
  finding: Finding;
  pages: Set<string>;
  storedPriority: number | undefined;
}

/**
 * Strip the parts of a message that vary between pages.
 *
 * "Title is 51 chars" and "Title is 62 chars" are the same finding; without
 * this they group separately and the report is long again for a subtler reason.
 *
 * This was a list of noun patterns — `X chars`, `X words`, `X images`, `X
 * links`, `Xpx`, `Xms`, `XKB` — which only covers the units someone thought of.
 * On a real crawl `technical-trailing-slash` printed five times, because its
 * message counts URLs and a percentage: "16 URLs with slash, 2 without (11%
 * inconsistency)", then 14, 6, 21 and 8. One finding took five entries and five
 * of the agent report's fifty slots.
 *
 * Any number that is not part of a word is a quantity, so any number that is
 * not part of a word is normalised. The lookbehind is what keeps `H1` and `H2`
 * — and `IPv4`, and `og:image` — as the distinct things they are, rather than
 * collapsing "Missing H1" and "Missing H2" into one finding.
 *
 * A rule that names the one file it found puts the name in curly quotes, and
 * what they hold varies between pages too.
 *
 * "1 link is" on one page and "2 links are" on the next are one finding, so
 * the endings of number are dropped as well. The result is a key to compare,
 * never text to show.
 */
export function normalizeMessage(message: string): string {
  return withoutAgreement(message.replace(/“[^”]*”/g, '“…”')).replace(/(?<![A-Za-z0-9])\d+(?:\.\d+)?/g, 'N');
}

/** " (18 failed, 21 with a warning)" when a finding's pages did not all end the same way; else nothing */
export function splitNote(split: Finding['split']): string {
  return split ? ` (${split.failed.toLocaleString('en-US')} failed, ${split.warned.toLocaleString('en-US')} with a warning)` : '';
}

function pageOf(result: RuleResult): string | null {
  const details = result.details;
  if (!details) return null;
  for (const field of ['pageUrl', 'url'] as const) {
    const value = details[field];
    if (typeof value === 'string' && value.startsWith('http')) return value;
  }
  return null;
}

function statusOf(result: RuleResult): RuleStatus {
  return isNotMeasured(result) ? 'not-measured' : result.status;
}

/**
 * Every unmeasured, warning and failing check, grouped and ranked.
 *
 * Passes are excluded: every caller wants the things to act on, and a passing
 * check has no page attribution worth keeping.
 */
export function collectFindings(result: StoredAuditResult): Finding[] {
  const byKey = new Map<string, Grouping>();

  for (const category of result.categoryResults) {
    const definition = getCategoryById(category.categoryId);
    const categoryName = definition?.name ?? category.categoryId;
    // Pages each rule took a reading on, passes included: "3 of 4 pages" needs
    // the 4. Counted the way stored audits count it (dashboard/aggregate.ts).
    const measuredByRule = new Map(ruleTallies(category).map((rule) => [rule.ruleId, measuredPages(rule)]));

    for (const ruleResult of category.results) {
      const status = statusOf(ruleResult);
      if (status === 'pass') continue;
      // Hidden by `[rules.override]`; reports list these separately so hiding
      // a finding is never invisible.
      if (isIgnoredByConfig(ruleResult)) continue;

      const key = `${category.categoryId}:${ruleResult.ruleId}:${status}:${normalizeMessage(ruleResult.message)}`;
      const summary = ruleResult as Partial<RuleSummary>;
      const page = pageOf(ruleResult);

      let group = byKey.get(key);
      if (!group) {
        const finding: Finding = {
          ruleId: ruleResult.ruleId,
          ruleName: summary.ruleName ?? getRuleById(ruleResult.ruleId)?.name ?? ruleResult.ruleId,
          categoryId: category.categoryId,
          categoryName,
          status,
          message: ruleResult.message,
          details: ruleResult.details,
          ...((summary.affectedPages ?? 0) > 1 && { ofFirstPage: true }),
          pages: [],
          // A stored row already knows how many pages it affected across the
          // whole crawl; a live row speaks only for its own page.
          pageCount: summary.affectedPages ?? 0,
          ...(summary.failedPages && summary.warnedPages && { split: { failed: summary.failedPages, warned: summary.warnedPages } }),
          measuredPages: summary.measuredPages ?? measuredByRule.get(ruleResult.ruleId) ?? 0,
          priority: 0,
          ...(ruleResult.overridden?.priority && { override: ruleResult.overridden.priority }),
          advisory: ruleResult.advisory === true,
          ...(status === 'not-measured' && ruleResult.reason && { reason: ruleResult.reason }),
        };
        group = { finding, pages: new Set(), storedPriority: summary.priority };
        byKey.set(key, group);
      }

      const { finding, pages } = group;
      for (const url of pagesOfResult(ruleResult, page).urls) {
        if (pages.has(url)) continue;
        pages.add(url);
        finding.pages.push(url);
      }
      if (summary.affectedPages === undefined) finding.pageCount++;
    }
  }

  const findings = [...byKey.values()].map(({ finding, storedPriority }) => {
    // `storedPriority ?? compute` and not `finding.priority ?? compute`: the
    // field is initialised to 0, and `0 ?? x` is 0, so reading it back left
    // every finding ranked zero and the order fell through to page count.
    finding.priority =
      storedPriority ??
      rulePriority({
        ruleId: finding.ruleId,
        categoryId: finding.categoryId,
        status: finding.status,
        affectedPages: finding.pageCount,
        measuredPages: finding.measuredPages,
        ...(finding.override && { override: finding.override }),
      });
    return finding;
  });

  // Severity leads — a failure outranks a warning whatever its weight — then the
  // ranker, then a total tie-break so the order is stable between runs.
  const rank: Record<RuleStatus, number> = { fail: 0, warn: 1, 'not-measured': 2, pass: 3 };
  return findings.sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      b.priority - a.priority ||
      b.pageCount - a.pageCount ||
      a.ruleId.localeCompare(b.ruleId)
  );
}
