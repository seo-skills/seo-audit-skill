/**
 * One audit's findings grouped for the HTML report: one issue per rule and
 * status, ranked for the fix queue.
 */
import type { OverridePriority, CategoryResult, AuditResult } from '../../types.js';
import type { RuleSummary } from '../../dashboard/contract.js';
import { rulePriority } from '../../rules/priority.js';
import { getCategoryById } from '../../categories/index.js';
import { imageNames } from '../image-names.js';
import { adviceSpread, fixForKind, type AdviceDiffers, givesWay } from '../fix-kinds.js';
import { getFixSuggestion } from '../fix-suggestions.js';
import { ownAdvice } from '../own-advice.js';
import { normalizeMessage, type Finding } from '../findings.js';
import { ruleTallies, passedPages, pagesOfResult, measuredPages } from '../../scoring/rule-tally.js';
import { getRuleById } from '../../rules/registry.js';
import { type DisplayStatus, toDisplayStatus, fromDisplayStatus } from './format.js';

/**
 * Rule metadata cache structure
 */
interface RuleMetadata {
  id: string;
  name: string;
  description: string;
}

/**
 * Aggregated issue structure for grouping same-rule occurrences
 */
export interface AggregatedIssue {
  ruleId: string;
  status: DisplayStatus;
  categoryId: string;
  categoryName: string;
  message: string;
  ruleName: string;
  ruleDescription: string;
  pages: Array<{ url: string; details: Record<string, unknown> }>;
  pageCount: number;
  /** Pages the rule could be measured on */
  measuredPages?: number;
  /** Other pages may say something else than `message`, which is the first one's */
  ofFirstPage?: boolean;
  /** Pages of a stored row that failed and that warned, when it holds both */
  split?: Finding['split'];
  /**
   * How much attention this finding deserves relative to the others in this
   * audit. Ordering by severity alone put a weight-1 warning above a weight-25
   * one, which is most of why a reader had to scroll a 54,000-pixel report to
   * find out what to fix first.
   */
  priority: number;
  /** `[rules.override]` priority, when the config set one */
  override?: OverridePriority;
  /** What an image rule found, one line per image */
  images?: Set<string>;
  /** How to fix it: what the check itself says, where it says the same on every page */
  advice?: string;
  /** A stored row says itself that its pages have different advice */
  adviceDiffers?: AdviceDiffers;
  /** What to do about this kind of finding; empty where the check's general text is the one */
  kindFix?: string;
  /** From an advisory rule: reported, worth nothing to the score, never a fix to rank */
  advisory?: boolean;
  /** Why a not-measured check took no reading; more than one when its pages differ */
  reasons?: Set<string>;
}

/**
 * Build a cache of rule metadata for efficient lookup
 */
export function buildRuleMetadataCache(categoryResults: CategoryResult[]): Map<string, RuleMetadata> {
  const cache = new Map<string, RuleMetadata>();

  for (const cat of categoryResults) {
    for (const r of ruleTallies(cat)) {
      if (!cache.has(r.ruleId)) {
        const rule = getRuleById(r.ruleId);
        cache.set(r.ruleId, {
          id: r.ruleId,
          name: rule?.name ?? formatRuleIdAsName(r.ruleId),
          description: rule?.description ?? ''
        });
      }
    }
  }

  return cache;
}

/**
 * Format a rule ID as a human-readable name (fallback)
 * e.g., "core-title-present" -> "Core Title Present"
 */
function formatRuleIdAsName(ruleId: string): string {
  return ruleId
    .split('-')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Aggregate issues by rule, grouping same-rule occurrences across pages
 */
export function aggregateIssuesByRule(
  result: AuditResult,
  ruleMetadataCache: Map<string, RuleMetadata>
): Map<string, AggregatedIssue[]> {
  const { categoryResults } = result;
  const aggregatedByCategory = new Map<string, AggregatedIssue[]>();
  const pagesPassed = passedPages(result);

  for (const cat of categoryResults) {
    const category = getCategoryById(cat.categoryId);
    const categoryName = category?.name ?? cat.categoryId;

    // Group by ruleId + status within this category
    const ruleGroups = new Map<string, AggregatedIssue>();
    /** The details of each group's pages, for the advice in them */
    const pageDetails = new Map<AggregatedIssue, Array<Record<string, unknown> | undefined>>();

    for (const r of cat.results) {
      // Group on the display status, so a rule that warned on one page and
      // went unmeasured on another lands in two groups rather than one
      // mislabelled group.
      const displayStatus = toDisplayStatus(r);
      const key = `${r.ruleId}:${displayStatus}`;
      const url = extractUrlFromDetails(r.details);
      const metadata = ruleMetadataCache.get(r.ruleId);

      if (!ruleGroups.has(key)) {
        ruleGroups.set(key, {
          ruleId: r.ruleId,
          status: displayStatus,
          categoryId: cat.categoryId,
          categoryName,
          message: r.message,
          ruleName: metadata?.name ?? formatRuleIdAsName(r.ruleId),
          ruleDescription: metadata?.description ?? '',
          pages: [],
          pageCount: 0,
          priority: 0,
          ...(r.overridden?.priority && { override: r.overridden.priority }),
          ...(r.advisory && { advisory: true }),
        });
      }

      const group = ruleGroups.get(key)!;
      if (displayStatus === 'notmeasured' && r.reason) (group.reasons ??= new Set()).add(r.reason);
      if (displayStatus !== 'pass') {
        for (const name of imageNames(r)) (group.images ??= new Set()).add(name);
        const known = pageDetails.get(group);
        if (known) known.push(r.details);
        else pageDetails.set(group, [r.details]);
        // Pages with findings of several kinds take the general text, which speaks of them all
        const kindFix = fixForKind(r) ?? '';
        group.kindFix = group.kindFix === undefined || group.kindFix === kindFix ? kindFix : '';
      }
      const seenOn = pagesOfResult(r, url);
      seenOn.urls.forEach((page) => group.pages.push({ url: page, details: page === url ? r.details || {} : {} }));
      group.pageCount += seenOn.count;
      const { affectedPages = 0, failedPages, warnedPages, adviceDiffers } = r as Partial<RuleSummary>;
      if (adviceDiffers) group.adviceDiffers = adviceDiffers;
      if (displayStatus !== 'pass' && (affectedPages > 1 || (r.message !== group.message && normalizeMessage(r.message) !== normalizeMessage(group.message)))) group.ofFirstPage = true;
      if (failedPages && warnedPages) group.split = { failed: failedPages, warned: warnedPages };

      // A stored audit arrives as `RuleSummary`, already ranked server-side
      // against the full page counts. Prefer that over anything derived here.
      const stored = (r as Partial<RuleSummary>).priority;
      if (typeof stored === 'number') group.priority = stored;
      const measured = (r as Partial<RuleSummary>).measuredPages;
      if (typeof measured === 'number') group.measuredPages = measured;
    }

    for (const [group, details] of pageDetails) {
      const adviceDiffers = adviceSpread(group.ruleId, details) ?? group.adviceDiffers;
      // `kindFix` is already empty where the pages have findings of several kinds
      group.advice = (givesWay({ ruleId: group.ruleId, adviceDiffers }) ? null : ownAdvice({ ruleId: group.ruleId, details: details[0] })) ?? (group.kindFix || getFixSuggestion(group.ruleId));
    }

    // Passing pages are counted, not listed: their group comes from the
    // rule's count. A stored audit lists its passing rules itself
    const rules = cat.rules ?? [];
    for (const rule of rules) {
      if (rule.passed === 0 || ruleGroups.has(`${rule.ruleId}:pass`)) continue;
      const metadata = ruleMetadataCache.get(rule.ruleId);
      ruleGroups.set(`${rule.ruleId}:pass`, {
        ruleId: rule.ruleId,
        status: 'pass',
        categoryId: cat.categoryId,
        categoryName,
        message: rule.passSample?.message ?? '',
        ruleName: metadata?.name ?? formatRuleIdAsName(rule.ruleId),
        ruleDescription: metadata?.description ?? '',
        pages: pagesPassed(rule).map((url) => ({ url, details: {} })),
        pageCount: rule.passed,
        priority: 0,
        ...(rule.overridden?.priority && { override: rule.overridden.priority }),
        ...(rule.advisory && { advisory: true }),
      });
    }

    const ruleOrder = new Map(rules.map((rule, index) => [rule.ruleId, index]));
    const groups = Array.from(ruleGroups.values()).sort(
      (a, b) => (ruleOrder.get(a.ruleId) ?? 0) - (ruleOrder.get(b.ruleId) ?? 0)
    );

    // A live audit has one result per rule per page and no precomputed rank, so
    // derive the same number: the share of measured pages this status covers.
    const measuredByRule = new Map<string, number>();
    for (const g of groups) {
      if (g.status === 'notmeasured') continue;
      measuredByRule.set(g.ruleId, (measuredByRule.get(g.ruleId) ?? 0) + g.pageCount);
    }
    for (const g of groups) {
      g.measuredPages ??= measuredByRule.get(g.ruleId) ?? 0;
      if (g.priority) continue;
      const { measuredPages } = g;
      g.priority = rulePriority({
        ruleId: g.ruleId,
        categoryId: cat.categoryId,
        status: fromDisplayStatus(g.status),
        affectedPages: g.pageCount,
        measuredPages,
        ...(g.override && { override: g.override }),
      });
    }

    aggregatedByCategory.set(cat.categoryId, groups);
  }

  return aggregatedByCategory;
}

/** One count per rule, by its worst measured status; advisory readings are apart */
export function scoredRuleCounts(result: AuditResult): Record<'fail' | 'warn' | 'pass' | 'notMeasured' | 'advisory' | 'total', number> {
  const counts = { fail: 0, warn: 0, pass: 0, notMeasured: 0, advisory: 0, total: 0 };
  for (const category of result.categoryResults) {
    for (const rule of ruleTallies(category)) {
      counts.total++;
      if (measuredPages(rule) === 0) counts.notMeasured++;
      else if (rule.advisory) counts.advisory++;
      else if (rule.failed > 0) counts.fail++;
      else if (rule.warned > 0) counts.warn++;
      else counts.pass++;
    }
  }
  return counts;
}

/**
 * The fix queue: one entry per scored rule, as the dashboard counts it.
 *
 * Findings are grouped by rule and status, and a crawl can find one rule
 * failing on some pages and warning on others. Queued as two rows, each
 * printed the whole rule's points, so the queue counted that rule twice (115
 * fixes where the dashboard said 105 for the same audit). The entry takes the
 * worst status and every page the rule was found on. Advisory findings score
 * nothing yet, and ignored findings are hidden by config, so neither is a fix
 * to rank; the category sections still list them.
 */
export function fixQueue(issues: AggregatedIssue[]): AggregatedIssue[] {
  const byRule = new Map<string, AggregatedIssue>();
  for (const issue of issues) {
    if (issue.advisory || issue.override === 'ignore') continue;
    const queued = byRule.get(issue.ruleId);
    if (!queued) {
      byRule.set(issue.ruleId, issue);
      continue;
    }
    const [worst, other] = queued.status === 'fail' ? [queued, issue] : [issue, queued];
    byRule.set(issue.ruleId, {
      ...worst,
      pages: [...worst.pages, ...other.pages],
      pageCount: worst.pageCount + other.pageCount,
    });
  }
  return [...byRule.values()];
}

/**
 * Extract URL from rule result details
 */
export function extractUrlFromDetails(details: Record<string, unknown> | undefined): string | null {
  if (!details) return null;

  // pageUrl is the standard field injected by the auditor
  // Check it first, then fall back to other common URL fields
  const urlFields = ['pageUrl', 'url', 'htmlCanonical', 'canonical'];
  for (const field of urlFields) {
    const value = details[field];
    if (typeof value === 'string' && value.startsWith('http')) {
      return value;
    }
  }
  return null;
}
