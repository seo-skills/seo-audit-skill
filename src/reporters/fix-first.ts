/**
 * "What do I fix first": the checks of one audit by the score points each gives
 * back, in the order of the dashboard's queue. The issue lists of the reports
 * keep their own order, failures before warnings, so without this list a
 * warning worth more than every failure is read last or not at all.
 *
 * The points are those of `rules/points.ts` and the order is `byFixOrder`,
 * both the dashboard's own, so the numbers can never differ between the two.
 */
import { hasScore, type AuditResult, type FixFirst, type FixFirstEntry, type StoredAuditResult } from '../types.js';
import type { RuleSummary } from '../dashboard/contract.js';
import { pointsByRule } from '../rules/points.js';
import { rulePriority } from '../rules/priority.js';
import { isSummaryRow, measuredPages, ruleTallies } from '../scoring/rule-tally.js';
import { crawlBlockers } from './crawl-blockers.js';
import { byFixOrder, type RankedFix } from './fix-brief.js';
import { fixForAudit } from './fix-kinds.js';
import { getFixSuggestion } from './fix-suggestions.js';

/** How many a report names; the HTML report opens with as many */
export const FIX_FIRST_LIMIT = 10;

/** Said beside the points while a page-level cap holds the score: no fix below it moves the number */
export const CAPPED_POINTS = 'The score is capped. Lift the cap first: until then no other fix moves the score, and these points are of the score without the cap.';

interface Candidate extends RankedFix {
  entry: Omit<FixFirstEntry, 'fix'>;
}

/** The checks that failed or warned and count toward the score, one per rule, from a live or a stored result */
function candidates(result: AuditResult): Candidate[] {
  const points = pointsByRule(result.categoryResults);
  return result.categoryResults.flatMap((category) => {
    const { categoryId } = category;
    const rows: Array<Omit<Candidate, 'points' | 'entry'> & { status: string; pages: number; measured: number; advisory: boolean }> =
      !category.rules && category.results.some(isSummaryRow)
        ? (category.results as RuleSummary[]).map((row) => ({
            ruleId: row.ruleId,
            status: row.status,
            pages: row.affectedPages,
            measured: row.measuredPages,
            advisory: row.advisory ?? false,
            priority: row.priority ?? 0,
            override: row.overridden?.priority,
          }))
        : ruleTallies(category).map((tally) => {
            const status = tally.failed > 0 ? 'fail' : tally.warned > 0 ? 'warn' : 'pass';
            const pages = tally.failed + tally.warned;
            const measured = measuredPages(tally);
            const override = tally.overridden?.priority;
            return {
              ruleId: tally.ruleId,
              status,
              pages,
              measured,
              advisory: tally.advisory ?? false,
              priority: rulePriority({ ruleId: tally.ruleId, categoryId, status, affectedPages: pages, failedPages: tally.failed, measuredPages: measured, ...(override && { override }) }),
              override,
            };
          });
    return rows.flatMap(({ ruleId, status, pages, measured, advisory, priority, override }) => {
      if (advisory || (status !== 'fail' && status !== 'warn')) return [];
      const worth = points.get(ruleId) ?? 0;
      return { ruleId, points: worth, priority, override, entry: { ruleId, categoryId, status, points: worth, pages, measuredPages: measured } };
    });
  });
}

/** The first fixes of an audit, most points first */
export function fixFirst(result: AuditResult, limit = FIX_FIRST_LIMIT): FixFirst {
  const all = candidates(result);
  // What the config hides is no fix to name, and is still missing from the score
  const queue = all.filter(({ override }) => override !== 'ignore').sort(byFixOrder);
  const fixOf = ({ categoryId, ruleId }: Candidate['entry']) =>
    fixForAudit(result.categoryResults.filter((one) => one.categoryId === categoryId).flatMap(({ results }) => results.filter((one) => one.ruleId === ruleId))) ?? getFixSuggestion(ruleId);
  return {
    total: queue.length,
    missingPoints: all.reduce((sum, { points }) => sum + points, 0),
    ...(result.scoreCap && { note: CAPPED_POINTS }),
    fixes: queue.slice(0, limit).map(({ entry }) => ({ ...entry, fix: fixOf(entry) })),
  };
}

/** The result as the JSON reports write it: with what blocks crawling and this list, before the long parts. An audit that read no page has no list, which is not an empty one */
export function withFixFirst<T extends StoredAuditResult>(result: T): T {
  if (!hasScore(result)) return result;
  const { categoryResults, ...head } = result;
  const blockers = crawlBlockers(result);
  return { ...head, ...(blockers.length > 0 && { crawlBlockers: blockers }), fixFirst: fixFirst(result), categoryResults } as T;
}

/** Points as a number to read: two decimals, and never 0 for a fix that is worth something */
export function roundPoints(points: number): number {
  return points >= 0.01 ? Math.round(points * 100) / 100 : Number(points.toPrecision(1));
}
