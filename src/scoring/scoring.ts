import type {
  RuleResult,
  CategoryResult,
  CategoryDefinition,
  AuditResult,
  PageSnapshot,
  AuditRunOptions,
  AuditCoverage,
  RuleTally,
} from '../types.js';
import { AUDIT_SCHEMA_VERSION } from '../types.js';
import { countsTowardScore, isNotMeasured } from '../rules/define-rule.js';
import { isListed, tallyResults } from './rule-tally.js';
import { hasCategoryScore } from './category-score.js';

/**
 * Score values for each rule status
 */
const STATUS_SCORES = {
  pass: 100,
  warn: 50,
  fail: 0,
  'not-measured': 50,
} as const;

/**
 * Calculate the weighted average score for a category based on rule results.
 *
 * Each result contributes its status score (pass=100, warn=50, fail=0) weighted
 * by the declared weight of the rule that produced it, so a weight-25 rule like
 * `security-https` moves the category 25x more than a weight-1 rule.
 *
 * Results without a weight (hand-built, or from an older stored audit) count as
 * weight 1 rather than being dropped.
 *
 * @param results - Array of rule results
 * @returns Score from 0-100
 */
export function calculateCategoryScore(results: RuleResult[]): number {
  if (results.length === 0) {
    return 0;
  }

  let totalScore = 0;
  let totalWeight = 0;

  for (const result of results) {
    // Advisory results are reported but not scored yet; they carry their
    // future weight, so skipping them here is what keeps them out.
    if (result.advisory) continue;
    // Weight 0 makes the contribution zero either way, so the score of an
    // unmeasured result never reaches the average. Mapped explicitly so the
    // record stays exhaustive over RuleStatus.
    const statusScore = STATUS_SCORES[result.status];
    const weight = result.weight ?? 1;
    totalScore += statusScore * weight;
    totalWeight += weight;
  }

  if (totalWeight === 0) {
    return 0;
  }

  // Return weighted average, rounded to nearest integer
  return Math.round(totalScore / totalWeight);
}

/**
 * Which scoring model produced a score.
 *
 * Bumped whenever rule weights or the score arithmetic change, because two
 * scores are only comparable if the same model produced them. Recorded on the
 * run and treated as material by `storage/audits-db/run-profile.ts`, so
 * `compare --fail-on-regression` reports a model change instead of failing a
 * build over a site that did not change.
 *
 * 1 — through 4.1.0.
 * 2 — 5.0.0. The five `core` presence checks (title, description, h1,
 *     viewport, canonical) were raised from weight 1, the bottom of a scale
 *     running to 25, where a page missing a title lost one weight-point while
 *     ten canonical edge cases passed vacuously at 6-8. A blank document
 *     scored 84/100.
 * 3 — 6.0.0. Page-level score caps (`score-caps.ts`). The category average
 *     cannot say "nothing else matters": a noindex page scored 94 and a
 *     one-word page 85, held up by server checks that read the same on every
 *     page.
 * 4 — a crawl is capped when its start page cannot be indexed. A site that
 *     was noindex on every page crawled to 92, and one behind `Disallow: /`
 *     to 93, while a single-page audit of either scored 20.
 * 5 — 8.0.0. Rules that gave wrong answers were fixed: soft-404 needs an
 *     error-shaped title, H1 or text on a thin page, so long articles about
 *     errors no longer fail it.
 * 6 — rules that flagged correct pages were fixed (integrity hashes only on
 *     version-pinned CDN files, max-snippet:-1, /home/ routes, sponsored and
 *     ugc links, local hosts, image-link alt text, relative canonicals,
 *     input button values, doc-* roles, HEAD-refusing servers, broken
 *     redirects only where a redirect happened); a canonicalized page and a
 *     header/HTML canonical mismatch became advisory notes; findings that two
 *     rules scored are scored once; <head> is read as a browser builds it and
 *     share tags count only there; perf-http2 is not measured without a
 *     render.
 * 7 — a crawl follows its start URL to the www. or https form it lands on
 *     and reads that origin's robots.txt, once per run; a page is judged
 *     under the URL that served it (canonical, hreflang, og:url, protocol,
 *     host and origin checks) and resolves its HTML against <base href>;
 *     a redirect loop is scored on the looping URL alone instead of ending
 *     the crawl; canonical, hreflang and sitemap targets are judged against
 *     robots.txt as Googlebot reads it, and not measured when robots.txt
 *     could not be read; the URL checks read hrefs as the site wrote them;
 *     a crawl requests the form a page linked and checks the other forms,
 *     checks the sitemap URLs it did not reach (crawl-sitemap-non-200,
 *     crawl-noindex-in-sitemap read them), and crawls hreflang and
 *     rel=next/prev targets.
 * 8 — with a render, perf-lcp-hints and perf-lazy-above-fold judge the LCP
 *     element the page reported instead of guessing it from the markup; with
 *     a phone render (--mobile, single page), mobile-font-size,
 *     mobile-horizontal-scroll and a11y-touch-targets measure the page as a
 *     phone displays it. Runs without a render score as in 7.
 * 9 — with a render, perf-http2 judges the protocol the site's own static
 *     files arrived over; perf-minify-css and perf-minify-js judge external
 *     files from their text; perf-asset-compression sizes files by what the
 *     browser decoded; perf-asset-cache-policy reads Expires. Runs without a
 *     render score as in 8.
 * 10 — thresholds and severities follow public sources: title and
 *     description length, inline script and style size,
 *     X-Content-Type-Options, X-Frame-Options and target=_blank links are
 *     advisory; time to first byte uses web.dev's 800/1800 ms once (the
 *     render's reading when there is one, cwv-ttfb at weight 7); HSTS is not
 *     measured on HTTP pages; onclick anchors with a crawlable href pass; an
 *     instant meta refresh or Refresh header warns and a delayed one fails;
 *     a page with no Open Graph tags gets one finding; perf-css-file-size
 *     counts external stylesheets only. With a render, static files need a
 *     30-day cache lifetime unless they opt out, and 16 accessibility rules
 *     score axe-core's verdict.
 * 11 — a crawl no longer scores a linked page that redirects off the
 *     crawled host: it is recorded as a redirect, and the site graph keeps
 *     its first hop's 3xx instead of the other site's page.
 *     security-ssl-expiry and security-ssl-protocol score the host's real
 *     certificate and TLS version instead of its HSTS header; a
 *     page served without HTTPS is charged by security-https alone. A URL that
 *     only redirects is no longer compared with the page it leads to: the
 *     duplicate, title-pattern, thin-vs-site and inbound-link rules judge that
 *     page once, and a crawl runs every other rule once on it too: on the
 *     URL that redirects, only the rules about the redirect.
 *     An error page of a crawl is judged by its answer alone, a lazy-loaded
 *     image by its real file, and a page is read in the encoding it is
 *     written in. An uppercase path is charged by url-uppercase alone; the
 *     schema rules judge microdata and RDFa where the page has no such
 *     JSON-LD; external links that gave no answer are not measured, and
 *     neither are script files no render read (perf-source-maps). A category
 *     in which nothing could be measured is left out of the overall score; it
 *     was averaged in as 0. A <header> or <footer> inside <main> is no
 *     landmark of the page, and a crawl compares /de/a with /a for hreflang.
 *     With a render, a crawl fails a file of the site's own that is missing
 *     on most of its pages, and perf-asset-cache-policy judges files named by
 *     a content hash although they are sent with no-cache or must-revalidate.
 *     A share image that does not load is scored, and a broken internal link
 *     weighs 15, as a broken image does, instead of 1.
 *     Files only the CDN adds, and a lazy avatar that is not the LCP element,
 *     are not measured; duplicate IDs that read as the same description warn.
 *     Otherwise
 *     single pages score as in 10.
 * 12 — the rules of every category corrected after a check on more than a
 *     hundred sites they had not been tuned on: what they reported wrongly is
 *     no longer charged, and a few check more than they did. eeat-disclaimers
 *     is advisory. The changes are listed by rule in the changelog of 9.1.0.
 */
export const SCORING_VERSION = 12;

/**
 * Calculate the overall audit score from category results
 * Uses weighted category average based on category definition weights
 * @param categoryResults - Array of category results
 * @param categories - Array of category definitions with weights
 * @returns Overall score from 0-100
 */
export function calculateOverallScore(
  categoryResults: CategoryResult[],
  categories: CategoryDefinition[]
): number {
  if (categoryResults.length === 0) {
    return 0;
  }

  // Create a map of category weights for quick lookup
  const categoryWeights = new Map<string, number>();
  for (const category of categories) {
    categoryWeights.set(category.id, category.weight);
  }

  let totalWeightedScore = 0;
  let totalWeight = 0;

  for (const result of categoryResults) {
    const weight = categoryWeights.get(result.categoryId) ?? 0;
    // A category nothing could be measured in has no score: its 0 is not a grade
    if (weight > 0 && hasCategoryScore(result)) {
      totalWeightedScore += result.score * weight;
      totalWeight += weight;
    }
  }

  if (totalWeight === 0) {
    return 0;
  }

  // Return weighted average, rounded to nearest integer
  return Math.round(totalWeightedScore / totalWeight);
}

/**
 * A category's result from its rules' counts, the arithmetic of
 * {@link calculateCategoryScore} over counts instead of results: every page's
 * result is worth its status times its rule's weight, an advisory rule's
 * nothing, and a check that took no reading nothing.
 *
 * @param results - The results listed page by page (no passes)
 */
export function categoryFromTallies(
  categoryId: string,
  rules: RuleTally[],
  results: RuleResult[] = []
): CategoryResult & { rules: RuleTally[] } {
  let total = 0;
  let weight = 0;
  const counts = { passCount: 0, warnCount: 0, failCount: 0, notMeasuredCount: 0, advisoryCount: 0 };
  for (const rule of rules) {
    const measured = rule.passed + rule.warned + rule.failed;
    counts.notMeasuredCount += rule.notMeasured;
    if (rule.advisory) {
      counts.advisoryCount += measured;
      continue;
    }
    counts.passCount += rule.passed;
    counts.warnCount += rule.warned;
    counts.failCount += rule.failed;
    total += rule.weight * (STATUS_SCORES.pass * rule.passed + STATUS_SCORES.warn * rule.warned);
    weight += rule.weight * measured;
  }
  const { advisoryCount, ...scored } = counts;
  return {
    categoryId,
    score: weight === 0 ? 0 : Math.round(total / weight),
    ...scored,
    ...(advisoryCount > 0 && { advisoryCount }),
    rules,
    results,
  };
}

/**
 * A category as an audit reports it: every rule's outcomes counted, and what
 * did not pass listed. `includePassed` lists the passes as well.
 */
export function withTallies(category: CategoryResult, includePassed = false): CategoryResult {
  if (category.rules) return category;
  const { results, ...rest } = category;
  return { ...rest, rules: tallyResults(results), results: includePassed ? results : results.filter(isListed) };
}

/**
 * Build a CategoryResult from rule results
 * Aggregates results into pass/warn/fail counts and calculates score
 * @param categoryId - The category identifier
 * @param ruleResults - Array of rule results for this category
 * @returns CategoryResult with aggregated data
 */
export function buildCategoryResult(
  categoryId: string,
  ruleResults: RuleResult[]
): CategoryResult {
  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  let notMeasuredCount = 0;
  let advisoryCount = 0;

  for (const result of ruleResults) {
    // A check that took no reading is neither a pass nor a warning. Counting it
    // as a warning is what produced category rows reading "score 100, 13
    // warnings" — a score that excluded the rules the count was advertising.
    if (isNotMeasured(result)) {
      notMeasuredCount++;
      continue;
    }
    // Counted on their own line, so pass/warn/fail stay the scored totals.
    if (!countsTowardScore(result)) {
      advisoryCount++;
      continue;
    }

    switch (result.status) {
      case 'pass':
        passCount++;
        break;
      case 'warn':
        warnCount++;
        break;
      case 'fail':
        failCount++;
        break;
    }
  }

  return {
    categoryId,
    score: calculateCategoryScore(ruleResults),
    passCount,
    warnCount,
    failCount,
    notMeasuredCount,
    ...(advisoryCount > 0 && { advisoryCount }),
    results: ruleResults,
  };
}

/**
 * Build the final AuditResult from category results
 * @param url - The URL that was audited
 * @param categoryResults - Array of category results
 * @param categories - Category definitions for weight calculation
 * @param timestamp - ISO timestamp of when audit was performed
 * @param crawledPages - Optional number of pages crawled (default: 1)
 * @param page - Optional page snapshot for the report's previews
 * @param run - Optional record of how the audit was measured
 * @returns Complete AuditResult
 */
export function buildAuditResult(
  url: string,
  categoryResults: CategoryResult[],
  categories: CategoryDefinition[],
  timestamp: string,
  crawledPages = 1,
  page?: PageSnapshot,
  run?: AuditRunOptions,
  coverage?: AuditCoverage
): AuditResult {
  return {
    schemaVersion: AUDIT_SCHEMA_VERSION,
    url,
    overallScore: calculateOverallScore(categoryResults, categories),
    categoryResults,
    timestamp,
    crawledPages,
    ...(page && { page }),
    ...(run && { run }),
    ...(coverage && { coverage }),
  };
}
