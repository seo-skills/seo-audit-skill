/**
 * The answer of `compare_audits`: what `seomator compare --format json` says,
 * in the size an agent can take. The numbers are the same objects, from the
 * same functions; a list that is not whole says how long it is and how to get
 * the rest.
 */
import { compareChangedPages, compareChanges, comparePage } from '../dashboard/comparison.js';
import type { CrawlChanges, StoredComparison } from '../dashboard/contract.js';
import { didYouMean } from '../config/suggest.js';
import { issueCarried, issueMoved, type ChangeKind, type IssueChange, type PageChange, type SiteFindingChange } from '../storage/audits-db/crawl-diff-model.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { PageQueryError } from '../storage/audits-db/page-explorer-model.js';
import { ruleIdsOf } from '../storage/audits-db/rule-history.js';
import { cursorOffset, withinList } from './offsets.js';
import { cutTo } from './short-details.js';

export const RULE_LISTS = ['regressed', 'improved', 'added', 'removed'] as const;
export type RuleList = (typeof RULE_LISTS)[number];

/**
 * Rules of each list in the first answer. One that came or went with what was
 * measured did not change on the site, and between a crawl and one page there
 * are a hundred of them.
 */
const RULES: Record<RuleList, number> = { regressed: 25, improved: 25, added: 5, removed: 5 };

export interface ComparisonQuery {
  url?: string | undefined;
  ruleId?: string | undefined;
  /** Several rules, each with its own counts and pages */
  ruleIds?: string[] | undefined;
  issue?: IssueChange | undefined;
  changed?: ChangeKind[] | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
  issueLimit?: number | undefined;
  issueOffset?: number | undefined;
  ruleList?: RuleList | undefined;
  ruleLimit?: number | undefined;
  ruleOffset?: number | undefined;
}

const ROW = { items: 8, characters: 300 };
const SITEMAP_URLS = 5;
const SITE_FINDINGS = 20;

/** One changed page; the issue of the rule asked for is never among those cut */
function shortPage({ kinds, ...page }: PageChange, ruleId: string | undefined) {
  const issues = [...page.issues].sort((a, b) => Number(b.ruleId === ruleId) - Number(a.ruleId === ruleId));
  const { details, cut } = cutTo({ ...page, issues }, ROW);
  return { ...details, kinds, ...(cut && { cut }) };
}

function shortFinding(finding: SiteFindingChange) {
  const { details, cut } = cutTo({ ...finding }, ROW);
  return { ...details, ...(cut && { cut }) };
}

/** The rules whose pages changed, a slice of them, and the site's own findings that did */
function shortChanges({ issues, siteFindings, ...rest }: CrawlChanges, { ruleId, issueLimit = 40, issueOffset = 0 }: ComparisonQuery) {
  // A rule asked for by name is given though nothing of it changed
  const listed = issues.filter((rule) => (ruleId ? rule.ruleId === ruleId : issueMoved(rule) || issueCarried(rule)));
  withinList('issueOffset', issueOffset, listed.length);
  const slice = listed.slice(issueOffset, issueOffset + issueLimit);
  // Not a change, and not "the same" either
  const unknown = issues.filter((rule) => (!ruleId || rule.ruleId === ruleId) && (rule.addresses?.pagesUnknown ?? 0) > 0);
  const unknownOnly = unknown.filter((rule) => !listed.includes(rule)).length;
  const next = issueOffset + slice.length < listed.length && slice.length > 0 ? issueOffset + slice.length : null;
  const findings = siteFindings.filter((finding) => (ruleId ? finding.ruleId === ruleId : finding.change !== 'stayed' || finding.differs));
  return {
    ...rest,
    issues: slice,
    issuesTotal: listed.length,
    issuesTruncated: next !== null,
    ...(next !== null && { nextIssueOffset: next }),
    // The same pages in both audits: still problems, only no change
    ...(!ruleId && { issuesUnchanged: issues.length - listed.length - unknownOnly }),
    ...(unknown.length > 0 && {
      addressesUnknown: unknown.map((rule) => ({ ruleId: rule.ruleId, pages: rule.addresses!.pagesUnknown, why: rule.addresses!.whyUnknown })),
      addressesUnknownNote: 'On these pages it cannot be told whether the broken addresses are the same as before. ruleId with issue "stayed" lists the pages that still have the issue; url tells for one of them.',
    }),
    siteFindings: findings.slice(0, SITE_FINDINGS).map(shortFinding),
    ...(findings.length > SITE_FINDINGS && { siteFindingsTotal: findings.length, siteFindingsNote: `${SITE_FINDINGS} of ${findings.length}. Pass ruleId for those of one rule.` }),
    ...(!ruleId && { siteFindingsUnchanged: siteFindings.length - findings.length }),
  };
}

/** The start of each list of rules, and how long each is */
function shortRules({ rules }: StoredComparison, ruleId: string | undefined) {
  const listed = (list: RuleList) => rules[list].filter((rule) => !ruleId || rule.ruleId === ruleId);
  const each = <T>(value: (list: RuleList) => T) => Object.fromEntries(RULE_LISTS.map((list) => [list, value(list)])) as Record<RuleList, T>;
  const cut = RULE_LISTS.filter((list) => listed(list).length > RULES[list]);
  return {
    rules: each((list) => listed(list).slice(0, RULES[list])),
    rulesTotal: each((list) => listed(list).length),
    ...(cut.length > 0 && {
      rulesCut: Object.fromEntries(cut.map((list) => [list, `${RULES[list]} of ${listed(list).length}`])),
      rulesHint: 'rulesCut names the lists of rules that are not whole. For the rest: compare_audits with the same a and b, and ruleList and ruleOffset.',
    }),
  };
}

/** Two audits that compare better than these: the pair a notice names, or this one the right way round */
function betterPair({ current, previous, notices }: StoredComparison): { a: string; b: string; because: string } | null {
  const named = notices.find((notice) => notice.instead);
  if (named) return { a: named.instead!.current, b: named.instead!.previous, because: named.code };
  return notices.some(({ code }) => code === 'reversed') ? { a: previous.auditId, b: current.auditId, because: 'reversed' } : null;
}

/**
 * Null when neither audit has the page asked for
 *
 * @throws {PageQueryError} For a rule neither audit ran, and parameters that do not go together
 */
export function storedComparison(db: AuditsDatabase, comparison: StoredComparison, query: ComparisonQuery) {
  const { ruleId, issue, changed, url } = query;
  const [a, b] = [comparison.current.auditId, comparison.previous.auditId];
  if (url && Object.entries(query).some(([key, value]) => key !== 'url' && value !== undefined)) {
    throw new PageQueryError('url gives every difference of one page, so nothing else can narrow it.', 'Leave out the other parameters, or url.');
  }
  if (query.ruleList === undefined && (query.ruleLimit ?? query.ruleOffset) !== undefined) throw new PageQueryError('ruleLimit and ruleOffset are for one list of rules.', 'Pass ruleList with them.');
  if (query.ruleList && Object.entries(query).some(([key, value]) => !['ruleList', 'ruleLimit', 'ruleOffset'].includes(key) && value !== undefined)) {
    throw new PageQueryError('ruleList answers with that list of rules alone.', 'Pass only ruleLimit and ruleOffset with it.');
  }
  if (query.ruleIds && (ruleId ?? query.cursor) !== undefined) throw new PageQueryError('ruleIds gives the first pages of several rules.', 'For one rule, and for the pages after the first, pass ruleId and cursor without ruleIds.');
  const ruleIds = [...new Set(query.ruleIds ?? [])];
  if (issue && !ruleId && ruleIds.length === 0) throw new PageQueryError('issue says what became of the issue of a rule.', 'Pass ruleId or ruleIds with it.');
  const asked = ruleId ? [ruleId] : ruleIds;
  if (asked.length > 0) {
    const known = ruleIdsOf(db.getDb(), [comparison.previous.id, comparison.current.id]);
    const unknown = asked.filter((id) => !known.includes(id));
    if (unknown.length > 0) throw new PageQueryError(unknown.map((id) => `Neither audit ran a rule "${id}".${didYouMean(id, known)}`).join(' '), 'list_rules has every id.');
  }

  const better = betterPair(comparison);
  const pair = better && { betterPair: better };
  // What has to be read beside any part of the comparison
  const { current, previous, comparable, runDifferences, notices } = comparison;
  const standing = { current, previous, comparable, runDifferences, notices, ...pair };

  if (url) {
    const page = comparePage(db, a, b, url);
    return page && { ...standing, page };
  }

  if (query.ruleList) {
    const { ruleList, ruleLimit = 40, ruleOffset = 0 } = query;
    const all = comparison.rules[ruleList];
    withinList('ruleOffset', ruleOffset, all.length);
    const rows = all.slice(ruleOffset, ruleOffset + ruleLimit);
    const next = ruleOffset + rows.length < all.length ? ruleOffset + rows.length : null;
    return { ...standing, rules: { [ruleList]: rows }, rulesTotal: { [ruleList]: all.length }, rulesTruncated: next !== null, ...(next !== null && { nextRuleOffset: next }) };
  }

  if (ruleIds.length > 0) {
    const issues = compareChanges(db, a, b, { sitemapUrls: 0 })!.issues;
    const limit = query.limit ?? 10;
    const byRule = ruleIds.map((id) => {
      const { total, pages } = compareChangedPages(db, a, b, { ...(changed?.length && { kinds: changed }), ruleId: id, ...(issue && { issue }), limit, offset: 0 })!;
      const next = pages.length < total;
      // null: no page has its issue in either audit
      return { ruleId: id, issue: issues.find((rule) => rule.ruleId === id) ?? null, pages: { total, truncated: next, ...(next && { cursor: String(pages.length) }), pages: pages.map((page) => shortPage(page, id)) } };
    });
    return {
      ...standing,
      byRule,
      ...(byRule.some(({ pages }) => pages.truncated) && { byRuleHint: 'For the pages after these: compare_audits with the same a and b, this rule as ruleId, and its cursor.' }),
    };
  }

  const offset = cursorOffset(query.cursor);
  const { total, pages } = compareChangedPages(db, a, b, {
    ...(changed?.length && { kinds: changed }),
    ...(ruleId && { ruleId }),
    ...(issue && { issue }),
    limit: query.limit ?? 10,
    offset,
  })!;
  withinList('cursor', offset, total);
  const rows = pages.map((page) => shortPage(page, ruleId));
  const next = offset + rows.length < total && rows.length > 0 ? String(offset + rows.length) : null;
  const listed = {
    total,
    truncated: next !== null,
    ...(next !== null && { cursor: next }),
    ...(rows.some((row) => row.cut) && { cutHint: 'cut names what was left out of a page. For all of it: compare_audits with the same a and b, and the page as url.' }),
    pages: rows,
  };
  if (query.cursor) return { ...standing, pages: listed };
  return { ...comparison, ...shortRules(comparison, ruleId), ...pair, changes: shortChanges(compareChanges(db, a, b, { sitemapUrls: SITEMAP_URLS })!, query), pages: listed };
}
