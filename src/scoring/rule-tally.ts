/**
 * How often each rule passed, warned, failed and took no reading.
 *
 * An audit lists a result for every page a check failed, warned or could not
 * be measured on. A check that passed is only counted: on a 450-page site the
 * passes were 136,000 of 190,000 results and most of a 79 MB report, and none
 * of them says anything the count does not. Every total, score and "3 of 40
 * pages" is therefore read from the counts, through {@link ruleTallies}.
 */
import type { AuditResult, CategoryResult, RuleResult, RuleTally } from '../types.js';
import type { RuleSummary } from '../dashboard/contract.js';
import { isNotMeasured } from '../rules/define-rule.js';
import { ERROR_PAGE_RULES } from '../pages/error-pages.js';
import { REDIRECT_RULES } from '../pages/redirect-pages.js';

/** The page a result is about */
export function pageUrlOf(result: Pick<RuleResult, 'details'>, fallback = ''): string {
  return typeof result.details?.['pageUrl'] === 'string' ? result.details['pageUrl'] : fallback;
}

/** Said of a page known to pass from the counts; the rule's own words are kept for {@link PASS_SAMPLES} pages */
export const PASSED_MESSAGE = 'Passed';

/** Passing pages whose own message is kept per rule: as many as a rule's summary shows */
export const PASS_SAMPLES = 5;

/** An empty count for one rule */
export function emptyTally(ruleId: string): RuleTally {
  return { ruleId, weight: 0, passed: 0, warned: 0, failed: 0, notMeasured: 0 };
}

/** Count one result into its rule's tally */
export function countResult(tally: RuleTally, result: RuleResult): void {
  if (result.advisory) tally.advisory = true;
  if (result.overridden) tally.overridden = result.overridden;
  if (isNotMeasured(result)) {
    tally.notMeasured++;
    return;
  }
  tally.weight = result.weight ?? 1;
  if (result.status === 'fail') tally.failed++;
  else if (result.status === 'warn') tally.warned++;
  else tally.passed++;
}

/** What a passing result leaves behind for its rule: the first page's message */
export function passSampleOf(result: RuleResult): NonNullable<RuleTally['passSample']> {
  return {
    pageUrl: pageUrlOf(result),
    message: result.message,
    ...(result.details && { details: result.details }),
  };
}

/** Put the first pages a rule passed on, in page order, on its counts */
export function setPassSamples(tally: RuleTally, samples: ReadonlyArray<NonNullable<RuleTally['passSample']>>): void {
  const [first, ...others] = samples;
  if (first) tally.passSample = first;
  if (others.length > 0) tally.otherPasses = others.map(({ pageUrl, message }) => ({ pageUrl, message }));
}

/** Count results rule by rule, in the order the rules first appear */
export function tallyResults(results: Iterable<RuleResult>): RuleTally[] {
  const byRule = new Map<string, RuleTally>();
  const passes = new Map<string, Array<NonNullable<RuleTally['passSample']>>>();
  for (const result of results) {
    let tally = byRule.get(result.ruleId);
    if (!tally) byRule.set(result.ruleId, (tally = emptyTally(result.ruleId)));
    countResult(tally, result);
    if (isListed(result)) continue;
    const kept = passes.get(result.ruleId) ?? [];
    if (kept.length < PASS_SAMPLES) passes.set(result.ruleId, [...kept, passSampleOf(result)]);
  }
  for (const [ruleId, samples] of passes) setPassSamples(byRule.get(ruleId)!, samples);
  return [...byRule.values()];
}

/**
 * A category's counts per rule: the ones it carries, or, for a result from
 * before schema 10 (whose `results` lists the passes), counted from it.
 */
export function ruleTallies(category: Pick<CategoryResult, 'rules' | 'results'>): RuleTally[] {
  return category.rules ?? tallyResults(category.results);
}

/** Pages a rule took a reading on */
export function measuredPages(tally: Pick<RuleTally, 'passed' | 'warned' | 'failed'>): number {
  return tally.passed + tally.warned + tally.failed;
}

/** Pages a rule ran on, measured or not */
export function pagesRun(tally: RuleTally): number {
  return measuredPages(tally) + tally.notMeasured;
}

/** Whether a result is listed page by page: everything but a pass */
export function isListed(result: RuleResult): boolean {
  return isNotMeasured(result) || result.status !== 'pass';
}

/**
 * Whether `categories` holds one summary row per rule (a stored audit)
 * rather than results per page.
 */
export function isSummaryRow(result: RuleResult): boolean {
  return (result as { measuredPages?: unknown }).measuredPages !== undefined;
}

/** Results from advisory rules that took a reading: in none of a category's other counts */
export function advisoryReadings(category: CategoryResult): number {
  if (category.advisoryCount !== undefined) return category.advisoryCount;
  if (category.rules) return category.rules.reduce((n, rule) => n + (rule.advisory ? measuredPages(rule) : 0), 0);
  // A stored audit's row speaks for every page its rule was measured on
  return category.results.reduce(
    (n, row) => n + (row.advisory && !isNotMeasured(row) ? ((row as { measuredPages?: number }).measuredPages ?? 1) : 0),
    0
  );
}

/**
 * What advisory rules found, by page: in none of the warning and failure
 * totals, but in every list of findings, so a report prints both.
 */
export function advisoryFindings(categories: ReadonlyArray<Pick<CategoryResult, 'rules' | 'results'>>): { failed: number; warned: number } {
  const found = { failed: 0, warned: 0 };
  for (const category of categories) {
    // A stored audit's row speaks for every page of its rule, and its status is the worst of them
    const rows = category.rules ? [] : category.results.filter(isSummaryRow);
    for (const row of rows as Array<RuleResult & Partial<RuleSummary>>) {
      if (!row.advisory || isNotMeasured(row)) continue;
      const failed = row.failedPages ?? (row.status === 'fail' ? (row.affectedPages ?? 0) : 0);
      found.failed += failed;
      found.warned += row.warnedPages ?? (row.affectedPages ?? 0) - failed;
    }
    for (const rule of ruleTallies(rows.length > 0 ? { results: category.results.filter((row) => !isSummaryRow(row)) } : category)) {
      if (!rule.advisory) continue;
      found.failed += rule.failed;
      found.warned += rule.warned;
    }
  }
  return found;
}

/** `4 advisory, not scored`, or nothing: said beside a count of listed findings, which has them, or of scored ones, which does not */
export function advisoryPart(listed: ReadonlyArray<{ advisory?: boolean }>): string {
  const n = listed.filter((finding) => finding.advisory).length;
  return n > 0 ? `${n} advisory, not scored` : '';
}

/**
 * The pages one result speaks for: its own, or, for a stored audit's row, all
 * the rule's pages with that outcome, of which a handful are named.
 */
export function pagesOfResult(result: RuleResult, ownPage: string | null): { urls: string[]; count: number } {
  const row = result as Partial<RuleSummary>;
  if (row.measuredPages === undefined || !row.samplePages) return { urls: ownPage ? [ownPage] : [], count: 1 };
  const status = isNotMeasured(result) ? 'not-measured' : result.status;
  const problem = status === 'fail' || status === 'warn';
  const named = row.samplePages.filter((page) =>
    problem ? page.status === 'fail' || page.status === 'warn' : page.status === status
  );
  const count = status === 'not-measured' ? row.totalPages : problem ? row.affectedPages : row.measuredPages;
  const urls = named.map((page) => page.pageUrl).filter((url) => url.startsWith('http'));
  return { urls: urls.length > 0 || !ownPage ? urls : [ownPage], count: count ?? 1 };
}

/**
 * The pages each rule passed on, worked out from what is listed: a page that
 * was scored and has no result for the rule passed it.
 *
 * A page counts as scored when it has results from more than one rule; every
 * scored page has (`needs-render` alone gives it dozens), and a URL that
 * redirects in a loop has one. When the pages found do not add up to the
 * rule's count, only the page it is known to have passed on is given.
 */
export function passedPages(result: Pick<AuditResult, 'categoryResults' | 'coverage' | 'url'>): (rule: RuleTally) => string[] {
  const rulesOn = new Map<string, number>();
  const listed = new Map<string, Set<string>>();
  for (const category of result.categoryResults) {
    for (const row of category.results) {
      const page = pageUrlOf(row, result.url);
      rulesOn.set(page, (rulesOn.get(page) ?? 0) + 1);
      let pages = listed.get(row.ruleId);
      if (!pages) listed.set(row.ruleId, (pages = new Set()));
      pages.add(page);
    }
  }
  const scored = (result.coverage?.pages ?? []).filter((page) => (rulesOn.get(page) ?? 0) > 1);
  const scoredPages = new Set(scored);
  const errors = new Set(result.coverage?.errorPages);
  const redirects = new Set(result.coverage?.redirectedPages);
  return (rule) => {
    if (rule.passed === 0) return [];
    const elsewhere = listed.get(rule.ruleId);
    const readsErrors = ERROR_PAGE_RULES.has(rule.ruleId);
    const ranOn = redirects.size === 0 ? scored : (result.coverage?.pages ?? []).filter((page) => (redirects.has(page) ? REDIRECT_RULES.has(rule.ruleId) : scoredPages.has(page)));
    const pages = ranOn.filter((page) => !elsewhere?.has(page) && (readsErrors || !errors.has(page)));
    if (pages.length === rule.passed) return pages;
    return rule.passSample?.pageUrl ? [rule.passSample.pageUrl] : [];
  };
}
