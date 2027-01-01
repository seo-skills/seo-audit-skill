/**
 * What the audit detail page says about a run, beyond its findings: why a
 * check took no reading, whether a render would add checks, how much of the
 * site was measured. Pure functions, so the wording is tested once and both
 * surfaces (desktop and web) say the same thing.
 */
import { MOST_PAGES, MOST_TIME, type RunFormOptions } from './run-options.js';
import type { AuditResult, NotMeasuredReason, RuleResult, StoredAuditResult } from '../../src/types.js';
import type { AuditStatus } from '../../src/storage/types.js';
import { coverageLine } from '../../src/reporters/coverage-line.js';
import { isNotMeasured } from '../../src/rules/define-rule.js';
import { CATEGORY_NAMES } from './fixes.js';

/** Each reason's label, and the one thing to do about it */
export const NOT_MEASURED_REASONS: Record<NotMeasuredReason, { label: string; action?: string }> = {
  'not-applicable': { label: 'did not apply' },
  'needs-render': { label: 'needs a browser render', action: 'Run again with "Core Web Vitals and the rendered page" on, or with the option the check names' },
  'not-requested': { label: 'not asked for in this run', action: 'Run again with "Core Web Vitals and the rendered page" on, or with the option the check names' },
  'needs-crawl': { label: 'needs a crawl', action: 'Run again with "Whole site"' },
  'could-not-verify': { label: 'could not verify', action: 'Run again later; the site or a third party did not answer' },
  'not-compared': { label: 'not compared', action: 'Only indexable, self-canonical pages are compared' },
  'probe-failed': { label: 'check failed to run', action: 'Run again with rendering; the page did not answer the check' },
  disabled: { label: 'turned off in config', action: 'Turn it on in seomator.toml' },
  unsupported: { label: 'not supported here', action: 'Run it from the CLI or the web dashboard' },
  'rule-error': { label: 'check failed to run', action: 'Report it: this is a bug in the check, not your site' },
};

/**
 * A reason's label and action. A reason this build does not know, written by
 * a newer one into the same audit history, gets a generic label instead of
 * stopping the audit from opening.
 */
export function reasonInfo(reason: string): { label: string; action?: string } {
  return Object.hasOwn(NOT_MEASURED_REASONS, reason)
    ? NOT_MEASURED_REASONS[reason as NotMeasuredReason]
    : { label: `not measured (${reason})` };
}

/** A not-measured result's reason; old rows without one count as "could not verify" */
export function reasonOf(result: Pick<RuleResult, 'reason'>): NotMeasuredReason {
  return result.reason ?? 'could-not-verify';
}

function allResults(result: AuditResult): RuleResult[] {
  return result.categoryResults.flatMap((category) => category.results);
}

/** Not-measured results grouped by reason, largest group first */
export function notMeasuredByReason(result: AuditResult): Array<{ reason: NotMeasuredReason; label: string; ruleIds: string[] }> {
  const groups = new Map<NotMeasuredReason, Set<string>>();
  for (const rule of allResults(result)) {
    if (!isNotMeasured(rule)) continue;
    const reason = reasonOf(rule);
    if (!groups.has(reason)) groups.set(reason, new Set());
    groups.get(reason)!.add(rule.ruleId);
  }
  return [...groups]
    .map(([reason, ids]) => ({ reason, label: reasonInfo(reason).label, ruleIds: [...ids].sort() }))
    .sort((a, b) => b.ruleIds.length - a.ruleIds.length || a.label.localeCompare(b.label));
}

/** "N checks need a browser render", or null when none do */
export function renderHint(result: AuditResult, browserRender: boolean): string | null {
  // What a rendered run still lacks is a phone's screen; another render brings nothing
  if (result.run?.measureCwv) return null;
  const count = notMeasuredByReason(result).find((group) => group.reason === 'needs-render')?.ruleIds.length ?? 0;
  if (count === 0) return null;
  const checks = `${count} check${count === 1 ? '' : 's'} need${count === 1 ? 's' : ''} a browser render`;
  return browserRender ? `${checks} · Run again with rendering` : `${checks}, which this build cannot do`;
}

/** How the run ended: every page measured, some not, or stopped before its end */
export function completionLabel(result: AuditResult, status: AuditStatus = 'completed'): string {
  if (status === 'interrupted') return 'Interrupted';
  if (status === 'running') return 'Still running';
  if (result.completionState === 'completed-with-gaps') return 'Completed with gaps';
  const coverage = result.coverage;
  const gaps = (coverage?.rateLimited ?? 0) + (coverage?.failed ?? 0) + (coverage?.notFetched ?? 0);
  return gaps > 0 ? 'Completed with gaps' : 'Completed';
}

/** The coverage line: pages a crawl missed, redirect loops, URLs robots.txt kept out, an unreadable robots.txt */
export function coverageText(result: StoredAuditResult): string | null {
  return coverageLine(result);
}

/**
 * How the run ended, in a sentence or two for a person: what cut it short and
 * what it missed. The full account is in the report's Site section.
 */
export function runSummary(result: AuditResult, status: AuditStatus = 'completed'): string {
  const coverage = result.coverage;
  const crawl = result.extras?.['crawl'] as { stoppedByDeadline?: boolean; stoppedByMemory?: boolean } | undefined;
  const n = (value: number) => value.toLocaleString('en-US');
  const said = [`${completionLabel(result, status)}.`];
  if (coverage?.pageLimit) said.push(`Stopped at the ${n(coverage.pageLimit.limit)}-page limit, with ${n(coverage.pageLimit.notCrawled)} more found.`);
  if (crawl?.stoppedByDeadline) said.push('Stopped at its time limit.');
  if (crawl?.stoppedByMemory) said.push('Stopped near the memory limit.');
  if (coverage?.attempted && coverage.measured !== undefined && coverage.measured < coverage.attempted) {
    said.push(`${n(coverage.measured)} of ${n(coverage.attempted)} pages measured.`);
  }
  if (coverage?.notRendered) said.push(`${n(coverage.notRendered)} ${coverage.notRendered === 1 ? 'page' : 'pages'} not rendered.`);
  if (coverage?.robotsTxtProblem) said.push('robots.txt could not be read.');
  if (coverage?.sitemapProblems?.length) said.push(coverage.sitemapProblems.length === 1 ? 'A sitemap could not be read.' : `${n(coverage.sitemapProblems.length)} sitemaps could not be read.`);
  if (coverage?.shellPages) said.push(`${n(coverage.shellPages)} ${coverage.shellPages === 1 ? 'page is' : 'pages are'} filled by a script and not read: run again with rendering.`);
  return said.join(' ');
}

/** Advisory findings: reported, not counted in the score yet */
export const ADVISORY_CHIP = 'Advisory · not counted in the score yet';

/** Advisory for good: a note that never joins the score */
export const INFORMATIONAL_CHIP = 'Advisory · a note, never counted in the score';

/** Counts the page's chip and stats show for advisory results */
export function advisoryCount(result: AuditResult): number {
  return allResults(result).filter((rule) => rule.advisory && !isNotMeasured(rule)).length;
}

/** The way back to the form with an audit's settings. The dots say that nothing starts yet, unlike "Run again now" under the form. */
export const RUN_AGAIN = 'Run again…';
export const RUN_AGAIN_HINT = "Opens the form with this audit's settings; nothing starts until you run it";

/**
 * The run page link for "Run again", carrying the stored run options. What the
 * run left off is written as 0, so a choice the form remembers from another
 * run does not come back on. An audit stored without its options (before
 * 3.4.0) says only whether it was one page or more. With the audit's
 * id the form can say which of its project settings a run now would not apply.
 */
export function rerunHref(startUrl: string, result: Pick<AuditResult, 'run'> & Partial<Pick<AuditResult, 'crawledPages'>>, render = false, auditId?: string): string {
  const params = new URLSearchParams({ url: startUrl, ...(auditId && { again: auditId }) });
  const { run } = result;
  if (render) params.set('render', '1');
  if (!run) {
    // One page then is one page now, whatever the form starts with
    if (result.crawledPages) params.set('crawl', result.crawledPages > 1 ? '1' : '0');
    return `/run?${params.toString()}`;
  }
  if (!render) params.set('render', run.measureCwv ? '1' : '0');
  if (run.measureCwv) {
    if (run.mobile) params.set('mobile', '1');
    if (run.simulateInteraction) params.set('interaction', '1');
  }
  params.set('crawl', run.crawl ? '1' : '0');
  if (run.crawl) {
    if (run.maxPages) params.set('maxPages', String(run.maxPages));
    if (run.concurrency) params.set('concurrency', String(run.concurrency));
    if (run.includeSubdomains) params.set('subdomains', '1');
    if (run.hosts?.length) params.set('hosts', run.hosts.join(','));
    if (run.excludeHosts?.length) params.set('excludeHosts', run.excludeHosts.join(','));
    if (run.maxPagesPerHost) params.set('maxPagesPerHost', String(run.maxPagesPerHost));
    if (run.checkSitemapUrls === false) params.set('sitemapChecks', '0');
    // Checks turned off turn this off too: then it says nothing of its own
    else if (run.crawlSitemapUrls === false) params.set('sitemapPages', '0');
    if (run.phoneLayout) params.set('phoneLayout', '1');
    // Written off as well as on; an audit from before they were recorded says nothing of them
    if (run.ignoreCrawlDelay !== undefined) params.set('ignoreCrawlDelay', run.ignoreCrawlDelay ? '1' : '0');
    // 0 is the form's own limit: it starts no crawl without one
    if (run.maxDuration !== undefined) params.set('maxDuration', String(Math.round(run.maxDuration ?? 0)));
  }
  if (run.categories?.length) params.set('categories', run.categories.join(','));
  if (run.staging) params.set('staging', '1');
  if (run.refresh !== undefined) params.set('refresh', run.refresh ? '1' : '0');
  if (run.timeout) params.set('timeout', String(Math.round(run.timeout / 1000)));
  return `/run?${params.toString()}`;
}

/**
 * The way on from a crawl its page limit stopped: the form with the same
 * options and the largest limit it takes. Null when no page was left out, or
 * when nothing crawls more.
 */
export function crawlMore(startUrl: string, result: Pick<AuditResult, 'run' | 'coverage'>, auditId?: string): { text: string; href: string } | null {
  const limit = result.coverage?.pageLimit?.limit;
  if (limit === undefined || limit >= MOST_PAGES) return null;
  const run = { ...result.run, crawl: true, maxPages: MOST_PAGES } as AuditResult['run'];
  return { text: `Crawl up to ${MOST_PAGES.toLocaleString('en-US')} pages`, href: rerunHref(startUrl, { run }, false, auditId) };
}

/** What {@link rerunHref} carried, as the form's own options; empty for a plain link to the form */
export function rerunOptions(params: URLSearchParams): Partial<RunFormOptions> {
  const on = (name: string) => params.get(name) === '1';
  const list = (name: string) => (params.get(name) ?? '').split(',').filter(Boolean);
  // A number the form's own field would take, or none
  const number = (name: string, max: number) => {
    const value = Number(params.get(name));
    return Number.isInteger(value) && value > 0 ? Math.min(value, max) : null;
  };
  const maxPages = number('maxPages', MOST_PAGES);
  const concurrency = number('concurrency', 20);
  const timeout = number('timeout', 120);
  return {
    ...(params.has('render') && { measureCwv: on('render') }),
    ...(maxPages !== null && { maxPages }),
    ...(concurrency !== null && { concurrency }),
    ...(timeout !== null && { timeout }),
    ...(params.has('refresh') && { refresh: on('refresh') }),
    ...(params.has('crawl') && {
      crawl: on('crawl'),
      mobile: on('mobile'),
      simulateInteraction: on('interaction'),
      // One that is no category of this build could not be seen in the form, and would be refused
      categories: list('categories').filter((id) => Object.hasOwn(CATEGORY_NAMES, id)),
      staging: on('staging'),
    }),
    ...(on('crawl') && {
      includeSubdomains: on('subdomains'),
      hosts: list('hosts'),
      excludeHosts: list('excludeHosts'),
      maxPagesPerHost: number('maxPagesPerHost', MOST_PAGES) ?? 0,
      checkSitemapUrls: params.get('sitemapChecks') !== '0',
      crawlSitemapUrls: params.get('sitemapPages') !== '0',
      phoneLayout: on('phoneLayout'),
      ...(params.has('ignoreCrawlDelay') && { ignoreCrawlDelay: on('ignoreCrawlDelay') }),
      ...(params.has('maxDuration') && { maxDuration: number('maxDuration', MOST_TIME) ?? 0 }),
    }),
  };
}
