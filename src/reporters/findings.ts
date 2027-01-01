/**
 * One finding per problem, not one per page it appears on.
 *
 * A live crawl produces one rule result per rule per page, so a 40-page site
 * with one render-blocking script gave the markdown report forty identical
 * `### perf-render-blocking` sections and the LLM report forty `<issue>`
 * elements. That is forty times the tokens for one problem, and a model reading
 * it has every reason to conclude there are forty problems.
 *
 * A stored audit arrives already aggregated — one row per rule with page counts
 * — so grouping it is a no-op, and the same code serves both shapes.
 *
 * The terminal reporter keeps a grouping of its own, by category and with every
 * page's images, and shares the key, the order and the wordings from here. The
 * HTML report and the dashboard have one entry per rule, so no message splits
 * theirs. New callers should use this one.
 */

import type { RuleResult, RuleStatus, StoredAuditResult } from '../types.js';
import type { RuleSummary } from '../dashboard/contract.js';
import { getCategoryById } from '../categories/index.js';
import { withoutAgreement } from '../rules/count.js';
import { getRuleById } from '../rules/registry.js';
import { isNotMeasured } from '../rules/define-rule.js';
import { rulePriority } from '../rules/priority.js';
import { isIgnoredByConfig } from '../rules/overrides.js';
import { measuredPages, pagesOfResult, ruleTallies } from '../scoring/rule-tally.js';
import type { NotMeasuredReason, OverridePriority } from '../types.js';
import { CONTRAST_RULE, contrastPairsOf, pairsAcrossPages, type ContrastPair, type SitePair } from '../shared/contrast-pairs.js';
import { adviceSpread, type AdviceDiffers } from './fix-kinds.js';
import { addressesIn, withoutNames } from './varying-names.js';

/** What a rule said on some of a finding's pages: the same problem, naming something else */
export interface Wording {
  message: string;
  details: Record<string, unknown> | undefined;
  pages: string[];
  pageCount: number;
  /** Its pages do not all have the numbers of `message` and `details`, which are the first one's */
  numbersVary?: true;
}

/** One problem, wherever it was found */
export interface Finding {
  ruleId: string;
  ruleName: string;
  categoryId: string;
  categoryName: string;
  status: RuleStatus;
  message: string;
  details: Record<string, unknown> | undefined;
  /**
   * The message is that of the first page alone: a stored audit has one row for
   * a rule, whatever its other pages said ("No profile", "Only 2 profiles")
   */
  ofFirstPage?: boolean;
  /**
   * What the rule said on the finding's other pages, when it names something
   * else there. `message` and `details` are then those of the most pages, and
   * the pages they are about come first in `pages`
   */
  others?: Wording[];
  /** The numbers of `message` and `details` are those of the first page; on others with the same words they differ */
  numbersVary?: true;
  /**
   * How many of its pages name another URL as their canonical: `/create?type=wifi`
   * beside `/create`. Known where the audit holds a row for each page
   */
  copies?: number;
  /** Pages this was seen on, in first-seen order; empty for a single-page audit */
  pages: string[];
  /** How many pages it affected — from the stored count when there is one */
  pageCount: number;
  /**
   * Of those, how many failed and how many warned, when a stored audit's row
   * holds both. A live audit has a finding of its own for each
   */
  split?: { failed: number; warned: number };
  /** How many pages the rule could be measured on */
  measuredPages: number;
  priority: number;
  /** `[rules.override]` priority, when the config set one */
  override?: OverridePriority;
  /** From an advisory rule: reported, never counted in the score */
  advisory: boolean;
  /** The colours behind a contrast finding, with the pages each is on */
  contrastPairs?: SitePair[];
  /** Why a not-measured finding took no reading */
  reason?: NotMeasuredReason;
  /** The check gave its pages different advice, so that of `details` is not the finding's */
  adviceDiffers?: AdviceDiffers;
}

/** A stored audit arrives already ranked server-side; a live one does not. */
interface Grouping {
  finding: Finding;
  wordings: Map<string, Wording>;
  /** What each page's row says of its colours */
  pairs: ContrastPair[][];
  /** The details of each page, for the advice in them */
  pageDetails: Array<RuleResult['details']>;
  storedPriority: number | undefined;
}

/**
 * Strip the parts of a message that vary between pages.
 *
 * "Title is 51 chars" and "Title is 62 chars" are the same finding; without
 * this they group separately and the report is long again for a subtler reason.
 *
 * This was a list of noun patterns — `X chars`, `X words`, `X images`, `X
 * links`, `Xpx`, `Xms`, `XKB` — which only covers the units someone thought of.
 * On a real crawl `technical-trailing-slash` printed five times, because its
 * message counts URLs and a percentage: "16 URLs with slash, 2 without (11%
 * inconsistency)", then 14, 6, 21 and 8. One finding took five entries and five
 * of the agent report's fifty slots.
 *
 * Any number that is not part of a word is a quantity, so any number that is
 * not part of a word is normalised. The lookbehind is what keeps `H1` and `H2`
 * — and `IPv4`, and `og:image` — as the distinct things they are, rather than
 * collapsing "Missing H1" and "Missing H2" into one finding.
 *
 * A rule that names the one file it found puts the name in curly quotes, and
 * what they hold varies between pages too. Names written without them are in
 * `varying-names.ts`.
 *
 * "1 link is" on one page and "2 links are" on the next are one finding, so
 * the endings of number are dropped as well. The result is a key to compare,
 * never text to show.
 */
export function normalizeMessage(message: string): string {
  return withoutAgreement(message.replace(/“[^”]*”/g, '“…”')).replace(/(?<![A-Za-z0-9])\d+(?:,\d{3})*(?:\.\d+)?(?:x\d+)?/g, 'N');
}

/**
 * The key two results of one rule share when they are one finding: its message
 * without its numbers, and without what it names of the page.
 */
export function findingKey(ruleId: string, message: string): string {
  return normalizeMessage(withoutNames(ruleId, message));
}

/** Add what a result says to the wordings of its finding, and the pages it says it of */
export function addWording(wordings: Map<string, Wording>, { message, details }: RuleResult, pages: string[], pageCount: number): void {
  // Numbers vary within a wording, but not those of an address: /gpt-4 is not /gpt-5
  const key = [normalizeMessage(message), ...addressesIn(message)].join('\0');
  let wording = wordings.get(key);
  if (!wording) wordings.set(key, (wording = { message, details, pages: [], pageCount: 0 }));
  else if (wording.message !== message) wording.numbersVary = true;
  for (const page of pages) wording.pages.push(page);
  wording.pageCount += pageCount;
}

/** The wording of the most pages, the first seen of equals, and then the others in the order they were seen */
export function mostCommonFirst(wordings: Map<string, Wording>): [Wording, ...Wording[]] {
  const all = [...wordings.values()];
  const most = all.reduce((best, wording) => (wording.pageCount > best.pageCount ? wording : best));
  return [most, ...all.filter((wording) => wording !== most)];
}

/**
 * " (on 3 of 40 pages; the others are below)" when a finding's message is not
 * that of all its pages, and whose numbers it gives when they differ; else nothing
 */
export function wordingNote(pageCount: number, others: Wording[] | undefined, numbersVary?: boolean): string {
  if (!others?.length) return numbersVary ? ' (numbers of the first page; others differ)' : '';
  const elsewhere = others.reduce((sum, wording) => sum + wording.pageCount, 0);
  return ` (on ${(pageCount - elsewhere).toLocaleString('en-US')} of ${pageCount.toLocaleString('en-US')} pages${numbersVary ? ', with the numbers of the first' : ''}; the others are below)`;
}

/**
 * Where a finding stands before its impact is asked.
 *
 * A failure outranks a warning, whatever its weight and whether or not the score
 * counts it. Among failures, and again among warnings, what the score counts
 * comes first: "most important first" does not open with something worth no
 * points, and a share image that is gone, which is advisory, is not below every
 * scored warning. A check that took no reading is last.
 */
export function reportRank({ status, advisory }: Pick<Finding, 'status' | 'advisory'>): number {
  if (status === 'not-measured') return 4;
  if (status === 'pass') return 5;
  return (status === 'fail' ? 0 : 2) + (advisory ? 1 : 0);
}

/** " (18 failed, 21 with a warning)" when a finding's pages did not all end the same way; else nothing */
export function splitNote(split: Finding['split']): string {
  return split ? ` (${split.failed.toLocaleString('en-US')} failed, ${split.warned.toLocaleString('en-US')} with a warning)` : '';
}

function pageOf(result: RuleResult): string | null {
  const details = result.details;
  if (!details) return null;
  for (const field of ['pageUrl', 'url'] as const) {
    const value = details[field];
    if (typeof value === 'string' && value.startsWith('http')) return value;
  }
  return null;
}

function statusOf(result: RuleResult): RuleStatus {
  return isNotMeasured(result) ? 'not-measured' : result.status;
}

/** The rule that notes a page whose canonical names another URL */
const CANONICAL_NOTE = 'core-canonical-loop';

/** The pages that hand their place in search to the URL their canonical names */
export function pagesNamingAnother(result: StoredAuditResult): Set<string> {
  const pages = new Set<string>();
  for (const { results } of result.categoryResults) {
    for (const row of results) {
      // A canonical that redirects names no page of its own
      if (row.ruleId !== CANONICAL_NOTE || row.status !== 'warn' || row.details?.canonicalRedirectsTo !== undefined) continue;
      for (const page of pagesOfResult(row, pageOf(row)).urls) pages.add(page);
    }
  }
  return pages;
}

/** How many of a finding's pages are in `copies`; none for one page, or for the rule that notes them */
export function copiesIn(ruleId: string, pages: readonly string[], copies: ReadonlySet<string>): number {
  return ruleId === CANONICAL_NOTE || pages.length < 2 ? 0 : pages.filter((page) => copies.has(page)).length;
}

/** "16 of them name another URL as their canonical", for the reader who counts pages; else nothing */
export function copiesNote(copies: number | undefined): string {
  return copies ? `${copies.toLocaleString('en-US')} of them ${copies === 1 ? 'names' : 'name'} another URL as ${copies === 1 ? 'its' : 'their'} canonical` : '';
}

/**
 * Every unmeasured, warning and failing check, grouped and ranked.
 *
 * Passes are excluded: every caller wants the things to act on, and a passing
 * check has no page attribution worth keeping.
 */
export function collectFindings(result: StoredAuditResult): Finding[] {
  const byKey = new Map<string, Grouping>();

  for (const category of result.categoryResults) {
    const definition = getCategoryById(category.categoryId);
    const categoryName = definition?.name ?? category.categoryId;
    // Pages each rule took a reading on, passes included: "3 of 4 pages" needs
    // the 4. Counted the way stored audits count it (dashboard/aggregate.ts).
    const measuredByRule = new Map(ruleTallies(category).map((rule) => [rule.ruleId, measuredPages(rule)]));

    for (const ruleResult of category.results) {
      const status = statusOf(ruleResult);
      if (status === 'pass') continue;
      // Hidden by `[rules.override]`; reports list these separately so hiding
      // a finding is never invisible.
      if (isIgnoredByConfig(ruleResult)) continue;

      const key = `${category.categoryId}:${ruleResult.ruleId}:${status}:${findingKey(ruleResult.ruleId, ruleResult.message)}`;
      const summary = ruleResult as Partial<RuleSummary>;
      const page = pageOf(ruleResult);

      let group = byKey.get(key);
      if (!group) {
        const finding: Finding = {
          ruleId: ruleResult.ruleId,
          ruleName: summary.ruleName ?? getRuleById(ruleResult.ruleId)?.name ?? ruleResult.ruleId,
          categoryId: category.categoryId,
          categoryName,
          status,
          message: ruleResult.message,
          details: ruleResult.details,
          ...((summary.affectedPages ?? 0) > 1 && { ofFirstPage: true }),
          pages: [],
          // A stored row already knows how many pages it affected across the
          // whole crawl; a live row speaks only for its own page.
          pageCount: summary.affectedPages ?? 0,
          ...(summary.failedPages && summary.warnedPages && { split: { failed: summary.failedPages, warned: summary.warnedPages } }),
          measuredPages: summary.measuredPages ?? measuredByRule.get(ruleResult.ruleId) ?? 0,
          priority: 0,
          ...(ruleResult.overridden?.priority && { override: ruleResult.overridden.priority }),
          advisory: ruleResult.advisory === true,
          ...(status === 'not-measured' && ruleResult.reason && { reason: ruleResult.reason }),
        };
        group = { finding, wordings: new Map(), pairs: [], pageDetails: [], storedPriority: summary.priority };
        if (summary.adviceDiffers) finding.adviceDiffers = summary.adviceDiffers;
        if (summary.contrastPairs) finding.contrastPairs = summary.contrastPairs;
        byKey.set(key, group);
      }

      group.pageDetails.push(ruleResult.details);
      addWording(group.wordings, ruleResult, pagesOfResult(ruleResult, page).urls, 1);
      if (summary.affectedPages === undefined) {
        group.finding.pageCount++;
        const pairs = ruleResult.ruleId === CONTRAST_RULE ? contrastPairsOf(ruleResult.details) : [];
        if (pairs.length > 0) group.pairs.push(pairs);
      }
    }
  }

  const copies = pagesNamingAnother(result);
  const findings = [...byKey.values()].map(({ finding, wordings, pairs, pageDetails, storedPriority }) => {
    if (pairs.length > 0) finding.contrastPairs = pairsAcrossPages(pairs);
    const [most, ...others] = mostCommonFirst(wordings);
    finding.message = most.message;
    finding.details = most.details;
    finding.pages = [...new Set([most, ...others].flatMap((wording) => wording.pages))];
    // A stored row holds a sample of its pages, whose copies are not all of them
    const named = finding.ofFirstPage ? 0 : copiesIn(finding.ruleId, finding.pages, copies);
    if (named > 0) finding.copies = named;
    if (others.length > 0) finding.others = others;
    if (most.numbersVary) finding.numbersVary = true;
    const adviceDiffers = adviceSpread(finding.ruleId, pageDetails);
    if (adviceDiffers) finding.adviceDiffers = adviceDiffers;
    // `storedPriority ?? compute` and not `finding.priority ?? compute`: the
    // field is initialised to 0, and `0 ?? x` is 0, so reading it back left
    // every finding ranked zero and the order fell through to page count.
    finding.priority =
      storedPriority ??
      rulePriority({
        ruleId: finding.ruleId,
        categoryId: finding.categoryId,
        status: finding.status,
        affectedPages: finding.pageCount,
        measuredPages: finding.measuredPages,
        ...(finding.override && { override: finding.override }),
      });
    return finding;
  });

  // See `reportRank`; then the ranker, then a total tie-break so the order is
  // stable between runs.
  return findings.sort(
    (a, b) =>
      reportRank(a) - reportRank(b) ||
      b.priority - a.priority ||
      b.pageCount - a.pageCount ||
      a.ruleId.localeCompare(b.ruleId)
  );
}
