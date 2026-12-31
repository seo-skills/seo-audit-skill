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
import type { PageChange, PageChangeQuery, PageComparison } from '../storage/audits-db/crawl-diff-model.js';
import type { HydratedAudit } from '../storage/types.js';
import { diffRuleSummaries, type RuleChange, type RuleDiff } from '../storage/audits-db/rule-diff.js';
import { compareRunProfiles, hasMaterialDifference } from '../storage/audits-db/run-profile.js';
import { scoringModelDiffers, scoringVersionOf } from '../storage/audits-db/scoring-model.js';
import { getSiteChanges } from '../storage/audits-db/site-diff.js';
import { hasRuleCounts } from '../storage/audits-db/page-store.js';
import { historyAudits, isCrawl } from '../storage/audits-db/audit-kinds.js';
import { stripUserinfo } from '../crawler/url-filter.js';
import { endedWithoutPages, summaryOf } from './queries.js';
import type { ComparisonNotice, CrawlChanges, StoredComparison } from './contract.js';

export interface ComparedPair {
  current: HydratedAudit;
  previous: HydratedAudit;
}

/** The audit asked for, and the one named or the one of its kind before it */
export function pairOf(db: AuditsDatabase, auditId: string, against?: string): ComparedPair | null {
  const current = db.getAudit(auditId);
  if (!current) return null;
  const previous = against ? db.getAudit(against) : db.getPreviousAudit(current.domain, current.auditId);
  return previous ? { current, previous } : null;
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

/** An address without what does not make it another page: the scheme, `www.`, a last slash and the fragment */
function pageKey(url: string, withHost: boolean): string {
  try {
    const { host, pathname, search } = new URL(url);
    return `${withHost ? host.replace(/^www\./, '') : ''}${pathname.replace(/\/+$/, '')}${search}`;
  } catch {
    return url;
  }
}

/** Every address of the page an audit of one page is about: the one asked for and where it led */
function pageKeys(db: AuditsDatabase, audit: HydratedAudit, withHost: boolean): Set<string> {
  const stored = db.getDb().prepare('SELECT url, final_url FROM audit_pages WHERE audit_id = ?').all(audit.id) as Array<{ url: string; final_url: string | null }>;
  return new Set([audit.startUrl, ...stored.flatMap(({ url, final_url }) => (final_url === null ? [url] : [url, final_url]))].map((url) => pageKey(url, withHost)));
}

/** Audits of one page each, and not of the same one. On two sites only the path counts: a page there and its copy here are one page */
function ofDifferentPages(db: AuditsDatabase, a: HydratedAudit, b: HydratedAudit): boolean {
  if (a.id === b.id || isCrawl(a) || isCrawl(b)) return false;
  const withHost = a.domain === b.domain;
  const known = pageKeys(db, a, withHost);
  return ![...pageKeys(db, b, withHost)].some((key) => known.has(key));
}

/** Fewer pages apart than this is a small site that grew, not another coverage */
const FAR_APART = 5;

/** Two whole crawls of which one read less than half of what the other did */
function coverDifferently(a: HydratedAudit, b: HydratedAudit): boolean {
  if (!isCrawl(a) || !isCrawl(b) || a.status !== 'completed' || b.status !== 'completed') return false;
  const [less, more] = [a.pagesAudited, b.pagesAudited].sort((x, y) => x - y) as [number, number];
  return less > 0 && less * 2 < more && more - less >= FAR_APART;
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

/** Everything a reader has to know before believing a difference, beside the run settings */
function noticesOf(db: AuditsDatabase, current: HydratedAudit, previous: HydratedAudit): ComparisonNotice[] {
  const notices: ComparisonNotice[] = [];
  const add = (code: ComparisonNotice['code'], material: boolean, message: string, instead?: ComparisonNotice['instead']) =>
    notices.push({ code, material, message, ...(instead && { instead }) });

  if (current.id === previous.id) add('same-audit', false, 'Both sides are the same audit, so nothing can differ.');
  if (current.domain !== previous.domain) {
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
  if (ofDifferentPages(db, current, previous)) {
    const instead = earlierMatch(db, current, (other) => !ofDifferentPages(db, current, other));
    add(
      'different-pages',
      true,
      `These are audits of two different pages, ${stripUserinfo(previous.startUrl)} and ${stripUserinfo(current.startUrl)}. A difference is between the pages, not a change of either.${instead ? ` The later page has an earlier audit of its own, ${instead.previous}.` : ''}`,
      instead
    );
  }
  // Not material: what both crawls read still compares, and the pair and its exit code stay as they were
  if (current.domain === previous.domain && coverDifferently(current, previous)) {
    const near = (audit: HydratedAudit) => earlierMatch(db, audit, (other) => !coverDifferently(audit, other));
    const instead = near(current) ?? near(previous);
    add(
      'different-coverage',
      false,
      `The earlier crawl read ${pagesOf(previous)}, the later one ${pagesOf(current)}. Scores and counts differ by how much was read, not only by what changed on the site. ${
        instead ? `Two crawls closer in size are ${instead.previous} and ${instead.current}.` : 'No other pair of its crawls is closer in size: crawl it again to compare like with like.'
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
  const later = Number(current.startedAt) - Number(previous.startedAt);
  if (later < 0 || (later === 0 && current.id < previous.id)) {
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
function withPages(rules: RuleDiff, diff: CrawlDiff, unmeasured: Map<string, string>, notRun: string): RuleDiff {
  const byRule = new Map(diff.issues().map((rule) => [rule.ruleId, rule]));
  const add = (change: RuleChange): RuleChange => {
    const pages = byRule.get(change.ruleId);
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

/** How far two audits can be compared, whatever is compared of them */
export type Comparability = Pick<StoredComparison, 'scoringVersions' | 'scoringModelChanged' | 'comparable' | 'runDifferences' | 'notices'>;

export function comparabilityOf(db: AuditsDatabase, current: HydratedAudit, previous: HydratedAudit): Comparability {
  const runs = { previous: runOf(previous, current), current: runOf(current, previous) };
  const scoringVersions = { previous: scoringVersionOf(runs.previous), current: scoringVersionOf(runs.current) };
  const runDifferences = compareRunProfiles(runs.previous, runs.current);
  const notices = noticesOf(db, current, previous);
  return {
    scoringVersions,
    scoringModelChanged: scoringModelDiffers(scoringVersions.previous, scoringVersions.current),
    comparable: !hasMaterialDifference(runDifferences) && !notices.some((notice) => notice.material),
    runDifferences,
    notices,
  };
}

/**
 * Compare a stored audit with the one before it, or with a named one: scores,
 * categories, rules, and how far the two can be compared.
 */
export function compareStored(db: AuditsDatabase, auditId: string, againstAuditId?: string): StoredComparison | null {
  const pair = pairOf(db, auditId, againstAuditId);
  if (!pair) return null;
  const { current, previous } = pair;
  const comparison = db.buildComparison(current.id, previous.id);
  if (!comparison) return null;

  const summaries = db.getRuleSummaries(current.id);
  const unmeasured = new Map(summaries.filter((rule) => rule.notMeasured).map((rule) => [rule.ruleId, rule.message]));

  // An audit without a page has no scores: what its row holds is a 0 nobody measured
  const scored = current.pagesAudited > 0 && previous.pagesAudited > 0;
  return {
    current: summaryOf(db, current),
    previous: summaryOf(db, previous),
    scoreDelta: scored ? comparison.scoreDelta : null,
    categoryDeltas: scored ? comparison.categoryDeltas : [],
    engineChanged: comparison.engineChanged,
    ...comparabilityOf(db, current, previous),
    rules: withPages(diffRuleSummaries(db.getRuleSummaries(previous.id), summaries), db.crawlDiff(current.id, previous.id), unmeasured, endedWithoutPages(current) ? 'No page was audited in the later audit' : 'The later audit did not run this check'),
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
  return {
    currentAuditId: current.auditId,
    previousAuditId: previous.auditId,
    pageFacts: diff.hasFacts,
    pages: diff.counts(),
    issues: diff.issues(),
    siteFindings: diff.siteFindings(),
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
  return pair && db.crawlDiff(pair.current.id, pair.previous.id).page(url);
}
