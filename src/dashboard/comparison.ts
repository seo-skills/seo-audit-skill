/**
 * Two stored audits compared, for every surface: `seomator compare`, the
 * dashboard's routes, the desktop app's IPC handlers and MCP call these and
 * nothing else, so they cannot answer differently.
 *
 * Reads only. The queries are in `storage/audits-db/crawl-diff.ts`; this file
 * picks the two audits, says how far they can be compared, and shapes the
 * answers for transport.
 */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { CrawlDiff } from '../storage/audits-db/crawl-diff.js';
import { measurementChanged, noPageSentence, type RuleIssueChange, type PageChange, type PageChangeQuery, type PageComparison, type SharedPages } from '../storage/audits-db/crawl-diff-model.js';
import type { HydratedAudit } from '../storage/types.js';
import { diffRuleSummaries, type RuleChange, type RuleDiff } from '../storage/audits-db/rule-diff.js';
import { compareRunProfiles, hasMaterialDifference } from '../storage/audits-db/run-profile.js';
import { scoringModelDiffers, scoringVersionOf } from '../storage/audits-db/scoring-model.js';
import { getSiteChanges } from '../storage/audits-db/site-diff.js';
import { hasRuleCounts } from '../storage/audits-db/page-store.js';
import { baselineOf, historyAudits, coverDifferently, isCrawl, readFarLess } from '../storage/audits-db/audit-kinds.js';
import { ofDifferentPages, ofOnePage, sameHref } from '../storage/audits-db/one-page.js';
import { COVERAGE_RULES, FOLLOWED_LINKS } from '../audit/coverage-rules.js';
import { stripUserinfo } from '../crawler/url-filter.js';
import { issueNames, withIssueNames, type NameIssue } from './issue-names.js';
import { endedWithoutPages, summaryOf } from './queries.js';
import type { ComparisonNotice, CrawlChanges, StoredComparison } from './contract.js';

export interface ComparedPair {
  current: HydratedAudit;
  previous: HydratedAudit;
  /** Later audits than `previous`, not taken because they read far less of the site than `current`. Empty for a pair asked for by id */
  passedOver: HydratedAudit[];
}

/** The audit asked for, and the one named or the one of its kind before it that read enough of the site */
export function pairOf(db: AuditsDatabase, auditId: string, against?: string): ComparedPair | null {
  const current = db.getAudit(auditId);
  if (!current) return null;
  if (against) {
    const previous = db.getAudit(against);
    return previous && { current, previous, passedOver: [] };
  }
  const { baseline, passedOver } = baselineOf(db.getDb(), current.id);
  return baseline === null ? null : { current, previous: db.getAuditById(baseline)!, passedOver: passedOver.map((id) => db.getAuditById(id)!) };
}

/**
 * An audit's run options. A crawl the CLI stopped early keeps the few it
 * started with and not the scoring model, the rule filters or what the crawl
 * covered. Next to an audit by the same engine those are left out of the
 * comparison: "not recorded" would read as a change of model, and an absent
 * switch as one that was off. The notice that the crawl is partial stays.
 */
function runOf(audit: HydratedAudit, other: HydratedAudit): HydratedAudit['run'] {
  if (audit.status === 'completed' || !audit.run || !other.run || scoringVersionOf(audit.run) !== null) return audit.run;
  return audit.engineVersion && audit.engineVersion === other.engineVersion ? { ...other.run, ...audit.run } : audit.run;
}

const pagesOf = (audit: HydratedAudit) => `${audit.pagesAudited.toLocaleString('en-US')} ${audit.pagesAudited === 1 ? 'page' : 'pages'}`;

/** How a crawl ended: URLs it knew of and did not fetch, and whether it used up its page limit */
function endOf(audit: HydratedAudit): { notFetched: number; atLimit: number | null } {
  const { notFetched, attempted } = (audit.extras?.['completion'] ?? {}) as { notFetched?: unknown; attempted?: unknown };
  const left = typeof notFetched === 'number' ? notFetched : 0;
  const requested = typeof attempted === 'number' ? attempted - left : audit.pagesAudited;
  const limit = audit.run?.crawl ? audit.run.maxPages : undefined;
  return { notFetched: left, atLimit: limit && requested >= limit ? limit : null };
}


/** Two whole crawls of which one read less than half of what the other did */
function crawlsCoverDifferently(a: HydratedAudit, b: HydratedAudit): boolean {
  if (!isCrawl(a) || !isCrawl(b) || a.status !== 'completed' || b.status !== 'completed') return false;
  return coverDifferently(a.pagesAudited, b.pagesAudited);
}

/** The completed audit of its kind before one that it can be compared with: measured the same way when there is one */
function earlierMatch(db: AuditsDatabase, audit: HydratedAudit, matches: (other: HydratedAudit) => boolean): ComparisonNotice['instead'] {
  if (audit.status !== 'completed') return undefined;
  const { ids } = historyAudits(db.getDb(), audit.id, { limit: Infinity, partial: false });
  let match: HydratedAudit | undefined;
  for (const id of ids.slice(0, -1).reverse()) {
    const other = db.getAuditById(id);
    if (!other || other.pagesAudited === 0 || !matches(other)) continue;
    match ??= other;
    if (hasMaterialDifference(compareRunProfiles(other.run, audit.run))) continue;
    match = other;
    break;
  }
  return match && { previous: match.auditId, current: audit.auditId, command: `seomator compare --from ${match.auditId} --to ${audit.auditId}` };
}

/** Which audits before one it was not held against, and why */
export function passedOverNote({ current, passedOver }: Pick<ComparedPair, 'current' | 'passedOver'>): string | null {
  if (passedOver.length === 0) return null;
  const named = passedOver.slice(0, 3).map((audit) => `${audit.auditId} (${pagesOf(audit)})`);
  const more = passedOver.length - named.length;
  return `Passed over ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}: ${passedOver.length === 1 ? 'that crawl' : 'each'} read less than half of the ${pagesOf(current)} this one read, so what differs would be how much was read. Name it to compare with it anyway.`;
}

/** Everything a reader has to know before believing a difference, beside the run settings */
function noticesOf(db: AuditsDatabase, { current, previous, passedOver }: ComparedPair): ComparisonNotice[] {
  const notices: ComparisonNotice[] = [];
  const add = (code: ComparisonNotice['code'], material: boolean, message: string, instead?: ComparisonNotice['instead']) =>
    notices.push({ code, material, message, ...(instead && { instead }) });

  const passed = passedOverNote({ current, passedOver });
  if (passed) add('passed-over', false, passed);
  if (current.id === previous.id) add('same-audit', false, 'Both sides are the same audit, so nothing can differ.');
  const later = Number(current.startedAt) - Number(previous.startedAt);
  const reversed = later < 0 || (later === 0 && current.id < previous.id);
  // The one a reader wants to know about: another pair is only of use when it is in it
  const newest = reversed ? previous : current;
  const onePage = ofOnePage(db.getDb(), current, previous);
  if (onePage && !sameHref(current.startUrl, previous.startUrl)) {
    add('other-address', false, `The two audits asked for one page as ${stripUserinfo(previous.startUrl)} and as ${stripUserinfo(current.startUrl)}. It is compared as one page.`);
  }
  // With and without `www.` is one site when it is about one page of it
  if (current.domain !== previous.domain && !onePage) {
    add('different-site', false, `These are audits of two sites, ${previous.domain} and ${current.domain}. Pages are matched by their full URL, so few or none will match.`);
  }
  // Never an automatic pair, and not material: a pair asked for by name keeps its verdict and its exit code
  if (isCrawl(current) !== isCrawl(previous)) {
    const kind = (audit: HydratedAudit) => (isCrawl(audit) ? 'a crawl' : 'one page');
    add(
      'different-kind',
      false,
      `The earlier audit is ${kind(previous)}, the later one ${kind(current)}. One page's score is not a site's, and a page that only the crawl read looks new or missing.`
    );
  }
  if (ofDifferentPages(db.getDb(), current, previous)) {
    const instead = earlierMatch(db, newest, (other) => !ofDifferentPages(db.getDb(), newest, other));
    add(
      'different-pages',
      true,
      `These are audits of two different pages, ${stripUserinfo(previous.startUrl)} and ${stripUserinfo(current.startUrl)}. A difference is between the pages, not a change of either.${instead ? ` The page audited last has an earlier audit of its own, ${instead.previous}.` : ''}`,
      instead
    );
  }
  // Not material: what both crawls read still compares, and the pair and its exit code stay as they were
  if (current.domain === previous.domain && crawlsCoverDifferently(current, previous)) {
    const instead = earlierMatch(db, newest, (other) => !crawlsCoverDifferently(newest, other));
    add(
      'different-coverage',
      false,
      `The earlier crawl read ${pagesOf(previous)}, the later one ${pagesOf(current)}. Scores and counts differ by how much was read, not only by what changed on the site. ${
        instead ? `Closer in size to ${instead.current} is ${instead.previous}.` : 'The newer one has no earlier crawl closer to it in size: crawl the site again to compare like with like.'
      }`,
      instead
    );
  }
  for (const [side, audit] of [['earlier', previous], ['later', current]] as const) {
    if (audit.status === 'completed') continue;
    if (endedWithoutPages(audit)) {
      const ended = audit.status === 'interrupted' ? 'was interrupted' : 'failed';
      if (endedWithoutPages(previous) && endedWithoutPages(current)) {
        add('partial', true, `The ${side} audit (${audit.auditId}) ${ended} before any page was audited.`);
        continue;
      }
      const meaning = side === 'earlier' ? 'Every page and issue looks new only because that crawl reached none.' : 'Every page is listed as not crawled this time, and nothing on them counts as resolved.';
      add('partial', true, `The ${side} audit (${audit.auditId}) ${ended} before any page was audited, so there is nothing to compare with. ${meaning}`);
      continue;
    }
    const how = audit.status === 'running' ? 'is still running, with' : audit.status === 'interrupted' ? 'was interrupted after' : 'failed after';
    const meaning =
      side === 'earlier'
        ? 'A page or issue may look new only because that crawl did not reach it.'
        : 'Pages it did not reach are listed as not crawled this time, and nothing on them counts as resolved.';
    add('partial', true, `The ${side} audit (${audit.auditId}) ${how} ${pagesOf(audit)}. It covers part of the site, without the checks that need all of it. ${meaning}`);
  }
  if (reversed) {
    add('reversed', false, 'The audit compared from is the newer of the two, so "appeared" and "resolved" run backwards in time.');
  }
  for (const [side, audit] of [['earlier', previous], ['later', current]] as const) {
    const { notFetched, atLimit } = endOf(audit);
    const so = side === 'earlier' ? 'A new URL may only be newly reached.' : 'A page not crawled this time may still be there.';
    if (atLimit !== null) add('page-limit', false, `The ${side} crawl stopped at its limit of ${atLimit.toLocaleString('en-US')} pages. ${so}`);
    if (notFetched > 0) {
      add('not-all-fetched', false, `The ${side} crawl was cut short and left ${notFetched.toLocaleString('en-US')} known ${notFetched === 1 ? 'URL' : 'URLs'} unfetched. ${so}`);
    }
  }
  const bare = [previous, current].filter((audit) => !hasRuleCounts(db.getDb(), audit.id));
  const empty = bare.filter((audit) => endedWithoutPages(audit));
  if (empty.length > 0) {
    add(
      'no-page-data',
      false,
      empty.length === 1 ? `The ${empty[0] === previous ? 'earlier' : 'later'} audit has no page data: no page was audited.` : 'Neither audit has any page data: no page was audited in either.'
    );
  }
  const without = bare.filter((audit) => !empty.includes(audit));
  if (without.length > 0) {
    const which = without.length === 2 ? 'Neither audit has' : `The ${without[0] === previous ? 'earlier' : 'later'} audit does not have`;
    const versions = [...new Set(without.map((audit) => audit.engineVersion).filter(Boolean))].join(' and ');
    add(
      'no-page-data',
      false,
      `${which} page data stored${versions ? ` (SEOmator ${versions} did not keep it)` : ''}. Status codes, titles, descriptions, H1s, canonicals, indexability, word counts, measured numbers, robots.txt and sitemaps cannot be compared. Issues are, page by page.`
    );
  }
  return notices;
}

/**
 * The rule-level changes, with what happened page by page behind each: a rule
 * whose failing page was not crawled this time has a better worst status and
 * nothing fixed.
 */
function withPages(rules: RuleDiff, diff: CrawlDiff, unmeasured: Map<string, string>, notRun: string, name: NameIssue): RuleDiff {
  const byRule = new Map(diff.issues().map((rule) => [rule.ruleId, rule]));
  const add = (one: RuleChange): RuleChange => {
    const pages = byRule.get(one.ruleId);
    const change = { ...one, issueName: name(one) };
    return pages ? { ...change, pages } : change;
  };
  return {
    regressed: rules.regressed.map(add),
    improved: rules.improved.map((change) => {
      const rule = byRule.get(change.ruleId);
      return { ...add(change), fixed: !rule || rule.resolved + rule.lighter > 0 };
    }),
    added: rules.added.map(add),
    removed: rules.removed.map((change) => ({
      ...add(change),
      whyNotMeasured: unmeasured.get(change.ruleId) || notRun,
    })),
  };
}

/**
 * Whether a better score of these rules is of pages that went away: issues went
 * with a page that is gone or none now, and not one of the scored was fixed.
 */
function nothingFixed(issues: readonly RuleIssueChange[]): boolean {
  const scored = issues.filter(({ advisory }) => !advisory);
  return scored.some((rule) => rule.noPageNow + rule.onGonePages > 0) && scored.every((rule) => rule.resolved + rule.lighter === 0);
}

/** How far two audits can be compared, whatever is compared of them */
export type Comparability = Pick<StoredComparison, 'scoringVersions' | 'scoringModelChanged' | 'comparable' | 'runDifferences' | 'notices'>;

export function comparabilityOf(db: AuditsDatabase, current: HydratedAudit, previous: HydratedAudit, passedOver: HydratedAudit[] = []): Comparability {
  const runs = { previous: runOf(previous, current), current: runOf(current, previous) };
  const scoringVersions = { previous: scoringVersionOf(runs.previous), current: scoringVersionOf(runs.current) };
  const runDifferences = compareRunProfiles(runs.previous, runs.current);
  const notices = noticesOf(db, { current, previous, passedOver });
  return {
    scoringVersions,
    scoringModelChanged: scoringModelDiffers(scoringVersions.previous, scoringVersions.current),
    comparable: !hasMaterialDifference(runDifferences) && !notices.some((notice) => notice.material),
    runDifferences,
    notices,
  };
}

/**
 * Compare a stored audit with the one `pairOf` takes, or with a named one: scores,
 * categories, rules, and how far the two can be compared.
 */
export function compareStored(db: AuditsDatabase, auditId: string, againstAuditId?: string): StoredComparison | null {
  const pair = pairOf(db, auditId, againstAuditId);
  if (!pair) return null;
  const { current, previous, passedOver } = pair;
  const comparison = db.buildComparison(current.id, previous.id);
  if (!comparison) return null;

  const summaries = db.getRuleSummaries(current.id);
  const diff = db.crawlDiff(current.id, previous.id);
  const standing = comparabilityOf(db, current, previous, passedOver);
  // Not material: the rest of the two compares, and the exit codes keep their meaning
  const measured = measurementChanged({ sameHtml: diff.sameHtml(), issues: diff.issues() });
  if (measured) standing.notices.push({ code: 'measurement-changed', material: false, message: measured });
  const issues = diff.issues();
  const gone = noPageSentence({ noPage: diff.noPageNow(), issues });
  if (gone) standing.notices.push({ code: 'no-page-now', material: false, message: gone });
  const unmeasured = new Map(summaries.filter((rule) => rule.notMeasured).map((rule) => [rule.ruleId, rule.message]));

  // An audit without a page has no scores: what its row holds is a 0 nobody measured
  const scored = current.pagesAudited > 0 && previous.pagesAudited > 0;
  return {
    current: summaryOf(db, current),
    previous: summaryOf(db, previous),
    scoreDelta: scored ? comparison.scoreDelta : null,
    ...(scored && comparison.scoreDelta > 0 && nothingFixed(issues) && { gainNotFixed: true as const }),
    categoryDeltas: scored
      ? comparison.categoryDeltas.map((row) => (row.delta > 0 && nothingFixed(issues.filter(({ categoryId }) => categoryId === row.categoryId)) ? { ...row, gainNotFixed: true as const } : row))
      : [],
    engineChanged: comparison.engineChanged,
    ...standing,
    rules: withPages(diffRuleSummaries(db.getRuleSummaries(previous.id), summaries), diff, unmeasured, endedWithoutPages(current) ? 'No page was audited in the later audit' : 'The later audit did not run this check', issueNames(db, current.id, previous.id)),
  };
}

/**
 * What changed on the site between the two: pages by kind of change, every
 * rule's issues page by page, robots.txt and the sitemaps.
 */
export function compareChanges(
  db: AuditsDatabase,
  auditId: string,
  againstAuditId?: string,
  options: { sitemapUrls?: number } = {}
): CrawlChanges | null {
  const pair = pairOf(db, auditId, againstAuditId);
  if (!pair) return null;
  const { current, previous } = pair;
  const diff = db.crawlDiff(current.id, previous.id);
  const name = issueNames(db, current.id, previous.id);
  return {
    currentAuditId: current.auditId,
    previousAuditId: previous.auditId,
    pageFacts: diff.hasFacts,
    pages: diff.counts(),
    issues: withIssueNames(diff.issues(), name),
    sameHtml: diff.sameHtml(),
    noPage: diff.noPageNow(),
    siteFindings: withIssueNames(diff.siteFindings(), name),
    site: getSiteChanges(db.getDb(), current.id, previous.id, options.sitemapUrls),
  };
}

/** The pages that changed, filtered and paged */
export function compareChangedPages(
  db: AuditsDatabase,
  auditId: string,
  againstAuditId?: string,
  query: PageChangeQuery = {}
): { total: number; pages: PageChange[] } | null {
  const pair = pairOf(db, auditId, againstAuditId);
  return pair && db.crawlDiff(pair.current.id, pair.previous.id).pages(query);
}

/** Every difference on one page; null when neither audit, or neither crawl, has it */
export function comparePage(db: AuditsDatabase, auditId: string, againstAuditId: string | undefined, url: string): PageComparison | null {
  const pair = pairOf(db, auditId, againstAuditId);
  const page = pair && db.crawlDiff(pair.current.id, pair.previous.id).page(url);
  return page && { ...page, issues: withIssueNames(page.issues, issueNames(db, pair.current.id, pair.previous.id)) };
}

/**
 * The verdict on the pages both audits have, for a pair nobody asked for whose
 * baseline read far less; null for any other. The score is left out, since it is of all
 * the pages of each, and so is a check that judges a page by the rest of the
 * crawl (`COVERAGE_RULES`): the home page has a duplicate title once its
 * duplicate is read, whatever happened to the page.
 */
export function sharedPagesOf(db: AuditsDatabase, current: HydratedAudit, previous: HydratedAudit): SharedPages | null {
  return readFarLess(previous.pagesAudited, current.pagesAudited) ? db.crawlDiff(current.id, previous.id).sharedPages(COVERAGE_RULES, FOLLOWED_LINKS) : null;
}

/** Checks that name a broken address known to be new on pages where the earlier audit had no answer of them */
export function newlyBrokenOf(db: AuditsDatabase, current: HydratedAudit, previous: HydratedAudit): Array<{ ruleId: string; pages: number }> {
  return db.crawlDiff(current.id, previous.id).newlyBroken();
}
