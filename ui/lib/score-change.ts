/** How a score moved since the audit before, and the runs of a trend that one scoring model scored */

import type { AuditSummaryDto, ScoreTrendPointDto, StoredComparison } from '../../electron/shared/ipc-types.js';
import { scoringModelChanges } from '../../src/storage/audits-db/scoring-model.js';
import type { ChartChange } from '../components/charts/index.js';

/**
 * @param unlike - Why the two scores are not alike, "the scoring model changed": the number stands, without a colour
 */
export function scoreChange(by: number | null, unlike: string | null = null): ChartChange | null {
  if (by === null) return null;
  const points = `${Math.abs(by)} ${Math.abs(by) === 1 ? 'point' : 'points'}`;
  const words = by === 0 ? 'no change' : `${points} ${by > 0 ? 'more' : 'fewer'} than before`;
  return {
    short: by === 0 ? '0' : `${by > 0 ? '▲' : '▼'}${Math.abs(by)}`,
    words: unlike ? `${words}, but ${unlike}` : words,
    color: by === 0 || unlike ? 'var(--color-text-muted)' : by > 0 ? 'var(--color-pass)' : 'var(--color-fail)',
  };
}

export const MODEL_CHANGED = 'the scoring model changed';
export const NOTHING_FIXED = 'nothing was fixed: pages with the issues now answer with an error, redirect or show no page';
export const COVERAGE_DIFFERS = 'one of the two crawls read less than half as many pages as the other';

/** Why the change of an audit is not the site's alone; null when it is, or when there is none */
export function unlikeWhy({ change, scoringModelChanged, coverageDiffers }: Pick<AuditSummaryDto, 'change' | 'scoringModelChanged' | 'coverageDiffers'>): string | null {
  if (change === null) return null;
  return [scoringModelChanged && MODEL_CHANGED, coverageDiffers && COVERAGE_DIFFERS].filter(Boolean).join(', and ') || null;
}

/** The same of the two audits of a comparison, which can be any two */
export function pairUnlikeWhy({ scoringModelChanged, comparable, notices }: Pick<StoredComparison, 'scoringModelChanged' | 'comparable' | 'notices'>): string | null {
  const why = [scoringModelChanged && MODEL_CHANGED, notices.some(({ code }) => code === 'different-coverage') && COVERAGE_DIFFERS].filter(Boolean).join(', and ');
  return why || (comparable ? null : 'the two audits were not measured the same way');
}

/** The indexes of a trend a line may join: it breaks where the scoring model changed */
export function modelRuns(points: readonly ScoreTrendPointDto[]): number[][] {
  const breaks = new Set(scoringModelChanges(points).map(({ index }) => index));
  const runs: number[][] = [];
  points.forEach((_, index) => (index === 0 || breaks.has(index) ? runs.push([index]) : runs.at(-1)!.push(index)));
  return runs;
}

const LOW = 60;
/** Where the small score lines start: 60, or the ten under the lowest score when there is a lower one. One for a whole table. */
export function trendLow(trends: ReadonlyArray<readonly ScoreTrendPointDto[]>): number {
  return Math.min(LOW, ...trends.flat().map(({ score }) => Math.floor(score / 10) * 10));
}
