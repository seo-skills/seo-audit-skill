import type { AuditCoverage, AuditResult } from '../types.js';

/**
 * "Measured 4 of 5 pages · 1 rate-limited", or null when a run has nothing to
 * say about its coverage. One wording for every report, so the console, the
 * markdown and the agent report never disagree about coverage.
 *
 * Loops, URLs robots.txt kept out, other linked forms of a page checked and a
 * robots.txt that could not be read are said even when every page was
 * measured: each changes what the score covers.
 */
export function coverageLine(result: AuditResult): string | null {
  const coverage = result.coverage;
  if (!coverage) return null;
  const parts: string[] = [];
  if (coverage.attempted && coverage.measured !== undefined && coverage.measured < coverage.attempted) {
    parts.push(`Measured ${coverage.measured} of ${coverage.attempted} pages`);
    if (coverage.rateLimited) parts.push(`${coverage.rateLimited} rate-limited`);
    if (coverage.failed) parts.push(`${coverage.failed} failed to load`);
    if (coverage.notFetched) parts.push(`${coverage.notFetched} not fetched`);
  }
  if (coverage.loops) parts.push(`Redirect loops: ${coverage.loops}`);
  if (coverage.robotsBlocked) {
    parts.push(`Robots.txt: ${coverage.robotsBlocked} linked ${coverage.robotsBlocked === 1 ? 'URL' : 'URLs'} not crawled`);
  }
  if (coverage.formChecksEligible) parts.push(`Link forms: checked ${coverage.formChecks ?? 0} of ${coverage.formChecksEligible}`);
  if (coverage.robotsTxtProblem) parts.push(robotsProblemClause(coverage.robotsTxtProblem, Boolean(coverage.attempted)));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** "robots.txt returned 503: crawled as if absent; robots checks not measured" */
function robotsProblemClause(problem: NonNullable<AuditCoverage['robotsTxtProblem']>, crawled: boolean): string {
  const what = /^HTTP \d+$/.test(problem.problem)
    ? `returned ${problem.problem.slice(5)}`
    : problem.problem === 'timed out'
      ? 'timed out'
      : 'could not be reached';
  return `robots.txt ${what}: ${crawled ? 'crawled as if absent; ' : ''}robots checks not measured`;
}
