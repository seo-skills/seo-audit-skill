import type { CategoryResult } from '../types.js';

/**
 * Whether a category has a score at all.
 *
 * `score` is 0 both for a category that failed everything and for one whose
 * every check took no reading. Only the counts tell them apart, and the second
 * is left out of the overall score and shown without a number.
 *
 * Free of engine imports, because the dashboard reads it too.
 */
export function hasCategoryScore(category: Pick<CategoryResult, 'passCount' | 'warnCount' | 'failCount'>): boolean {
  return category.passCount + category.warnCount + category.failCount > 0;
}
