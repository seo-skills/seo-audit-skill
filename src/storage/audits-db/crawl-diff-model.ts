/**
 * What a comparison of two crawls is made of: the kinds of change, which
 * numbers are compared and how, and the shapes every surface gets.
 *
 * Pure, no database: imported by `ui/` as well as the CLI. The work is in
 * `crawl-diff.ts`.
 */
import type { MetricUnit } from '../../pages/page-metrics.js';
import type { PageState, RenderState } from '../../site/page-record.js';
import type { NamedItem } from '../../audit/site-findings.js';

/**
 * How a page can differ between two crawls, in the order they are listed.
 * `tier` is the order pages are listed in: a page whose own facts changed comes
 * first, then one that only has issues that changed (one broken link can put an
 * issue on every page), then one whose text or numbers moved.
 */
export const CHANGE_KINDS = [
  { kind: 'gone', label: 'No longer a page', tier: 1, hint: 'Was a page; now answers with an error or redirects to another URL' },
  { kind: 'not-seen', label: 'Not crawled this time', tier: 1, hint: 'In the earlier crawl; not requested, or gave no answer, in the later one. Says nothing about whether it still exists' },
  { kind: 'new', label: 'New URLs', tier: 1, hint: 'Not requested by the earlier crawl' },
  { kind: 'status', label: 'Status code', tier: 1, hint: 'The HTTP status the URL answers with' },
  { kind: 'redirect', label: 'Redirect target', tier: 1, hint: 'Where the URL redirects to' },
  { kind: 'indexability', label: 'Indexability', tier: 1, hint: 'Whether a search engine may index the page, and why not' },
  { kind: 'canonical', label: 'Canonical', tier: 1, hint: 'The URL the canonical tag names' },
  { kind: 'title', label: 'Title', tier: 1, hint: 'The title tag' },
  { kind: 'description', label: 'Meta description', tier: 1, hint: 'The meta description' },
  { kind: 'h1', label: 'H1', tier: 1, hint: 'The first H1' },
  { kind: 'sitemap', label: 'In sitemap', tier: 1, hint: 'Listed in a sitemap or not, for pages in both crawls' },
  { kind: 'words', label: 'Word count', tier: 3, hint: 'Words of main content' },
  { kind: 'content', label: 'Main content', tier: 3, hint: 'The main text was edited; dates, counters and build ids do not count' },
  { kind: 'vitals', label: 'Core Web Vitals', tier: 3, hint: 'Moved by more than runs usually differ by' },
  { kind: 'numbers', label: 'Page numbers', tier: 3, hint: 'Images, links, scripts, headings, DOM nodes and sizes read from the page' },
  { kind: 'issues-appeared', label: 'Issues appeared', tier: 2, hint: 'A check that passed on this page now warns or fails' },
  { kind: 'issues-resolved', label: 'Issues resolved', tier: 2, hint: 'A check that warned or failed on this page now passes' },
  { kind: 'issues-severity', label: 'Issue severity', tier: 2, hint: 'A warning became a failure, or a failure a warning' },
  { kind: 'issues-addresses', label: 'Broken addresses', tier: 2, hint: 'Had broken links or images in both crawls, and not the same ones' },
] as const satisfies ReadonlyArray<{ kind: string; label: string; tier: 1 | 2 | 3; hint: string }>;
export type ChangeKind = (typeof CHANGE_KINDS)[number]['kind'];

export function isChangeKind(value: string): value is ChangeKind {
  return CHANGE_KINDS.some(({ kind }) => kind === value);
}

/** What became of one rule's issue on one page. The words are exact: only `resolved` is a fix. */
export const ISSUE_CHANGES = [
  { change: 'appeared', label: 'Appeared' },
  { change: 'new-page', label: 'On a new page' },
  { change: 'broken-page', label: 'On an address that now redirects or answers an error' },
  { change: 'resolved', label: 'Resolved' },
  { change: 'gone', label: 'Gone: the address now redirects or answers an error' },
  { change: 'was-error', label: 'On an error page or redirect before' },
  { change: 'not-seen', label: 'Page not crawled this time' },
  { change: 'not-measured-now', label: 'Not measured this time' },
  { change: 'measured-now', label: 'Not measured before' },
  { change: 'worse', label: 'Now fails' },
  { change: 'lighter', label: 'Now warns' },
  { change: 'stayed', label: 'Still there' },
] as const;
export type IssueChange = (typeof ISSUE_CHANGES)[number]['change'];

/**
 * How the broken addresses of one issue differ on one page that has the issue
 * in both crawls. Only for the checks that name addresses: broken internal and
 * external links, broken images, broken fragments.
 */
export interface AddressChange {
  /** Broken now; in the earlier crawl it worked, or the page did not have it */
  added: string[];
  /** Broken before; now it works, or the page no longer has it */
  gone: string[];
  /** At least this many more are broken now that were not: the check counted them and the audit did not keep which. Absent when 0 */
  addedUnnamed?: number;
  /** At least this many more are no longer broken. Absent when 0 */
  goneUnnamed?: number;
  /** Why some or all of it cannot be told; absent when the two lists are the whole answer */
  unknown?: string;
}

/** What a gate reads of an audit whose only baseline read far less of the site */
export interface SharedPages {
  /** Pages both audits read */
  pages: number;
  /** Checks whose worst result on those pages got worse */
  regressed: string[];
  /** Checks with an issue on one of those pages that was not there */
  appeared: string[];
  /** Checks with an issue on pages where the earlier audit had no answer: it may have been there. Not in the two lists for these pages */
  notCheckedBefore: Array<{ ruleId: string; pages: number }>;
  /** Checks with an answer on pages before, and now without one for all or part of the page: a new issue would not show */
  notCheckedNow: Array<{ ruleId: string; pages: number }>;
  /** Checks that failed on a page before too, where whether an address is newly broken cannot be told */
  unknown: Array<{ ruleId: string; pages: number; why: string }>;
  /** Checks worse on those pages, and not read: they judge a page by the rest of the crawl, of which there is more now */
  leftOut: string[];
}

/** {@link AddressChange} over all the pages that have a rule's issue in both crawls */
export interface RuleAddressChange {
  /** Pages with an address added or gone */
  pages: number;
  /** Of them, pages with one added: a new fault, though the check failed there before */
  pagesWithAdded: number;
  /** Pages where some or all of it cannot be told */
  pagesUnknown: number;
  /** Distinct addresses */
  added: number;
  gone: number;
  /** {@link AddressChange.addedUnnamed} and `goneUnnamed`, added up page by page. Absent when 0 */
  addedUnnamed?: number;
  goneUnnamed?: number;
  /** Why, for the first page that cannot be told; null when every page can */
  whyUnknown: string | null;
}

/**
 * Of the pages where a rule's issue came, went or changed: those whose HTML is
 * the same in both audits. The page did not change there; the measurement did.
 */
export interface RuleSameHtml {
  /** Of `appeared` */
  appeared: number;
  /** Of `resolved`: nothing was fixed on these */
  resolved: number;
  /** Of `worse` and `lighter` */
  severity: number;
  /** Pages of any of them whose HTML is not stored in both audits, or was not compared: nothing is known about these */
  unknown: number;
}

/** What differs between two audits on pages whose HTML does not */
export interface SameHtmlChanges {
  /** Pages with such a difference, whether a value or an issue: those with `sameHtml` in the list of pages */
  pages: number;
  /** The values that differ, the most pages first; the rules are in {@link RuleIssueChange.sameHtml} */
  values: Array<{ name: string; label: string; pages: number }>;
  /** Pages with a difference of the same kind, where the HTML of both is not stored or was not compared */
  unknown: number;
}

/**
 * One rule's affected pages (failed or warned) in two crawls.
 *
 * Two sums always hold, so no page is unaccounted for:
 * `after = stayed + appeared + onNewPages + onBrokenPages + newlyMeasured` and
 * `before = stayed + resolved + onGonePages + onErrorPages + onUnseenPages + notMeasuredNow`.
 */
export interface RuleIssueChange {
  ruleId: string;
  ruleName: string;
  /** What it is called as an issue: the headline of its fix. The dashboard's reads add it. */
  issueName?: string;
  categoryId: string;
  /** Reported, never scored */
  advisory: boolean;
  /**
   * What became of the issue, in words: see {@link issueSummary}. Before the two
   * totals, whose difference reads as a number of fixes and is not one.
   */
  summary?: string;
  /** Pages affected in each crawl */
  before: number;
  after: number;
  /** `after - before`. Not progress by itself: a page that disappeared lowers it too */
  change: number;
  /** On a page of both crawls, only now */
  appeared: number;
  /** On a page the earlier crawl did not have */
  onNewPages: number;
  /**
   * On a URL that was a page and now answers with an error or redirects
   * elsewhere: the check read the error page, or the other one
   */
  onBrokenPages: number;
  /** A page of both crawls that had it and now passes: the only number that is a fix */
  resolved: number;
  /** Had it, and now answers with an error or redirects elsewhere */
  onGonePages: number;
  /**
   * Had it when the URL answered with an error or redirected elsewhere: it was
   * read from that answer, not from the page there now, so nothing was fixed.
   * An error page that works again resolves its status, never a missing title.
   */
  onErrorPages: number;
  /** Had it, and was not requested or did not answer this time */
  onUnseenPages: number;
  /** Had it, on a page of both crawls where the check took no reading this time */
  notMeasuredNow: number;
  /**
   * Of `notMeasuredNow`: the address now answers 200 with something that is no
   * page, such as an error screen or a feed. Whether the check has nothing to
   * read there or passes for want of content, nothing was fixed.
   */
  noPageNow: number;
  /** Has it, on a page of both crawls where the check took no reading before */
  newlyMeasured: number;
  /** Has it in both, whatever its severity */
  stayed: number;
  /** Of `stayed`: a warning that is now a failure */
  worse: number;
  /** Of `stayed`: a failure that is now a warning */
  lighter: number;
  /** Why the later crawl took no reading, when `notMeasuredNow` is not 0 */
  whyNotMeasured: string | null;
  /** On the pages of `stayed`, whether the addresses are the same. Absent for a check that names none, and when `stayed` is 0 */
  addresses?: RuleAddressChange;
  /** Absent for a rule that reads more than the page's HTML (`src/audit/html-rules.ts`), and when its issue moved on no page of both */
  sameHtml?: RuleSameHtml;
  /** Its answer is about the site and the same on every page: see {@link SiteFindingChange}. Absent otherwise */
  site?: true;
}

/** What a site finding came to in one crawl */
export interface SiteFindingSide {
  status: 'pass' | 'warn' | 'fail' | 'not-measured';
  /** What the check said; null for a pass, which is stored as a count */
  message: string | null;
  /** The URLs it names, or the problems, as many as the check kept */
  items: NamedItem[];
  /** Pages it is stored on: all of the crawl's, as a rule */
  pages: number;
}

/**
 * A finding about the site (`src/audit/site-findings.ts`: the sitemap, robots.txt,
 * the 404 page), once per host and not once per page. Hosts with the same
 * answers share an entry.
 */
export interface SiteFindingChange {
  ruleId: string;
  ruleName: string;
  /** What it is called as an issue: the headline of its fix. The dashboard's reads add it. */
  issueName?: string;
  categoryId: string;
  advisory: boolean;
  /** Without `www.` */
  hosts: string[];
  /** `new-page` and `not-seen` mean that the other crawl had no page of this host */
  change: SiteFindingFate;
  /** Still there, and what it says or names is not what it was */
  differs: boolean;
  /** null when that crawl had no page of the host */
  before: SiteFindingSide | null;
  after: SiteFindingSide | null;
}

/** What can become of a site finding, in the order it is listed */
export const SITE_FINDING_FATES = [
  { change: 'appeared', label: 'Appeared' },
  { change: 'worse', label: 'Now fails' },
  { change: 'new-page', label: 'On a host not crawled before' },
  { change: 'measured-now', label: 'Not measured before' },
  { change: 'resolved', label: 'Resolved' },
  { change: 'lighter', label: 'Now warns' },
  { change: 'not-measured-now', label: 'Not measured this time' },
  { change: 'not-seen', label: 'Host not crawled this time' },
  { change: 'stayed', label: 'Still there' },
] as const satisfies ReadonlyArray<{ change: IssueChange; label: string }>;
export type SiteFindingFate = (typeof SITE_FINDING_FATES)[number]['change'];

/** The issues that are the page's own: a finding about the site says nothing about it */
export const ownIssues = <T extends { site?: true }>(issues: readonly T[]): T[] => issues.filter((issue) => !issue.site);

/** An issue there in both crawls that names other addresses than before */
export const OTHER_ADDRESSES = 'Still there, not the same addresses';

/** Whether an issue that is still there names other addresses than before */
export const addressesDiffer = ({ addresses }: Pick<PageIssueChange, 'addresses'>): boolean => addresses !== undefined && addedCount(addresses) + goneCount(addresses) > 0;

/** How many are known to have come, named or not */
export const addedCount = ({ added, addedUnnamed = 0 }: AddressChange): number => added.length + addedUnnamed;
export const goneCount = ({ gone, goneUnnamed = 0 }: AddressChange): number => gone.length + goneUnnamed;

const count = (n: number): string => n.toLocaleString('en-US');
const pagesOf = (n: number): string => `${count(n)} ${n === 1 ? 'page' : 'pages'}`;

/** What is said of a page whose HTML is the same in both audits and what was read from it is not, on every surface */
export const MEASUREMENT_CHANGED = 'the page did not change; the measurement did';

/** What is said of an issue on an address that shows no page now, on every surface */
export const NO_PAGE_NOW = 'no longer checked: the address shows no page now, which fixes nothing';

/** How many issues are no longer checked because their page is none now, site findings left out */
export const noLongerChecked = (issues: readonly RuleIssueChange[]): number => ownIssues(issues).reduce((sum, rule) => sum + rule.noPageNow, 0);

/** The same of the whole comparison, in a sentence; null when every page still is one */
export function noPageSentence({ noPage, issues }: { noPage: { pages: number; why: string } | null; issues: readonly RuleIssueChange[] }): string | null {
  if (!noPage) return null;
  const { pages, why } = noPage;
  const lost = noLongerChecked(issues);
  const had = lost > 0 ? ` ${count(lost)} ${lost === 1 ? 'issue' : 'issues'} ${pages === 1 ? 'it' : 'they'} had ${lost === 1 ? 'is' : 'are'} no longer checked, and not fixed.` : '';
  return `${count(pages)} ${pages === 1 ? 'address of both audits answers' : 'addresses of both audits answer'} 200 and ${pages === 1 ? 'shows' : 'show'} no page now.${had} ${pages === 1 ? 'What the audit says of it' : 'What the audit says of the first of them'}: ${why}.`;
}

/** What a rule's issue did on pages whose HTML is the same: "resolved on 8 pages"; null when it did nothing there */
export function sameHtmlWords({ sameHtml }: Pick<RuleIssueChange, 'sameHtml'>): string | null {
  if (!sameHtml) return null;
  const parts = ([['resolved', sameHtml.resolved], ['appeared', sameHtml.appeared], ['changed severity', sameHtml.severity]] as const).filter(([, pages]) => pages > 0);
  return parts.length > 0 ? parts.map(([word, pages]) => `${word} on ${pagesOf(pages)}`).join(', ') : null;
}

/**
 * Every part of a rule's change by its name, in one line: "79 resolved, 0
 * appeared, 7 not measured now, 27 still there. Pages with the issue: 113 before,
 * 27 after." Resolved and appeared are always there, a 0 too, and the parts add up
 * to the two totals.
 */
export function issueSummary(rule: RuleIssueChange): string {
  const lost = rule.noPageNow > 0 ? ` (${rule.noPageNow < rule.notMeasuredNow ? `${count(rule.noPageNow)} of them ` : ''}${NO_PAGE_NOW})` : '';
  const same = (pages: number | undefined, meaning: string) => (pages ? ` (${count(pages)} with the same HTML: ${meaning})` : '');
  const parts = [
    `${count(rule.resolved)} resolved${same(rule.sameHtml?.resolved, 'measured differently, not fixed')}`,
    `${count(rule.appeared)} appeared${same(rule.sameHtml?.appeared, 'measured differently, not new')}`,
    ...(
      [
        [rule.notMeasuredNow, `not measured now${lost}`],
        [rule.newlyMeasured, 'not measured before'],
        [rule.onNewPages, 'on new pages'],
        [rule.onBrokenPages, 'on addresses that now redirect or answer an error'],
        [rule.onGonePages, 'gone with a page that now redirects or answers an error'],
        [rule.onErrorPages, 'read from an error or a redirect before'],
        [rule.onUnseenPages, 'on pages not crawled this time'],
        [rule.stayed, 'still there'],
      ] as const
    ).flatMap(([pages, words]) => (pages > 0 ? [`${count(pages)} ${words}`] : [])),
  ];
  const unknown = rule.sameHtml?.unknown ? ` Not known on ${pagesOf(rule.sameHtml.unknown)} whether the HTML is the same.` : '';
  return `${parts.join(', ')}. Pages with the issue: ${count(rule.before)} before, ${count(rule.after)} after.${unknown}`;
}

/**
 * What differs though the HTML does not, in the words every surface uses; null
 * when nothing does.
 *
 * @param most - Values and rules named, of each
 */
export function measurementChanged({ sameHtml, issues }: { sameHtml: SameHtmlChanges; issues: readonly RuleIssueChange[] }, most = 3): string | null {
  if (sameHtml.pages === 0) return null;
  const rules = issues
    .flatMap((rule) => (rule.sameHtml ? [{ ruleId: rule.ruleId, words: sameHtmlWords(rule), pages: rule.sameHtml.resolved + rule.sameHtml.appeared + rule.sameHtml.severity }] : []))
    .filter(({ words }) => words !== null)
    .sort((a, b) => b.pages - a.pages);
  const named = [...sameHtml.values.slice(0, most).map(({ label, pages }) => `${label} differs on ${pagesOf(pages)}`), ...rules.slice(0, most).map(({ ruleId, words }) => `${ruleId} ${words}`)];
  const more = sameHtml.values.length + rules.length - named.length;
  return (
    `On ${pagesOf(sameHtml.pages)} the HTML is the same in both audits and what was read from it is not: ${MEASUREMENT_CHANGED}. ` +
    `${named.join('; ')}${more > 0 ? `; and ${more} more` : ''}. Such a difference comes from SEOmator's version or its settings. It is no edit and no fix, and an issue that appeared this way was there before.`
  );
}

/** Whether the issue itself came, went or changed on some page, beyond pages coming and going with it */
export const issueMoved = (rule: RuleIssueChange): boolean =>
  rule.appeared + rule.onBrokenPages + rule.resolved + rule.notMeasuredNow + rule.newlyMeasured + rule.worse + rule.lighter + (rule.addresses?.pages ?? 0) > 0;

/** Whether its count moved only because pages that have it are new, gone, not crawled this time, or were an error or a redirect before */
export const issueCarried = (rule: RuleIssueChange): boolean => !issueMoved(rule) && rule.before + rule.after > 2 * rule.stayed;

export type FactName =
  | 'answer'
  | 'status'
  | 'finalStatus'
  | 'redirect'
  | 'indexability'
  | 'canonical'
  | 'title'
  | 'description'
  | 'h1'
  | 'words'
  | 'sitemap';

/** One fact of a page, before and after. A null value means the page has none, never "not stored". */
export interface FactChange {
  fact: FactName;
  label: string;
  before: string | number | null;
  after: string | number | null;
  /** Why, for a value that has a reason ("noindex in a robots meta tag") */
  beforeReason?: string;
  afterReason?: string;
  /** The page's HTML is the same in both audits: it is read differently, and was not edited. Absent otherwise */
  sameHtml?: true;
}

/** A fact on the view of one page, which lists the ones that did not change too */
export interface FactRow extends FactChange {
  state: 'changed' | 'same' | 'not-compared';
  /** Why it is not compared; the values are then not given */
  why?: string;
}

/** A measured number that changed by more than its tolerance */
export interface MetricChange {
  metric: string;
  label: string;
  unit: MetricUnit;
  before: number;
  after: number;
  /** As on {@link FactChange} */
  sameHtml?: true;
}

export interface MetricRow extends Omit<MetricChange, 'before' | 'after'> {
  /** null: not measured in that crawl */
  before: number | null;
  after: number | null;
  /**
   * `moved`: different, and not counted as a change; `why` says why.
   * `not-measured`: one of the crawls has no reading, so nothing is said to have changed.
   */
  state: 'changed' | 'same' | 'moved' | 'not-measured';
  why?: string;
}

/** One issue on one page */
export interface PageIssueChange {
  ruleId: string;
  change: IssueChange;
  /** What the rule said in each crawl; null when it passed, did not run, or had no page */
  before: 'fail' | 'warn' | 'not-measured' | null;
  after: 'fail' | 'warn' | 'not-measured' | null;
  /**
   * The addresses that came and went, on an issue there in both crawls. In a
   * list of pages only when one did; on the view of one page always, both lists
   * empty when they are the same. Absent for a check that names no address
   */
  addresses?: AddressChange;
  /** It appeared, was resolved or changed severity, and the HTML the rule reads is the same in both audits: the measurement changed, not the page. Absent otherwise */
  sameHtml?: true;
  /** About the site, so not a change of this page and not counted as one. Absent otherwise */
  site?: true;
}

export interface PageIssueRow extends PageIssueChange {
  ruleName: string;
  /** What it is called as an issue: the headline of its fix. The dashboard's reads add it. */
  issueName?: string;
  categoryId: string;
  advisory: boolean;
  beforeMessage: string | null;
  afterMessage: string | null;
}

/** A page's place in the two crawls */
export type Presence = 'both' | 'new' | 'not-requested';

/** One page in the list of what changed */
export interface PageChange {
  url: string;
  presence: Presence;
  kinds: ChangeKind[];
  /** `audit_pages.id` in each crawl; null when it has no row there */
  pageId: number | null;
  previousPageId: number | null;
  /** What the URL itself answered in each crawl; null when it did not, was not asked, or was not stored */
  statusBefore: number | null;
  statusAfter: number | null;
  facts: FactChange[];
  metrics: MetricChange[];
  /** Every issue that is not simply still there: one that is, with other addresses, is listed too */
  issues: PageIssueChange[];
  /** Something in `facts`, `metrics`, `issues` or the main content differs though the page's HTML does not. Absent otherwise */
  sameHtml?: true;
}

export interface PageSide {
  pageId: number | null;
  state: PageState | null;
  /** What the URL itself answered */
  statusCode: number | null;
  /** Where its redirects ended, when it redirected */
  redirectedTo: string | null;
  render: RenderState | null;
  error: string | null;
}

/** Everything known about one page in the two crawls */
export interface PageComparison {
  url: string;
  presence: Presence;
  kinds: ChangeKind[];
  /** null when that crawl did not request it */
  before: PageSide | null;
  after: PageSide | null;
  /** Whether the main text was edited; null when it cannot be told */
  contentEdited: boolean | null;
  /** Whether the HTML as served is the same in both, but for what every request changes. Absent when it is not known: not stored in both, or the page answered differently */
  html?: 'same' | 'changed';
  /** Empty when either audit has no page data stored */
  facts: FactRow[];
  metrics: MetricRow[];
  issues: PageIssueRow[];
}

export interface PageChangeQuery {
  /** Only pages with one of these changes; omitted: with any change */
  kinds?: readonly ChangeKind[];
  /** Leave out pages with one of these changes: new URLs, when the later crawl simply went further */
  notKinds?: readonly ChangeKind[];
  /** List pages with one of these changes after all the others, so hundreds of new URLs do not stand before what changed */
  lastKinds?: readonly ChangeKind[];
  /** Pages without a change too */
  unchanged?: boolean;
  /** Pages this rule has an issue on, in either crawl */
  ruleId?: string;
  /** The same for any of several rules */
  ruleIds?: readonly string[];
  /** Only pages where something differs though their HTML does not */
  sameHtml?: boolean;
  /** With `ruleId` or `ruleIds`: only where the issue went this way */
  issue?: IssueChange;
  /** Text anywhere in the URL */
  search?: string;
  /** Default 100; -1 for all */
  limit?: number;
  offset?: number;
}

/** How many URLs each crawl requested and how many pages have each kind of change */
export interface PageChangeCounts {
  before: number;
  after: number;
  both: number;
  changed: number;
  kinds: Record<ChangeKind, number>;
}

// ─── Numbers ────────────────────────────────────────────────────────────────

/** How far a number has to move before it is called a change */
interface Tolerance {
  kind: 'vitals' | 'numbers';
  /** Least absolute difference */
  min: number;
  /** Least difference as a share of the larger value */
  share: number;
}

/**
 * The numbers whose movement counts as a change to a page. Counts read from
 * the HTML are exact; sizes and DOM nodes need 5% or 10%, because nonces and
 * counters move them on every load; vitals need 20% and a floor, because two
 * loads of the same page differ by that much.
 *
 * Every other stored number is shown on the page's own view and never makes a
 * page "changed": see {@link UNCOUNTED}.
 */
export const COUNTED_METRICS: Readonly<Record<string, Tolerance>> = {
  lcp_ms: { kind: 'vitals', min: 500, share: 0.2 },
  cls: { kind: 'vitals', min: 0.05, share: 0.2 },
  inp_ms: { kind: 'vitals', min: 50, share: 0.2 },
  fcp_ms: { kind: 'vitals', min: 300, share: 0.2 },
  ttfb_ms: { kind: 'vitals', min: 300, share: 0.2 },
  tbt_ms: { kind: 'vitals', min: 100, share: 0.2 },
  dom_nodes: { kind: 'numbers', min: 10, share: 0.05 },
  size_bytes: { kind: 'numbers', min: 1024, share: 0.1 },
  inline_js_bytes: { kind: 'numbers', min: 1024, share: 0.1 },
  inline_css_bytes: { kind: 'numbers', min: 1024, share: 0.1 },
  images: { kind: 'numbers', min: 1, share: 0 },
  headings: { kind: 'numbers', min: 1, share: 0 },
  h1_count: { kind: 'numbers', min: 1, share: 0 },
  internal_links: { kind: 'numbers', min: 1, share: 0 },
  external_links: { kind: 'numbers', min: 1, share: 0 },
  external_scripts: { kind: 'numbers', min: 1, share: 0 },
  external_stylesheets: { kind: 'numbers', min: 1, share: 0 },
  json_ld_blocks: { kind: 'numbers', min: 1, share: 0 },
};

const TIMED = 'differs on every run';
const LOADED = 'depends on what the browser happened to load';
const ELSEWHERE = 'depends on other pages of the crawl';

/** Why a number that moved is not counted. One not named here restates another. */
export const UNCOUNTED: Readonly<Record<string, string>> = {
  response_ms: TIMED,
  lcp_load_delay_ms: TIMED,
  lcp_load_ms: TIMED,
  lcp_render_delay_ms: TIMED,
  requests: LOADED,
  transfer_bytes: LOADED,
  decoded_bytes: LOADED,
  js_requests: LOADED,
  js_transfer_bytes: LOADED,
  css_requests: LOADED,
  css_transfer_bytes: LOADED,
  image_requests: LOADED,
  image_transfer_bytes: LOADED,
  font_requests: LOADED,
  font_transfer_bytes: LOADED,
  unused_js_bytes: LOADED,
  unused_css_bytes: LOADED,
  failed_requests: LOADED,
  console_errors: LOADED,
  js_errors: LOADED,
  inlinks: ELSEWHERE,
  followed_inbound_links: ELSEWHERE,
  depth: ELSEWHERE,
  similar_pages: ELSEWHERE,
  highest_similarity: ELSEWHERE,
  cert_days_left: 'counts down every day; the same for every page of a host',
};

/** Whether a number moved far enough to be called a change */
export function metricChanged(name: string, before: number, after: number): boolean {
  const tolerance = COUNTED_METRICS[name];
  if (!tolerance) return false;
  const moved = Math.abs(after - before);
  return moved > 0 && moved >= tolerance.min && moved >= tolerance.share * Math.max(Math.abs(before), Math.abs(after));
}

/** Why a number that differs is not called a change */
export function whyUncounted(name: string): string {
  const tolerance = COUNTED_METRICS[name];
  if (!tolerance) return UNCOUNTED[name] ?? 'shown for reference';
  return tolerance.kind === 'vitals' ? 'within what two loads of one page differ by' : 'too small a difference to count';
}

// ─── The site ───────────────────────────────────────────────────────────────

export interface DiffLine {
  kind: 'same' | 'added' | 'removed' | 'skipped';
  /** On `skipped`, how many unchanged lines are left out */
  text: string;
  /** Line number in each file, from 1 */
  before: number | null;
  after: number | null;
}

export interface RobotsChange {
  /**
   * `absent`: neither crawl found one. `not-compared`: a crawl could not read
   * it or did not store it, which is not the same as the file being removed.
   */
  state: 'same' | 'changed' | 'added' | 'removed' | 'absent' | 'not-compared';
  why?: string;
  /** Changed lines with three lines around them; empty unless the file changed */
  lines: DiffLine[];
  linesAdded: number;
  linesRemoved: number;
}

export interface SitemapUrls {
  total: number;
  /** The first of them, as many as were asked for */
  urls: string[];
  /** Why some of them may not be real, when a crawl did not read every sitemap */
  uncertain?: string;
}

export interface SitemapChange {
  state: 'compared' | 'not-compared';
  why?: string;
  /** URLs the sitemaps listed in each crawl; null when not stored */
  before: number | null;
  after: number | null;
  added: SitemapUrls;
  removed: SitemapUrls;
}

export interface SiteChanges {
  robots: RobotsChange;
  sitemap: SitemapChange;
}

/**
 * What an address that stopped being a page does now, as "redirects to X" or
 * "answers 404"; null when it did not stop, or that is not known.
 */
export function answerNow(page: PageComparison | PageChange): string | null {
  if (!page.kinds.includes('gone')) return null;
  const after = 'after' in page ? page.after : null;
  const status = 'statusAfter' in page ? page.statusAfter : (after?.statusCode ?? null);
  const fact = (name: FactName) => page.facts.find((row) => row.fact === name)?.after ?? null;
  const answer = fact('answer');
  if (after?.state === 'redirect-loop' || answer === 'redirect loop') return 'redirects in a loop';
  const to = after?.redirectedTo ?? fact('redirect');
  if (after?.state === 'off-host' || answer === 'redirects to another site') return `redirects to another site${to ? `, ${to}` : ''}`;
  if (status === null) return null;
  if (to || (status >= 300 && status < 400)) {
    const end = Number(fact('finalStatus'));
    return `redirects${to ? ` to ${to}` : ''}${end >= 400 ? `, which answers ${end}` : ''}`;
  }
  return status >= 500 ? `answers ${status}, a server error` : status >= 400 ? `answers ${status}` : null;
}

/** The label of a kind of issue change on one page: it says what the address does now, or that the `issue` names others */
export function issueChangeLabel(change: IssueChange, page: PageComparison | PageChange, issue?: Pick<PageIssueChange, 'addresses'>): string {
  if (change === 'stayed' && issue && addressesDiffer(issue)) return OTHER_ADDRESSES;
  const now = change === 'broken-page' || change === 'gone' ? answerNow(page) : null;
  if (now) return change === 'gone' ? `Gone (the address now ${now})` : `On a changed address (it now ${now})`;
  return ISSUE_CHANGES.find((known) => known.change === change)!.label;
}
