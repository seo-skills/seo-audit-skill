import type { AuditCoverage, AuditResult } from '../types.js';
import { MAX_SITEMAP_CHECKS } from '../crawler/sitemap-checks.js';

/**
 * "Measured 4 of 5 pages · 1 rate-limited", or null when a run has nothing to
 * say about its coverage. One wording for every report, so the console, the
 * markdown and the agent report never disagree about coverage.
 *
 * Loops, redirects off the host, URLs robots.txt kept out, other linked forms of a page checked,
 * sitemap URLs checked and a robots.txt that could not be read are said even
 * when every page was measured: each changes what the score covers.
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
  if (coverage.offHost) {
    parts.push(`Off-site redirects: ${coverage.offHost} linked ${coverage.offHost === 1 ? 'URL' : 'URLs'} not scored`);
  }
  if (coverage.robotsBlocked) {
    parts.push(`Robots.txt: ${coverage.robotsBlocked} linked ${coverage.robotsBlocked === 1 ? 'URL' : 'URLs'} not crawled`);
  }
  if (coverage.formChecksEligible) parts.push(`Link forms: checked ${coverage.formChecks ?? 0} of ${coverage.formChecksEligible}`);
  if (coverage.sitemapEligible) parts.push(sitemapClause(coverage));
  if (coverage.robotsTxtProblem) parts.push(robotsProblemClause(coverage.robotsTxtProblem, Boolean(coverage.attempted)));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * "Sitemap: checked 10 of 2,340 URLs the crawl did not reach (limit:
 * max_pages)"; the limit is named only when it left URLs out, and URLs the
 * time limit left unchecked are counted, as are those skipped because the
 * crawl had given up on their host (the planned checks the two leave over)
 */
function sitemapClause(coverage: AuditCoverage): string {
  const eligible = coverage.sitemapEligible ?? 0;
  const cap = coverage.sitemapCap ?? eligible;
  const notChecked = coverage.sitemapNotChecked ?? 0;
  const givenUp = Math.min(eligible, cap) - (coverage.sitemapChecked ?? 0) - notChecked;
  const notes: string[] = [];
  if (eligible > cap) notes.push(`limit: ${cap >= MAX_SITEMAP_CHECKS ? MAX_SITEMAP_CHECKS : 'max_pages'}`);
  if (notChecked) notes.push(`${count(notChecked)} not checked before the time limit`);
  if (givenUp > 0) notes.push(`${count(givenUp)} on a host the crawl gave up on`);
  const tail = notes.length > 0 ? ` (${notes.join('; ')})` : '';
  return `Sitemap: checked ${count(coverage.sitemapChecked ?? 0)} of ${count(eligible)} ${eligible === 1 ? 'URL' : 'URLs'} the crawl did not reach${tail}`;
}

function count(n: number): string {
  return n.toLocaleString('en-US');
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
