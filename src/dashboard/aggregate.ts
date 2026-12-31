/**
 * Aggregating a live audit result the way the database does.
 *
 * A finished run holds a `RuleResult` for each page a check did not pass on,
 * and counts for the rest. Stored audits are
 * read back as one `RuleSummary` per rule, computed in SQL. A run that could
 * not be saved still has to render in the same UI, so this produces the same
 * shape from memory — one implementation of "worst measured page wins", not
 * two that can drift apart.
 */

import type { AuditResult, CategoryResult, RuleResult } from '../types.js';
import { categories as categoryDefinitions } from '../categories/index.js';
import { isNotMeasured } from '../rules/define-rule.js';
import { rulePriority } from '../rules/priority.js';
import { attachPoints } from '../rules/points.js';
import { isListed, measuredPages, pageUrlOf, pagesRun, ruleTallies } from '../scoring/rule-tally.js';
import { CONTRAST_RULE, contrastPairsOf, pairsAcrossPages } from '../shared/contrast-pairs.js';
import { buildRuleMetadata } from './queries.js';
import type { AuditDetail, AuditMetaDto, RuleSummary } from './contract.js';
import { RULE_SUMMARY_SAMPLE_PAGES } from '../storage/audits-db/results.js';

// Unmeasured ranks below everything: it can never be a rule's worst page.
const RANK: Record<RuleResult['status'], number> = { pass: 0, warn: 1, fail: 2, 'not-measured': -1 };

/**
 * Collapse one category's per-page results into one entry per rule.
 */
export function aggregateCategory(category: CategoryResult, auditUrl: string): RuleSummary[] {
  // Read once: a large crawl's results are unpacked each time they are asked for
  const rowsByRule = new Map<string, RuleResult[]>();
  for (const result of category.results) {
    const rows = rowsByRule.get(result.ruleId);
    if (rows) rows.push(result);
    else rowsByRule.set(result.ruleId, [result]);
  }

  return ruleTallies(category).map((tally): RuleSummary => {
    const rows = [...(rowsByRule.get(tally.ruleId) ?? [])];
    // A pass is counted, not listed: the first pages it passed on stand in
    if (tally.passSample && !rows.some((row) => !isListed(row))) {
      const { pageUrl, message, details } = tally.passSample;
      rows.push({
        ruleId: tally.ruleId,
        status: 'pass',
        score: 100,
        message,
        weight: tally.weight,
        details: { ...details, ...(pageUrl && { pageUrl }) },
      });
      for (const other of tally.otherPasses ?? []) {
        rows.push({ ruleId: tally.ruleId, status: 'pass', score: 100, message: other.message, weight: tally.weight, details: { pageUrl: other.pageUrl } });
      }
    }
    // Worst first; pages keep their order within a status
    const rank = (row: RuleResult) => (isNotMeasured(row) ? -1 : RANK[row.status]);
    rows.sort((a, b) => rank(b) - rank(a));

    const top = rows[0];
    const measured = measuredPages(tally);
    const notMeasured = measured === 0;
    const affectedPages = tally.warned + tally.failed;
    // Not measured scores nothing and says so outright, so no surface shows
    // it as a warning
    const status = notMeasured ? 'not-measured' : (top?.status ?? 'pass');
    // The SQL read keeps the largest recorded reason; do the same here so
    // memory and disk agree
    const reason = notMeasured ? rows.flatMap((row) => row.reason ?? []).sort().at(-1) : undefined;

    const contrastPairs = tally.ruleId === CONTRAST_RULE ? pairsAcrossPages(rows.filter((row) => isListed(row) && !isNotMeasured(row)).map((row) => contrastPairsOf(row.details))) : [];

    return {
      ruleId: tally.ruleId,
      ruleName: tally.ruleId,
      priority: rulePriority({
        ruleId: tally.ruleId,
        categoryId: category.categoryId,
        status,
        affectedPages,
        failedPages: tally.failed,
        measuredPages: measured,
        ...(tally.overridden?.priority && { override: tally.overridden.priority }),
      }),
      status,
      score: notMeasured ? 50 : (top?.score ?? 100),
      weight: notMeasured ? 0 : 1,
      message: top?.message ?? '',
      ...(top?.details && { details: top.details }),
      totalPages: pagesRun(tally),
      measuredPages: measured,
      affectedPages,
      failedPages: tally.failed,
      warnedPages: tally.warned,
      notMeasured,
      ...(tally.advisory && { advisory: true }),
      ...(tally.overridden && { overridden: tally.overridden }),
      ...(reason && { reason }),
      // Capped the same way the SQL read caps them, and normalised the same
      // way, so a caller cannot tell which encoding a row was stored in
      samplePages: rows.slice(0, RULE_SUMMARY_SAMPLE_PAGES).map((row) => ({
        pageUrl: pageUrlOf(row, auditUrl),
        status: isNotMeasured(row) ? ('not-measured' as const) : row.status,
        message: row.message,
      })),
      ...(contrastPairs.length > 0 && { contrastPairs }),
    };
  });
}

/**
 * Rebuild a finished run as the detail shape every surface renders.
 *
 * @param result - The live audit result
 * @param meta - The audit row this would have been stored as
 */
export function aggregateResult(result: AuditResult, meta: AuditMetaDto): AuditDetail {
  const order = new Map(categoryDefinitions.map((c, index) => [c.id, index]));
  const categoryResults: CategoryResult[] = [...result.categoryResults]
    .sort((a, b) => (order.get(a.categoryId) ?? Infinity) - (order.get(b.categoryId) ?? Infinity))
    .map((category) => ({
      categoryId: category.categoryId,
      score: category.score,
      passCount: category.passCount,
      warnCount: category.warnCount,
      failCount: category.failCount,
      notMeasuredCount: category.notMeasuredCount ?? 0,
      results: aggregateCategory(category, result.url),
    }));

  attachPoints(categoryResults);

  const summaries = categoryResults.flatMap((category) =>
    (category.results as RuleSummary[]).map((rule) => ({ ruleId: rule.ruleId, ruleName: rule.ruleName }))
  );

  return {
    audit: meta,
    result: { ...result, categoryResults },
    ruleMetadata: buildRuleMetadata(summaries),
    categoryWeights: Object.fromEntries(categoryDefinitions.map((c) => [c.id, c.weight])),
  };
}
