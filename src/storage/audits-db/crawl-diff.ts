/**
 * What changed between two audits: every page's facts and numbers, and what
 * became of every issue on every page. The one query layer behind `seomator
 * compare`, the dashboard and the desktop app.
 *
 * Worked out in SQL, once per pair, into temporary tables of the connection:
 * neither audit is loaded into memory, and a list can then be filtered and
 * paged without reading either audit again. `audits.db` itself is not written.
 *
 * Five rules everything here keeps:
 * - a page that is gone, was not requested or gave no answer is never a fix;
 * - a finding read from an error page, or from the page a URL redirected to,
 *   is about that answer: it is not fixed by the page that is there now;
 * - a value that was not measured or not stored is never a change, and never
 *   "unchanged" either;
 * - an issue there in both crawls is the same one, unless the check names broken
 *   addresses and they are not the same (`address-diff.ts`). Its message says nothing;
 * - a finding about the site (`src/audit/site-findings.ts`) is compared once for the
 *   site. It is on every page, and makes none of them "changed".
 *
 * Where the HTML of a page is the same in both and what was read from it is not,
 * it says so (`same-html.ts`): the page did not change, the measurement did.
 *
 * Pages are matched by URL. Two audits of one page each are about the same page
 * however its address was written (`one-page.ts`). An audit from before schema 10 has a row per rule
 * per page and no page facts: its issues are compared page by page, and its
 * facts are not.
 */
import type Database from 'better-sqlite3';
import { hashUrl } from '../utils/hash.js';
import type { HtmlStore } from '../html-store.js';
import { extend, foldText } from './page-explorer.js';
import {
  CHANGE_KINDS,
  COUNTED_METRICS,
  SITE_FINDING_FATES,
  addedCount,
  addressesDiffer,
  metricChanged,
  whyUncounted,
  type ChangeKind,
  type FactChange,
  type FactName,
  type FactRow,
  type IssueChange,
  type MetricChange,
  type MetricRow,
  type PageChange,
  type PageChangeCounts,
  type PageChangeQuery,
  type PageComparison,
  type PageIssueChange,
  type PageIssueRow,
  type PageSide,
  type RuleAddressChange,
  type RuleIssueChange,
  type RuleSameHtml,
  type SharedPages,
  type SameHtmlChanges,
  type SiteFindingChange,
  type SiteFindingFate,
  type SiteFindingSide,
  issueSummary,
} from './crawl-diff-model.js';
import { addressChanges, brokenBefore, linksAtMost, namesAddresses, openNow, type AddressChanges } from './address-diff.js';
import { getAuditById } from './audits.js';
import { looseKey, ofOnePage } from './one-page.js';
import { hasRuleCounts } from './page-store.js';
import { SameHtml, pagePairs, ruleReads, valueReads, type PagePair, type ReadFrom, type Same } from './same-html.js';
import { ERROR_PAGE_RULES } from '../../pages/error-pages.js';
import { REDIRECT_RULES } from '../../pages/redirect-pages.js';
import { saysNoPage } from '../../pages/no-page-messages.js';
import { CONTENT_RULES } from '../../audit/page-rules.js';
import { SITE_FINDINGS, isSiteFinding, namedBy } from '../../audit/site-findings.js';
import { sameWords } from '../../rules/count.js';
import { PAGE_METRICS } from '../../pages/page-metrics.js';
import { METRICS, getPageFindings, getPageMetrics, getPagesById, type StoredPageRow } from './pages.js';

const BIT = Object.fromEntries(CHANGE_KINDS.map(({ kind }, index) => [kind, 1 << index])) as Record<ChangeKind, number>;
const maskOf = (kinds: readonly ChangeKind[]): number => kinds.reduce((mask, kind) => mask | BIT[kind], 0);
const tierMask = (tier: number): number => maskOf(CHANGE_KINDS.filter((k) => k.tier === tier).map(({ kind }) => kind));
const TIER_SQL = `CASE WHEN p.kinds & ${tierMask(1)} THEN 1 WHEN p.kinds & ${tierMask(2)} THEN 2 WHEN p.kinds THEN 3 ELSE 4 END`;
const kindsOf = (mask: number): ChangeKind[] => CHANGE_KINDS.filter(({ kind }) => mask & BIT[kind]).map(({ kind }) => kind);

/** The kind of change an issue that moved gives its page */
const ISSUE_KINDS = [
  ['appeared', 'issues-appeared'],
  ['resolved', 'issues-resolved'],
  ['worse', 'issues-severity'],
  ['lighter', 'issues-severity'],
] as const satisfies ReadonlyArray<readonly [IssueChange, ChangeKind]>;

/** What can become of an issue on a page both crawls read: only there can the measurement be what changed */
const MOVES = ISSUE_KINDS.map(([change]) => change);
/** The kinds of change that a value read from the HTML gives a page */
const READ_KINDS: readonly ChangeKind[] = ['title', 'description', 'h1', 'words', 'content', 'numbers'];

/** Pages where something read from the HTML differs, and on which of them the HTML does not */
interface Measured {
  /** Rule and page of every issue that moved with the HTML the same */
  issues: ReadonlySet<string>;
  /** The names of facts and numbers, by page; `content` is the main text */
  values: ReadonlyMap<number, ReadonlySet<string>>;
  pages: ReadonlySet<number>;
  rules: ReadonlyMap<string, RuleSameHtml>;
  summary: SameHtmlChanges;
}

const issueKey = (pid: number, ruleId: string): string => `${pid} ${ruleId}`;

/** What a finding's status is worth when one rule reports a page twice */
const RANKED: Array<PageIssueChange['before']> = ['not-measured', 'warn', 'fail'];
const statusOfRank = (rank: number | null): PageIssueChange['before'] => (rank === null ? null : (RANKED[rank] ?? null));

/** Pairs whose tables a connection keeps; the oldest is dropped */
const KEPT_PAIRS = 3;
/** Pages whose facts are compared at a time */
const BATCH = 500;

interface AuditRef {
  id: number;
  /** Stored since schema 10: has pages, counts and findings */
  counted: boolean;
  /** Its own address of the only page of the pair, which is listed by the later audit's: see `one-page.ts` */
  storedAs?: string;
}

/** Where each audit's rows of a page are: by the address it stored */
const storedUrl = ({ storedAs }: AuditRef, url: string): string => storedAs ?? url;

const labels = new Map(METRICS.map((metric) => [metric.name, metric]));
const COUNTED = Object.keys(COUNTED_METRICS);

// ─── Facts ──────────────────────────────────────────────────────────────────

const LABELS: Record<FactName, string> = {
  answer: 'Answer',
  status: 'Status code',
  finalStatus: 'Status after redirects',
  redirect: 'Redirects to',
  indexability: 'Indexability',
  canonical: 'Canonical',
  title: 'Title',
  description: 'Meta description',
  h1: 'H1',
  words: 'Words of main content',
  sitemap: 'In sitemap',
};

const KIND_OF: Record<FactName, ChangeKind> = {
  answer: 'status',
  status: 'status',
  finalStatus: 'status',
  redirect: 'redirect',
  indexability: 'indexability',
  canonical: 'canonical',
  title: 'title',
  description: 'description',
  h1: 'h1',
  words: 'words',
  sitemap: 'sitemap',
};

const ANSWERS: Record<StoredPageRow['state'], string> = {
  audited: 'answered',
  redirect: 'answered',
  error: 'no answer',
  'rate-limited': 'rate-limited',
  'redirect-loop': 'redirect loop',
  'off-host': 'redirects to another site',
  'not-html': 'a file, not a page',
};

const answered = (page: StoredPageRow): boolean => page.state !== 'error' && page.state !== 'rate-limited';
const endOf = (page: StoredPageRow): string => page.finalUrl ?? page.url;
/** Ended at one address, or at two spellings of it when the page was asked for by two */
const sameEnd = (a: StoredPageRow, b: StoredPageRow): boolean => endOf(a) === endOf(b) || (a.url !== b.url && looseKey(endOf(a)) === looseKey(endOf(b)));
/** Served as a page. An unknown status is not held against it: the audit was stored without page facts */
const served = (page: StoredPageRow): boolean =>
  page.state === 'audited' && (page.statusCode === null || (page.statusCode >= 200 && page.statusCode <= 299));
/** The document was read: a page stored by its URL alone has nothing to compare */
const wasRead = (page: StoredPageRow): boolean => page.state === 'audited' && page.wordCount !== null;
/**
 * Served from its own address, or from the same one as in the other crawl. Otherwise what it holds is another page's.
 * An audit from before `redirect` rows read the page a URL leads to; beside such a row, that is another page's too
 */
const isItself = (page: StoredPageRow, other: StoredPageRow): boolean =>
  served(page) && !(page.redirects > 0 && (other.state === 'redirect' || !sameEnd(page, other)));

/** Whether each crawl's sitemap list is known to be all of it */
interface SitemapsRead {
  before: boolean;
  after: boolean;
}

/** Every fact of a page that both crawls asked for. The kinds of change are read off these rows. */
function compareFacts(was: StoredPageRow, now: StoredPageRow, sitemaps: SitemapsRead): FactRow[] {
  const rows: FactRow[] = [];
  const add = (fact: FactName, before: string | number | null, after: string | number | null, reasons: Partial<FactChange> = {}) =>
    rows.push({ fact, label: LABELS[fact], before, after, ...reasons, state: before === after ? 'same' : 'changed' });
  const skip = (fact: FactName, why: string) => rows.push({ fact, label: LABELS[fact], before: null, after: null, state: 'not-compared', why });

  if (ANSWERS[was.state] !== ANSWERS[now.state] && !(answered(was) && !answered(now))) {
    add('answer', ANSWERS[was.state], ANSWERS[now.state], {
      ...(was.error && { beforeReason: was.error }),
      ...(now.error && { afterReason: now.error }),
    });
  }
  if (was.firstStatus === null || now.firstStatus === null) {
    const side = now.firstStatus === null ? now : was;
    skip('status', answered(side) ? 'not stored' : `no answer in the ${side === now ? 'later' : 'earlier'} crawl${side.error ? `: ${side.error}` : ''}`);
  } else if (was.url !== now.url && (was.redirects > 0) !== (now.redirects > 0)) {
    // One of the two addresses redirects to the other: no change of the page
    for (const fact of ['status', 'redirect'] as const) skip(fact, `asked for as ${was.url} and as ${now.url}`);
    if (was.statusCode !== null && now.statusCode !== null) add('finalStatus', was.statusCode, now.statusCode);
  } else {
    add('status', was.firstStatus, now.firstStatus);
    if ((was.redirects > 0 || now.redirects > 0) && was.statusCode !== null && now.statusCode !== null) add('finalStatus', was.statusCode, now.statusCode);
    if (was.url !== now.url && was.redirectTarget !== null && now.redirectTarget !== null && looseKey(was.redirectTarget) === looseKey(now.redirectTarget)) {
      skip('redirect', `asked for as ${was.url} and as ${now.url}`);
    } else if (was.redirectTarget !== null || now.redirectTarget !== null) add('redirect', was.redirectTarget, now.redirectTarget);
  }

  const content: FactName[] = ['indexability', 'canonical', 'title', 'description', 'h1', 'words'];
  const whyNot = !answered(was) || !answered(now)
    ? 'one of the crawls got no answer'
    : !isItself(was, now) || !isItself(now, was)
      ? 'the URL was not a page of its own in both crawls'
      : !wasRead(was) || !wasRead(now)
        ? 'not stored'
        : null;
  if (whyNot) {
    for (const fact of content) skip(fact, whyNot);
  } else {
    add('indexability', was.indexability, now.indexability, {
      ...(was.indexabilityReason && { beforeReason: was.indexabilityReason }),
      ...(now.indexabilityReason && { afterReason: now.indexabilityReason }),
    });
    add('canonical', was.canonical, now.canonical);
    add('title', was.title, now.title);
    add('description', was.description, now.description);
    add('h1', was.h1, now.h1);
    // The count moves with a "3 minutes ago" that the hash leaves out
    if (was.wordCount !== now.wordCount && was.mainHash !== null && was.mainHash === now.mainHash) {
      skip('words', `${was.wordCount} and ${now.wordCount}, with the same text: only dates or counters differ`);
    } else add('words', was.wordCount, now.wordCount);
  }

  if (was.inSitemap === null || now.inSitemap === null) skip('sitemap', 'a crawl read no sitemap, or did not store it');
  else if (was.inSitemap !== now.inSitemap && !(was.inSitemap ? sitemaps.after : sitemaps.before)) {
    skip('sitemap', `the ${was.inSitemap ? 'later' : 'earlier'} crawl did not read every sitemap`);
  } else add('sitemap', was.inSitemap ? 'yes' : 'no', now.inSitemap ? 'yes' : 'no');
  return rows;
}

/** Whether the main text was edited; null when either crawl has no hash of it to compare */
function contentEdited(was: StoredPageRow, now: StoredPageRow): boolean | null {
  if (!isItself(was, now) || !isItself(now, was) || was.mainHash === null || now.mainHash === null) return null;
  return was.mainHash !== now.mainHash;
}

function changesOf(facts: readonly FactRow[]): FactChange[] {
  return facts.filter((row) => row.state === 'changed').map(({ state: _state, why: _why, ...change }) => change);
}

/** Numbers describe the page itself: not compared when the address served another page */
const numbersCompare = (was: StoredPageRow, now: StoredPageRow): boolean =>
  isItself(was, now) && isItself(now, was) && wasRead(was) && wasRead(now);

const COLUMN_OF = {
  lcp_ms: 'lcpMs', cls: 'cls', inp_ms: 'inpMs', fcp_ms: 'fcpMs', ttfb_ms: 'ttfbMs', tbt_ms: 'tbtMs',
  dom_nodes: 'domNodes', size_bytes: 'sizeBytes', images: 'images', external_links: 'externalLinks',
} as const satisfies Record<string, keyof StoredPageRow>;

const metricChange = (metric: string, before: number, after: number): MetricChange => ({
  metric,
  label: labels.get(metric)?.label ?? metric,
  unit: labels.get(metric)?.unit ?? 'count',
  before,
  after,
});

// ─── The tables of a pair ───────────────────────────────────────────────────

/** An audit's URLs in crawl order, whichever way it is stored */
function pagesSql({ counted }: AuditRef): string {
  return counted
    ? `SELECT url, id, MIN(position) AS position, state, first_status, status_code, redirects, COALESCE(final_url, url) AS ends
       FROM audit_pages WHERE audit_id = ? GROUP BY url`
    : `SELECT page_url AS url, NULL AS id, MIN(id) AS position, 'audited' AS state, NULL AS first_status, NULL AS status_code, 0 AS redirects, page_url AS ends
       FROM audit_results WHERE audit_id = ? GROUP BY page_url`;
}

const SCORED = (p: string) => `${p}.state IN ('audited', 'redirect', 'redirect-loop')`;
/** Answered, and stored as the crawl saw it rather than by its URL alone */
const KNOWN = (p: string) => `(${p}.state = 'audited' AND ${p}.status_code IS NOT NULL)`;
const ERRORED = (p: string) => `(${p}.state = 'audited' AND COALESCE(${p}.status_code, 0) >= 400)`;
const ANSWERED = (p: string) => `${p}.state NOT IN ('error', 'rate-limited')`;
/** `isItself()` above, for a page that may be missing from the other crawl */
const ITSELF = (p: string, other: string) =>
  `(${p}.state = 'audited' AND (${p}.status_code IS NULL OR ${p}.status_code BETWEEN 200 AND 299)
    AND NOT (${p}.redirects > 0 AND ${other}.url IS NOT NULL AND (${other}.state = 'redirect' OR ${p}.ends <> ${other}.ends)))`;
/** The rules that did not run on the row: all but those on the redirect */
const NOT_RUN = (side: 'now' | 'was') => `(p.${side}_redirect AND NOT r.on_redirects)`;

/** Answered with a page, or an error that said so, and with neither now. What is about the site is true whatever the address shows */
const LOST = '(p.now_instead IS NOT NULL AND p.was_instead IS NULL AND NOT r.about_site)';

/**
 * Note on each page that answered with no page (an error screen with status
 * 200, a feed, a document that only sends on) why it is none. Every check of
 * content says so there, so one of them that ran is enough. An audit without
 * any (`--categories perf`), or from before they did, has none of these, and
 * compares without it.
 */
function markNoPages(db: Database.Database, t: string, side: 'now' | 'was', audit: AuditRef): void {
  if (!audit.counted) return;
  const ref = db
    .prepare(`SELECT ${side}_ref FROM ${t}_rules WHERE ${side}_ref IS NOT NULL AND rule_id IN (SELECT value FROM json_each(?)) ORDER BY rule_id = 'core-title-present' DESC, n LIMIT 1`)
    .pluck()
    .get(JSON.stringify([...CONTENT_RULES])) as number | undefined;
  if (ref === undefined) return;
  const said = db.prepare(`SELECT page_id, message FROM audit_findings WHERE rule_ref = ? AND status = 'not-measured' AND reason = 'not-applicable'`).all(ref) as Array<{ page_id: number; message: string }>;
  const mark = db.prepare(`UPDATE ${t}_pages SET ${side}_instead = ? WHERE ${side}_id = ?`);
  for (const { page_id, message } of said) if (saysNoPage(message)) mark.run(message, page_id);
}

/** The earlier audit's pages; the one page of a pair that wrote its address in two ways, by the later audit's */
function respelledPages(db: Database.Database, now: AuditRef, was: AuditRef): { sql: string; params: string[] } {
  const sql = pagesSql(was);
  if (was.storedAs === undefined) return { sql, params: [] };
  const [after, before] = [now, was].map((audit) => db.prepare(pagesSql(audit)).get(audit.id) as { url: string; ends: string });
  const ends = looseKey(before!.ends) === looseKey(after!.ends) ? after!.ends : before!.ends;
  return { sql: `SELECT ? AS url, id, position, state, first_status, status_code, redirects, ? AS ends FROM (${sql})`, params: [after!.url, ends] };
}

function build(db: Database.Database, t: string, now: AuditRef, was: AuditRef): { site: SiteRow[]; addresses: AddressChanges } {
  const run = (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params);

  // Every URL of either crawl, the later one's first
  run(`CREATE TEMP TABLE ${t}_pages (
    pid INTEGER PRIMARY KEY, url TEXT NOT NULL, now_id INTEGER, was_id INTEGER,
    now_status INTEGER, was_status INTEGER,
    now_there INTEGER NOT NULL, now_answered INTEGER NOT NULL, now_scored INTEGER NOT NULL, now_self INTEGER NOT NULL,
    was_there INTEGER NOT NULL, was_scored INTEGER NOT NULL, was_self INTEGER NOT NULL,
    now_audited INTEGER NOT NULL, was_audited INTEGER NOT NULL, now_error INTEGER NOT NULL, was_error INTEGER NOT NULL,
    now_redirect INTEGER NOT NULL, was_redirect INTEGER NOT NULL,
    now_instead TEXT, was_instead TEXT,
    kinds INTEGER NOT NULL DEFAULT 0
  )`);
  const columns = `url, now_id, was_id, now_status, was_status, now_there, now_answered, now_scored, now_self, was_there, was_scored, was_self, now_audited, was_audited, now_error, was_error, now_redirect, was_redirect`;
  const wasPages = respelledPages(db, now, was);
  run(
    `INSERT INTO ${t}_pages (${columns})
     WITH n AS MATERIALIZED (${pagesSql(now)}), w AS MATERIALIZED (${wasPages.sql})
     SELECT * FROM (
       SELECT n.url, n.id, w.id, n.first_status, w.first_status, 1, ${ANSWERED('n')}, ${SCORED('n')}, ${ITSELF('n', 'w')},
         w.url IS NOT NULL, COALESCE(${SCORED('w')}, 0), COALESCE(${ITSELF('w', 'n')}, 0),
         ${KNOWN('n')}, COALESCE(${KNOWN('w')}, 0), ${ERRORED('n')}, COALESCE(${ERRORED('w')}, 0),
         n.state = 'redirect', COALESCE(w.state = 'redirect', 0)
       FROM n LEFT JOIN w ON w.url = n.url ORDER BY n.position
     )
     UNION ALL
     SELECT * FROM (
       SELECT w.url, NULL, w.id, NULL, w.first_status, 0, 0, 0, 0, 1, ${SCORED('w')}, ${ITSELF('w', 'n')}, 0, ${KNOWN('w')}, 0, ${ERRORED('w')}, 0, w.state = 'redirect'
       FROM w LEFT JOIN n ON n.url = w.url WHERE n.url IS NULL ORDER BY w.position
     )`,
    now.id,
    ...wasPages.params,
    was.id
  );
  run(`CREATE UNIQUE INDEX temp.${t}_pages_url ON ${t}_pages (url)`);

  // Every rule of either. "quiet" says that no finding on a page means it passed
  // there: the passes and the findings add up to the pages scored. Without
  // that, silence is "not measured", never a pass.
  run(`CREATE TEMP TABLE ${t}_rules (
    n INTEGER PRIMARY KEY, rule_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL, advisory INTEGER NOT NULL,
    on_errors INTEGER NOT NULL DEFAULT 0, on_redirects INTEGER NOT NULL DEFAULT 0, about_site INTEGER NOT NULL DEFAULT 0, now_ref INTEGER, was_ref INTEGER, now_quiet INTEGER NOT NULL DEFAULT 0, was_quiet INTEGER NOT NULL DEFAULT 0
  )`);
  const rulesSql = ({ counted }: AuditRef) =>
    counted
      ? 'SELECT rule_id, rule_name, category_id, advisory, position FROM audit_rules WHERE audit_id = ?'
      : `SELECT rule_id, MAX(rule_name), MAX(category_id), MAX(COALESCE(advisory, 0)), MIN(id) FROM audit_results WHERE audit_id = ? GROUP BY rule_id`;
  for (const audit of [now, was]) {
    run(
      `INSERT OR IGNORE INTO ${t}_rules (rule_id, name, category, advisory)
       SELECT rule_id, rule_name, category_id, advisory FROM (${audit.counted ? rulesSql(audit) : `SELECT 0 AS rule_id, 0 AS rule_name, 0 AS category_id, 0 AS advisory, 0 AS position WHERE 0 UNION ALL ${rulesSql(audit)}`}) ORDER BY position`,
      audit.id
    );
  }

  run(`UPDATE ${t}_rules SET on_errors = 1 WHERE rule_id IN (SELECT value FROM json_each(?))`, JSON.stringify([...ERROR_PAGE_RULES]));
  run(`UPDATE ${t}_rules SET on_redirects = 1 WHERE rule_id IN (SELECT value FROM json_each(?))`, JSON.stringify([...REDIRECT_RULES]));
  run(`UPDATE ${t}_rules SET about_site = 1 WHERE rule_id IN (SELECT value FROM json_each(?))`, JSON.stringify(Object.keys(SITE_FINDINGS)));

  // A page's result for each rule that did not pass it: 0 not measured, 1 warned, 2 failed
  for (const [side, audit] of [['now', now], ['was', was]] as const) {
    run(`CREATE TEMP TABLE ${t}_${side} (n INTEGER NOT NULL, pid INTEGER NOT NULL, rank INTEGER NOT NULL, PRIMARY KEY (n, pid)) WITHOUT ROWID`);
    if (audit.counted) {
      run(`UPDATE ${t}_rules SET ${side}_ref = (SELECT id FROM audit_rules r WHERE r.audit_id = ? AND r.rule_id = ${t}_rules.rule_id)`, audit.id);
      // `position` is the page's, and in the index: the findings themselves, with their details, are not read
      run(`CREATE TEMP TABLE ${t}_at (position INTEGER PRIMARY KEY, pid INTEGER NOT NULL)`);
      run(`INSERT INTO ${t}_at SELECT p.position, t.pid FROM audit_pages p JOIN ${t}_pages t ON ${audit.storedAs === undefined ? 't.url = p.url' : 't.was_id = p.id'} WHERE p.audit_id = ?`, audit.id);
      run(
        `INSERT INTO ${t}_${side}
         SELECT r.n, a.pid, MAX(CASE f.status WHEN 'fail' THEN 2 WHEN 'warn' THEN 1 ELSE 0 END)
         FROM ${t}_rules r CROSS JOIN audit_findings f ON f.rule_ref = r.${side}_ref CROSS JOIN ${t}_at a ON a.position = f.position
         GROUP BY r.n, a.pid`
      );
      run(`DROP TABLE ${t}_at`);
      // Error pages answer to the rules in `error-pages.ts` alone. An audit from
      // before that has findings of other rules on them, and counts them for all
      const errorsRead = db
        .prepare(`SELECT EXISTS (SELECT 1 FROM ${t}_${side} o JOIN ${t}_rules r ON r.n = o.n JOIN ${t}_pages p ON p.pid = o.pid WHERE p.${side}_error AND NOT r.on_errors)`)
        .pluck()
        .get() as number;
      const ran = `((p.${side}_audited AND (${errorsRead} OR NOT p.${side}_error OR ${t}_rules.on_errors)) OR (p.${side}_redirect AND ${t}_rules.on_redirects))`;
      run(
        `UPDATE ${t}_rules SET ${side}_quiet = 1 WHERE EXISTS (
           SELECT 1 FROM audit_rules r WHERE r.id = ${side}_ref AND r.pass_pages + (
               SELECT COUNT(*) FROM ${t}_${side} o JOIN ${t}_pages p ON p.pid = o.pid WHERE o.n = ${t}_rules.n AND ${ran}
             ) >= (SELECT COUNT(*) FROM ${t}_pages p WHERE ${ran})
         )`
      );
    } else {
      run(
        `INSERT INTO ${t}_${side}
         SELECT r.n, p.pid, MAX(CASE WHEN COALESCE(a.weight, 1) = 0 OR a.status = 'not-measured' THEN 0 WHEN a.status = 'fail' THEN 2 ELSE 1 END)
         FROM audit_results a JOIN ${t}_rules r ON r.rule_id = a.rule_id JOIN ${t}_pages p ON ${audit.storedAs === undefined ? 'p.url = a.page_url' : 'p.was_there'}
         WHERE a.audit_id = ? AND (a.status <> 'pass' OR a.weight = 0)
         GROUP BY r.n, p.pid`,
        audit.id
      );
      run(
        `UPDATE ${t}_rules SET ${side}_quiet = 1 WHERE rule_id IN (
           SELECT rule_id FROM audit_results WHERE audit_id = ? GROUP BY rule_id
           HAVING COUNT(DISTINCT page_url) >= (SELECT COUNT(*) FROM ${t}_pages WHERE ${side}_audited)
         )`,
        audit.id
      );
    }
  }

  for (const [side, audit] of [['now', now], ['was', was]] as const) markNoPages(db, t, side, audit);

  const site = siteRows(db, t);

  // What became of each issue. The order of the cases is the meaning: whether
  // the page can be compared at all is settled before the rule is asked. An
  // error screen passes what it has nothing of, such as images without an alt:
  // where the page is gone, a pass and a lighter result are no fix.
  run(`CREATE TEMP TABLE ${t}_issues (n INTEGER NOT NULL, pid INTEGER NOT NULL, change TEXT NOT NULL, was INTEGER, now INTEGER, PRIMARY KEY (n, pid)) WITHOUT ROWID`);
  run(
    `INSERT INTO ${t}_issues
     SELECT i.n, i.pid,
       CASE
         WHEN i.now > 0 AND i.was > 0 THEN CASE WHEN i.now > i.was THEN 'worse' WHEN i.now < i.was AND NOT ${LOST} THEN 'lighter' ELSE 'stayed' END
         WHEN i.now > 0 THEN CASE
           WHEN NOT p.was_there THEN 'new-page'
           WHEN NOT p.was_scored THEN 'measured-now'
           WHEN p.now_self AND NOT p.was_self THEN 'new-page'
           WHEN i.was = 0 OR NOT r.was_quiet OR ${NOT_RUN('was')} THEN 'measured-now'
           WHEN p.was_self AND NOT p.now_self THEN 'broken-page'
           ELSE 'appeared' END
         ELSE CASE
           WHEN NOT p.now_there OR NOT p.now_answered THEN 'not-seen'
           WHEN NOT p.now_scored OR (p.was_self AND NOT p.now_self) THEN 'gone'
           WHEN NOT p.was_self AND (NOT r.on_errors OR ${NOT_RUN('now')}) THEN 'was-error'
           WHEN i.now = 0 OR NOT r.now_quiet OR ${LOST} THEN 'not-measured-now'
           ELSE 'resolved' END
       END,
       i.was, i.now
     FROM (
       SELECT o.n, o.pid, b.rank AS was, o.rank AS now FROM ${t}_now o LEFT JOIN ${t}_was b ON b.n = o.n AND b.pid = o.pid
       UNION ALL
       SELECT b.n, b.pid, b.rank, NULL FROM ${t}_was b LEFT JOIN ${t}_now o ON o.n = b.n AND o.pid = b.pid WHERE o.n IS NULL
     ) i
     CROSS JOIN ${t}_rules r ON r.n = i.n
     CROSS JOIN ${t}_pages p ON p.pid = i.pid
     WHERE i.now > 0 OR i.was > 0`
  );
  run(`DROP TABLE ${t}_now`);
  run(`DROP TABLE ${t}_was`);
  run(`CREATE INDEX temp.${t}_issues_page ON ${t}_issues (pid)`);

  run(`UPDATE ${t}_pages SET kinds = CASE
      WHEN NOT was_there THEN ${BIT.new}
      WHEN was_scored AND (NOT now_there OR NOT now_answered) THEN ${BIT['not-seen']}
      WHEN was_self AND NOT now_self THEN ${BIT.gone}
      ELSE 0 END`);
  for (const [change, kind] of ISSUE_KINDS) {
    run(`UPDATE ${t}_pages SET kinds = kinds | ${BIT[kind]} WHERE pid IN (SELECT i.pid FROM ${t}_issues i JOIN ${t}_rules r ON r.n = i.n WHERE i.change = '${change}' AND NOT r.about_site)`);
  }
  const addresses = addressChanges(db, t, now, was);
  const mark = db.prepare(`UPDATE ${t}_pages SET kinds = kinds | ${BIT['issues-addresses']} WHERE pid = ?`);
  for (const pages of addresses.values()) for (const [pid, change] of pages) if (addressesDiffer({ addresses: change })) mark.run(pid);
  if (now.counted && was.counted) markFacts(db, t, sitemapsRead(db, now.id, was.id));
  run(`CREATE INDEX temp.${t}_pages_kinds ON ${t}_pages (kinds)`);
  return { site, addresses };
}

/** What one site finding came to on the pages of one host in the two crawls */
interface SiteRow {
  n: number;
  host: string;
  now: SiteTally;
  was: SiteTally;
}

interface SiteTally {
  /** Pages of the host the rule could run on; error pages and redirects answer to other rules */
  pages: number;
  /** Of those, not measured */
  unmeasured: number;
  /** Pages it warned or failed on */
  affected: number;
  /** 0 not measured, 1 warned, 2 failed; null when no page has a finding */
  rank: number | null;
  /** The first page with the worst of them, whose answer stands for the host's */
  pid: number | null;
}

/** More than any crawl has pages: a rank and a page id in one number */
const RANK = 1e9;

/**
 * Every rule about the site with an issue in either crawl, host by host, since
 * each host of a crawl has its own robots.txt and sitemaps. `www.` is the same
 * site. Read before the results that are not issues are dropped.
 */
function siteRows(db: Database.Database, t: string): SiteRow[] {
  db.function('site_host', { deterministic: true }, (url) => {
    try {
      return new URL(String(url)).host.replace(/^www\./, '');
    } catch {
      return String(url);
    }
  });
  const rows = new Map<string, SiteRow>();
  db.prepare(`CREATE TEMP TABLE ${t}_hosts AS SELECT pid, site_host(url) AS host, now_scored AND NOT now_error AND NOT now_redirect AS now_ran, was_scored AND NOT was_error AND NOT was_redirect AS was_ran FROM ${t}_pages`).run();
  const rules = db.prepare(`SELECT n FROM ${t}_rules WHERE about_site`).pluck().all() as number[];
  for (const side of ['now', 'was'] as const) {
    const hosts = db.prepare(`SELECT host, SUM(${side}_ran) AS pages FROM ${t}_hosts GROUP BY host`).all() as Array<{ host: string; pages: number }>;
    for (const { host, pages } of hosts) {
      for (const n of rules) {
        const row = rows.get(`${n} ${host}`) ?? { n, host, now: NO_TALLY, was: NO_TALLY };
        rows.set(`${n} ${host}`, { ...row, [side]: { ...NO_TALLY, pages } });
      }
    }
    const found = db
      .prepare(
        `SELECT o.n, h.host, MAX(o.rank * ${RANK} - o.pid) AS worst, SUM(o.rank = 0) AS unmeasured, SUM(o.rank > 0) AS affected
         FROM ${t}_${side} o JOIN ${t}_hosts h ON h.pid = o.pid WHERE o.n IN (SELECT n FROM ${t}_rules WHERE about_site) GROUP BY o.n, h.host`
      )
      .all() as Array<{ n: number; host: string; worst: number; unmeasured: number; affected: number }>;
    for (const { n, host, worst, unmeasured, affected } of found) {
      const rank = Math.ceil(worst / RANK) + 0;
      Object.assign(rows.get(`${n} ${host}`)![side], { unmeasured, affected, rank, pid: rank * RANK - worst });
    }
  }
  db.prepare(`DROP TABLE ${t}_hosts`).run();
  return [...rows.values()].filter(({ now, was }) => now.affected + was.affected > 0);
}

const NO_TALLY: SiteTally = { pages: 0, unmeasured: 0, affected: 0, rank: null, pid: null };

/** Compare the facts and numbers of the pages in both crawls, a batch at a time, and note the kinds */
function markFacts(db: Database.Database, t: string, sitemaps: SitemapsRead): void {
  const next = db.prepare(`SELECT pid, now_id, was_id FROM ${t}_pages WHERE pid > ? AND now_id IS NOT NULL AND was_id IS NOT NULL ORDER BY pid LIMIT ${BATCH}`);
  const mark = db.prepare(`UPDATE ${t}_pages SET kinds = kinds | ? WHERE pid = ?`);
  for (let after = 0; ; ) {
    const batch = next.all(after) as PairRow[];
    if (batch.length === 0) return;
    after = batch[batch.length - 1]!.pid;
    for (const [pid, { facts, metrics, edited }] of compareBatch(db, batch, sitemaps)) {
      let mask = 0;
      for (const { fact } of facts) mask |= BIT[KIND_OF[fact]];
      for (const { metric } of metrics) mask |= BIT[COUNTED_METRICS[metric]!.kind];
      if (edited) mask |= BIT.content;
      if (mask) mark.run(mask, pid);
    }
  }
}

interface PairRow {
  pid: number;
  now_id: number | null;
  was_id: number | null;
}

/** The changed facts and numbers of some pages that are in both crawls */
function compareBatch(db: Database.Database, batch: readonly PairRow[], sitemaps: SitemapsRead) {
  const both = batch.filter((row): row is { pid: number; now_id: number; was_id: number } => row.now_id !== null && row.was_id !== null);
  const pages = getPagesById(db, both.flatMap((row) => [row.now_id, row.was_id]));
  const result = new Map<number, { facts: FactChange[]; metrics: MetricChange[]; edited: boolean }>();
  const comparable = new Map<number, number>();
  for (const row of both) {
    const was = pages.get(row.was_id)!;
    const now = pages.get(row.now_id)!;
    const metrics: MetricChange[] = [];
    if (numbersCompare(was, now)) {
      comparable.set(row.now_id, row.pid);
      for (const [name, field] of Object.entries(COLUMN_OF)) {
        const [before, after] = [was[field], now[field]];
        if (before !== null && after !== null && metricChanged(name, before, after)) metrics.push(metricChange(name, before, after));
      }
    }
    result.set(row.pid, { facts: changesOf(compareFacts(was, now, sitemaps)), metrics, edited: contentEdited(was, now) === true });
  }
  const differing = db
    .prepare(
      `SELECT nv.page_id AS id, m.name, wv.value AS before, nv.value AS after
       FROM json_each(@pairs) pair
       JOIN audit_page_metrics nv ON nv.page_id = pair.value ->> 0
       JOIN audit_page_metrics wv ON wv.page_id = pair.value ->> 1 AND wv.metric_ref = nv.metric_ref
       JOIN metrics m ON m.id = nv.metric_ref
       WHERE nv.value <> wv.value AND m.name IN (SELECT value FROM json_each(@names))
       ORDER BY m.id`
    )
    .all({
      pairs: JSON.stringify(both.filter((row) => comparable.has(row.now_id)).map((row) => [row.now_id, row.was_id])),
      names: JSON.stringify(COUNTED),
    }) as Array<{ id: number; name: string; before: number; after: number }>;
  for (const { id, name, before, after } of differing) {
    if (metricChanged(name, before, after)) result.get(comparable.get(id)!)!.metrics.push(metricChange(name, before, after));
  }
  return result;
}

function sitemapsRead(db: Database.Database, nowId: number, wasId: number): SitemapsRead {
  const whole = (id: number) => {
    const row = db.prepare('SELECT sitemap_complete, sitemap_truncated FROM audit_site WHERE audit_id = ?').get(id) as
      | { sitemap_complete: number; sitemap_truncated: number }
      | undefined;
    return row === undefined || (row.sitemap_complete === 1 && row.sitemap_truncated === 0);
  };
  return { before: whole(wasId), after: whole(nowId) };
}

// ─── Reading a pair ─────────────────────────────────────────────────────────

export class CrawlDiff {
  /** Whether both audits store page facts; without them only issues are compared */
  readonly hasFacts: boolean;
  private rules: RuleIssueChange[] | null = null;
  private findings: SiteFindingChange[] | null = null;
  private readings: Measured | null = null;

  constructor(
    private readonly db: Database.Database,
    /** Prefix of this pair's temporary tables */
    readonly tables: string,
    private readonly now: AuditRef,
    private readonly was: AuditRef,
    private readonly site: readonly SiteRow[],
    private readonly addresses: AddressChanges,
    /** null: this connection has no HTML store, so nothing is known of any page's HTML */
    private readonly html: SameHtml | null = null
  ) {
    this.hasFacts = now.counted && was.counted;
    extend(db);
  }

  /** How many pages have each kind of change */
  counts(): PageChangeCounts {
    const kinds = CHANGE_KINDS.map(({ kind }, i) => `COALESCE(SUM(kinds & ${BIT[kind]} <> 0), 0) AS k${i}`).join(', ');
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(was_there), 0) AS before, COALESCE(SUM(now_there), 0) AS after, COALESCE(SUM(was_there AND now_there), 0) AS both,
           COALESCE(SUM(kinds <> 0), 0) AS changed, ${kinds} FROM ${this.tables}_pages`
      )
      .get() as Record<string, number>;
    return {
      before: row['before']!,
      after: row['after']!,
      both: row['both']!,
      changed: row['changed']!,
      kinds: Object.fromEntries(CHANGE_KINDS.map(({ kind }, i) => [kind, row[`k${i}`]!])) as Record<ChangeKind, number>,
    };
  }

  /** What became of every rule's issue, the most appeared first; rules with none in either crawl are left out */
  issues(): RuleIssueChange[] {
    if (this.rules) return this.rules;
    const sum = (change: IssueChange, name: string) => `SUM(i.change = '${change}') AS ${name}`;
    const rows = this.db
      .prepare(
        `SELECT r.rule_id AS ruleId, r.name AS ruleName, r.category AS categoryId, r.advisory, r.about_site, r.now_ref, r.n,
           SUM(i.was > 0) AS before, SUM(i.now > 0) AS after,
           ${sum('appeared', 'appeared')}, ${sum('new-page', 'onNewPages')}, ${sum('broken-page', 'onBrokenPages')}, ${sum('resolved', 'resolved')}, ${sum('gone', 'onGonePages')}, ${sum('was-error', 'onErrorPages')},
           ${sum('not-seen', 'onUnseenPages')}, ${sum('not-measured-now', 'notMeasuredNow')}, ${sum('measured-now', 'newlyMeasured')},
           SUM(i.change = 'not-measured-now' AND ${LOST}) AS noPageNow,
           SUM(i.change IN ('stayed', 'worse', 'lighter')) AS stayed, ${sum('worse', 'worse')}, ${sum('lighter', 'lighter')}
         FROM ${this.tables}_issues i JOIN ${this.tables}_rules r ON r.n = i.n JOIN ${this.tables}_pages p ON p.pid = i.pid
         GROUP BY i.n
         ORDER BY appeared DESC, resolved DESC, onNewPages + onBrokenPages DESC, before + after DESC, r.rule_id`
      )
      .all() as Array<Record<keyof RuleIssueChange, never> & { before: number; after: number; advisory: number; about_site: number; now_ref: number | null; n: number; notMeasuredNow: number; ruleId: string }>;
    this.rules = rows.map(({ now_ref, n, about_site, ...row }) => {
      const before = row.before ?? 0;
      const after = row.after ?? 0;
      const { ruleId, ruleName, categoryId, ...counts } = row as unknown as RuleIssueChange;
      const rule: RuleIssueChange = {
        ruleId,
        ruleName,
        categoryId,
        summary: '',
        ...counts,
        advisory: row.advisory === 1,
        before,
        after,
        change: after - before,
        whyNotMeasured: row.notMeasuredNow > 0 ? this.whyNotMeasured(n, row.ruleId, now_ref) : null,
        ...this.ruleAddresses(row.ruleId),
        ...(this.measured().rules.has(row.ruleId) && { sameHtml: this.measured().rules.get(row.ruleId)! }),
        ...(about_site && { site: true as const }),
      };
      rule.summary = issueSummary(rule);
      return rule;
    });
    return this.rules;
  }

  /**
   * Checks that had no answer on pages before, and now name a broken address
   * there that is known to be new. Such a page is `measured-now`, not `appeared`.
   */
  newlyBroken(): Array<{ ruleId: string; pages: number }> {
    return [...brokenBefore(this.db, this.tables, this.now, this.was).knownNew].map(([ruleId, pages]) => ({ ruleId, pages: pages.size }));
  }

  /**
   * What got worse on the pages both crawls read, by the checks that count.
   *
   * @param coverage - Rules that judge a page by the rest of the crawl: no verdict, only named where they got worse
   * @param followed - Of those, the ones that ask for so many links of a page themselves: a page with no more is judged
   */
  sharedPages(coverage: ReadonlySet<string>, followed: ReadonlyMap<string, number> = new Map()): SharedPages {
    const pages = this.db.prepare(`SELECT COUNT(*) FROM ${this.tables}_pages WHERE was_scored AND now_scored`).pluck().get() as number;
    const { unchecked, knownNew } = brokenBefore(this.db, this.tables, this.now, this.was);
    const atMost = linksAtMost(this.db, this.tables, this.now, this.was);
    interface Tally { now: number; was: number; appeared: number; notChecked: number }
    const [judged, leftOut] = [new Map<string, Tally>(), new Map<string, Tally>()];
    const rows = this.db
      .prepare(
        `SELECT r.rule_id AS ruleId, i.pid, i.change, COALESCE(i.now, 0) AS now, COALESCE(i.was, 0) AS was
         FROM ${this.tables}_issues i JOIN ${this.tables}_rules r ON r.n = i.n JOIN ${this.tables}_pages p ON p.pid = i.pid
         WHERE NOT r.advisory AND p.was_scored AND p.now_scored
           AND i.change IN ('appeared', 'broken-page', 'worse', 'lighter', 'stayed', 'resolved', 'measured-now')
         ORDER BY r.rule_id`
      )
      .all() as Array<{ ruleId: string; pid: number; change: IssueChange; now: number; was: number }>;
    for (const { ruleId, pid, change, now, was } of rows) {
      const most = followed.get(ruleId);
      const rules = !coverage.has(ruleId) || (most !== undefined && atMost(pid, most)) ? judged : leftOut;
      const rule = rules.get(ruleId) ?? { now: 0, was: 0, appeared: 0, notChecked: 0 };
      rules.set(ruleId, rule);
      const isNew = change === 'measured-now' ? knownNew.get(ruleId)?.has(pid) === true : change === 'appeared' || change === 'broken-page';
      // Not measured before, or with links nobody had an answer of: there is nothing it is worse than
      if ((change === 'measured-now' && !isNew) || unchecked.get(ruleId)?.has(pid)) {
        rule.notChecked++;
        continue;
      }
      rule.now = Math.max(rule.now, now);
      rule.was = Math.max(rule.was, was);
      if (isNew) rule.appeared++;
    }
    const listed = (rules: ReadonlyMap<string, Tally>) => [...rules].map(([ruleId, rule]) => ({ ruleId, ...rule, addresses: this.ruleAddresses(ruleId).addresses }));
    const counted = listed(judged);
    const isNew = ({ appeared, addresses }: (typeof counted)[number]) => appeared > 0 || (addresses?.pagesWithAdded ?? 0) > 0;
    return {
      pages,
      regressed: counted.filter(({ now, was }) => now > was).map(({ ruleId }) => ruleId),
      appeared: counted.filter(isNew).map(({ ruleId }) => ruleId),
      notCheckedBefore: counted.filter(({ notChecked }) => notChecked > 0).map(({ ruleId, notChecked }) => ({ ruleId, pages: notChecked })),
      notCheckedNow: this.notCheckedNow().filter(({ ruleId }) => !coverage.has(ruleId)),
      unknown: counted.flatMap(({ ruleId, addresses }) => (addresses && addresses.pagesUnknown > 0 ? [{ ruleId, pages: addresses.pagesUnknown, why: addresses.whyUnknown! }] : [])),
      leftOut: listed(leftOut).filter((rule) => rule.now > rule.was || isNew(rule)).map(({ ruleId }) => ruleId),
    };
  }

  /** Checks with an answer on a page of both crawls before, and now with none, or with addresses of the page left open */
  private notCheckedNow(): Array<{ ruleId: string; pages: number }> {
    const rules = new Map<string, Set<number>>([...openNow(this.db, this.tables, this.now, this.was)]);
    const lost = this.db
      .prepare(
        `SELECT DISTINCT r.rule_id AS ruleId, p.pid
         FROM ${this.tables}_rules r CROSS JOIN audit_findings f ON f.rule_ref = r.now_ref AND f.status = 'not-measured' CROSS JOIN ${this.tables}_pages p ON p.now_id = f.page_id
         WHERE NOT r.advisory AND p.was_self AND p.now_self
           AND NOT EXISTS (SELECT 1 FROM audit_findings o WHERE o.rule_ref = r.now_ref AND o.page_id = p.now_id AND o.status IN ('fail', 'warn'))
           AND (r.was_quiet OR EXISTS (SELECT 1 FROM audit_findings o WHERE o.rule_ref = r.was_ref AND o.page_id = p.was_id AND o.status IN ('fail', 'warn')))
           AND NOT EXISTS (SELECT 1 FROM audit_findings o WHERE o.rule_ref = r.was_ref AND o.page_id = p.was_id AND o.status = 'not-measured')`
      )
      .all() as Array<{ ruleId: string; pid: number }>;
    for (const { ruleId, pid } of lost) rules.set(ruleId, (rules.get(ruleId) ?? new Set()).add(pid));
    return [...rules].map(([ruleId, pages]) => ({ ruleId, pages: pages.size })).sort((a, b) => a.ruleId.localeCompare(b.ruleId));
  }

  /** What differs on pages whose HTML is the same in both audits */
  sameHtml(): SameHtmlChanges {
    return this.measured().summary;
  }

  /** Worked out once: it reads the HTML of the pages where it matters */
  private measured(): Measured {
    if (this.readings) return this.readings;
    const pages = `${this.tables}_pages`;
    const moved = (
      this.db
        .prepare(
          `SELECT i.pid, r.rule_id AS ruleId, i.change FROM ${this.tables}_issues i JOIN ${this.tables}_rules r ON r.n = i.n
           WHERE i.change IN (SELECT value FROM json_each(?)) ORDER BY i.pid, i.n`
        )
        .all(JSON.stringify(MOVES)) as Array<{ pid: number; ruleId: string; change: (typeof MOVES)[number] }>
    ).filter(({ ruleId }) => ruleReads(ruleId) !== null);
    const valued = `p.kinds & ${maskOf(READ_KINDS)} <> 0`;
    // An audit without page data has no HTML stored either: its pages are in no pair, and so not known
    const pairs = new Map(
      this.hasFacts
        ? pagePairs(this.db, pages, `${valued} OR p.pid IN (SELECT value FROM json_each('${JSON.stringify([...new Set(moved.map(({ pid }) => pid))])}'))`).map((pair) => [pair.pid, pair])
        : []
    );

    const issues = new Set<string>();
    const values = new Map<number, Set<string>>();
    const rules = new Map<string, RuleSameHtml>();
    const same = new Set<number>();
    const unknown = new Set<number>();
    const judge = (pid: number, from: ReadFrom): Same => {
      const known = this.sameFor(pairs.get(pid), from);
      if (known === true) same.add(pid);
      if (known === null) unknown.add(pid);
      return known;
    };
    for (const { pid, ruleId, change } of moved) {
      const rule = rules.get(ruleId) ?? { appeared: 0, resolved: 0, severity: 0, unknown: 0 };
      rules.set(ruleId, rule);
      const known = judge(pid, ruleReads(ruleId)!);
      if (known === null) rule.unknown++;
      if (known !== true) continue;
      rule[change === 'appeared' || change === 'resolved' ? change : 'severity']++;
      issues.add(issueKey(pid, ruleId));
    }

    const named = new Map<string, { label: string; pages: number }>();
    if (this.hasFacts) {
      const rows = this.db.prepare(`SELECT p.pid, p.now_id, p.was_id FROM ${pages} p WHERE ${valued} ORDER BY p.pid`).all() as PairRow[];
      const sitemaps = sitemapsRead(this.db, this.now.id, this.was.id);
      for (let i = 0; i < rows.length; i += BATCH) {
        for (const [pid, { facts, metrics, edited }] of compareBatch(this.db, rows.slice(i, i + BATCH), sitemaps)) {
          const differing = [
            ...facts.map(({ fact, label }) => ({ name: fact as string, label })),
            ...metrics.filter(({ metric }) => COUNTED_METRICS[metric]!.kind === 'numbers').map(({ metric, label }) => ({ name: metric, label })),
            ...(edited ? [{ name: 'content', label: 'Main content' }] : []),
          ];
          for (const { name, label } of differing) {
            const from = valueReads(name);
            if (from === null || judge(pid, from) !== true) continue;
            values.set(pid, (values.get(pid) ?? new Set()).add(name));
            named.set(name, { label, pages: (named.get(name)?.pages ?? 0) + 1 });
          }
        }
      }
    }
    return (this.readings = {
      issues,
      values,
      pages: same,
      rules,
      summary: {
        pages: same.size,
        values: [...named].map(([name, value]) => ({ name, ...value })).sort((a, b) => b.pages - a.pages || a.name.localeCompare(b.name)),
        unknown: unknown.size,
      },
    });
  }

  private sameFor(pair: PagePair | undefined, from: ReadFrom, whatever = false): Same {
    return pair && this.html ? this.html.of(pair, from, whatever) : null;
  }

  /** What came of the addresses a check names, over the pages that have its issue in both crawls */
  private ruleAddresses(ruleId: string): { addresses?: RuleAddressChange } {
    const pages = this.addresses.get(ruleId);
    if (!pages) return {};
    const changes = [...pages.values()];
    const distinct = (side: 'added' | 'gone') => new Set(changes.flatMap((change) => change[side])).size;
    const unknown = changes.filter((change) => change.unknown !== undefined);
    const unnamed = (side: 'addedUnnamed' | 'goneUnnamed') => {
      const sum = changes.reduce((n, change) => n + (change[side] ?? 0), 0);
      return sum > 0 && { [side]: sum };
    };
    return {
      addresses: {
        pages: changes.filter((change) => addressesDiffer({ addresses: change })).length,
        pagesWithAdded: changes.filter((change) => addedCount(change) > 0).length,
        pagesUnknown: unknown.length,
        added: distinct('added'),
        gone: distinct('gone'),
        ...unnamed('addedUnnamed'),
        ...unnamed('goneUnnamed'),
        whyUnknown: unknown[0]?.unknown ?? null,
      },
    };
  }

  /** What became of every finding about the site, once per host; hosts with the same answers together */
  siteFindings(): SiteFindingChange[] {
    if (this.findings) return this.findings;
    const rules = new Map(
      (this.db.prepare(`SELECT * FROM ${this.tables}_rules WHERE about_site`).all() as SiteRuleRow[]).map((rule) => [rule.n, rule])
    );
    const merged = new Map<string, SiteFindingChange>();
    for (const row of this.site) {
      const rule = rules.get(row.n)!;
      const before = this.siteSide(rule, 'was', row.was);
      const after = this.siteSide(rule, 'now', row.now);
      const change = fateOf(before, after);
      const differs = change === 'stayed' && (!sameWords(before!.message, after!.message) || JSON.stringify(before!.items) !== JSON.stringify(after!.items));
      // The pages it is on are no part of the answer
      const key = JSON.stringify([row.n, change, before && [before.status, before.message, before.items], after && [after.status, after.message, after.items]]);
      const same = merged.get(key);
      if (same) {
        same.hosts.push(row.host);
        if (before) same.before!.pages += before.pages;
        if (after) same.after!.pages += after.pages;
      } else {
        merged.set(key, { ruleId: rule.rule_id, ruleName: rule.name, categoryId: rule.category, advisory: rule.advisory === 1, hosts: [row.host], change, differs, before, after });
      }
    }
    const place = (finding: SiteFindingChange) => SITE_FINDING_FATES.findIndex(({ change }) => change === finding.change);
    const fails = ({ before, after }: SiteFindingChange) => Number((after ?? before)?.status === 'fail');
    this.findings = [...merged.values()].sort(
      (a, b) => place(a) - place(b) || Number(b.differs) - Number(a.differs) || Number(a.advisory) - Number(b.advisory) || fails(b) - fails(a) || a.ruleId.localeCompare(b.ruleId)
    );
    return this.findings;
  }

  /** One crawl's answer for a host. No finding is a pass only where the rule is known to have run. */
  private siteSide(rule: SiteRuleRow, side: 'now' | 'was', tally: SiteTally): SiteFindingSide | null {
    if (tally.pages === 0 && tally.rank === null) return null;
    const pass = { status: 'pass', message: null, items: [], pages: 0 } as const;
    if (tally.affected === 0 && rule[`${side}_quiet`] && tally.unmeasured < tally.pages) return { ...pass, items: [] };
    const audit = this[side];
    if (tally.pid === null) return { status: 'not-measured', message: 'This audit did not run the check', items: [], pages: 0 };
    const status = (['not-measured', 'warn', 'fail'] as const)[tally.rank!]!;
    const page = this.db.prepare(`SELECT url, ${side}_id AS id FROM ${this.tables}_pages WHERE pid = ?`).get(tally.pid) as { url: string; id: number | null };
    // Earlier versions stored what was not measured under another status, and a page has one such row
    const [filter, params] = status === 'not-measured' ? ['1', []] : ['status = ?', [status]];
    const said = (
      audit.counted
        ? this.db.prepare(`SELECT message, details_json FROM audit_findings WHERE rule_ref = ? AND page_id = ? AND ${filter} LIMIT 1`).get(rule[`${side}_ref`], page.id, ...params)
        : this.db.prepare(`SELECT message, details_json FROM audit_results WHERE audit_id = ? AND rule_id = ? AND page_url_hash = ? AND page_url = ? AND ${filter} LIMIT 1`).get(audit.id, rule.rule_id, hashUrl(storedUrl(audit, page.url)), storedUrl(audit, page.url), ...params)
    ) as { message: string; details_json: string | null } | undefined;
    return { status, message: said?.message ?? null, items: status === 'not-measured' ? [] : namedBy(rule.rule_id, said?.details_json ? JSON.parse(said.details_json) : null), pages: tally.affected };
  }

  /** Addresses of both audits that answer 200 now and show no page, which they did not before, and what the first of them said */
  noPageNow(): { pages: number; why: string } | null {
    const found = this.db
      .prepare(`SELECT COUNT(*) AS pages, MIN(pid) AS first FROM ${this.tables}_pages WHERE now_instead IS NOT NULL AND was_instead IS NULL AND was_scored AND now_self`)
      .get() as { pages: number; first: number | null };
    if (found.first === null) return null;
    return { pages: found.pages, why: this.db.prepare(`SELECT now_instead FROM ${this.tables}_pages WHERE pid = ?`).pluck().get(found.first) as string };
  }

  /** What the rule itself said on the first page it could not read this time, or why there was no page to read */
  private whyNotMeasured(n: number, ruleId: string, ref: number | null): string {
    const page = this.db
      .prepare(`SELECT p.now_id, p.url, CASE WHEN ${LOST} THEN p.now_instead END AS instead FROM ${this.tables}_issues i JOIN ${this.tables}_rules r ON r.n = i.n JOIN ${this.tables}_pages p ON p.pid = i.pid WHERE i.n = ? AND i.change = 'not-measured-now' ORDER BY i.pid LIMIT 1`)
      .get(n) as { now_id: number | null; url: string; instead: string | null } | undefined;
    if (page?.instead) return page.instead;
    const said = this.now.counted
      ? this.db.prepare('SELECT message FROM audit_findings WHERE rule_ref = ? AND page_id = ? LIMIT 1').pluck().get(ref, page?.now_id)
      : this.db.prepare('SELECT message FROM audit_results WHERE audit_id = ? AND rule_id = ? AND page_url_hash = ? LIMIT 1').pluck().get(this.now.id, ruleId, hashUrl(page?.url ?? ''));
    return typeof said === 'string' ? said : 'The later audit did not run this check';
  }

  /** The pages that changed, filtered and cut to a slice, with how many match */
  pages(query: PageChangeQuery = {}): { total: number; pages: PageChange[] } {
    const where: string[] = [];
    const params: unknown[] = [];
    const ruleIds = [...(query.ruleId ? [query.ruleId] : []), ...(query.ruleIds ?? [])];
    if (query.kinds?.length) {
      // Asked for by name, a finding about the site is looked up on its pages: it gives them no kind of their own
      const site = ruleIds.filter((ruleId) => isSiteFinding(ruleId));
      const changes = site.length > 0 ? ISSUE_KINDS.filter(([, kind]) => query.kinds!.includes(kind)).map(([change]) => change) : [];
      const own = `p.kinds & ${maskOf(query.kinds)} <> 0`;
      if (changes.length === 0) where.push(own);
      else {
        where.push(`(${own} OR EXISTS (SELECT 1 FROM ${this.tables}_issues i JOIN ${this.tables}_rules r ON r.n = i.n WHERE i.pid = p.pid AND r.rule_id IN (SELECT value FROM json_each(?)) AND i.change IN (SELECT value FROM json_each(?))))`);
        params.push(JSON.stringify(site), JSON.stringify(changes));
      }
    } else if (!query.unchanged && ruleIds.length === 0) where.push('p.kinds <> 0');
    if (query.notKinds?.length) where.push(`p.kinds & ${maskOf(query.notKinds)} = 0`);
    if (query.sameHtml) {
      where.push('p.pid IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify([...this.measured().pages]));
    }
    if (ruleIds.length > 0) {
      where.push(
        `EXISTS (SELECT 1 FROM ${this.tables}_issues i JOIN ${this.tables}_rules r ON r.n = i.n
          WHERE i.pid = p.pid AND r.rule_id IN (SELECT value FROM json_each(?))${query.issue ? ' AND i.change = ?' : ''})`
      );
      params.push(JSON.stringify(ruleIds), ...(query.issue ? [query.issue] : []));
    }
    if (query.search) {
      // As the page list searches: whatever the case, and an address also as it is shown
      where.push('instr(fold_text(p.url), ?) > 0');
      params.push(foldText(query.search));
    }
    const from = `FROM ${this.tables}_pages p${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`;
    const total = this.db.prepare(`SELECT COUNT(*) ${from}`).pluck().get(...params) as number;
    const rows = this.db
      .prepare(`SELECT p.* ${from} ORDER BY ${query.lastKinds?.length ? `p.kinds & ${maskOf(query.lastKinds)} <> 0, ` : ''}${TIER_SQL}, p.pid LIMIT ? OFFSET ?`)
      .all(...params, query.limit ?? 100, query.offset ?? 0) as DiffPageRow[];
    return { total, pages: this.describe(rows) };
  }

  private describe(rows: readonly DiffPageRow[]): PageChange[] {
    const compared = this.hasFacts ? compareBatch(this.db, rows, sitemapsRead(this.db, this.now.id, this.was.id)) : new Map<number, never>();
    const measured = this.measured();
    const issues = new Map<number, PageIssueChange[]>();
    const found = this.db
      .prepare(
        `SELECT i.pid, r.rule_id, r.about_site, i.change, i.was, i.now FROM ${this.tables}_issues i JOIN ${this.tables}_rules r ON r.n = i.n
         WHERE i.pid IN (SELECT value FROM json_each(?)) AND (i.change <> 'stayed' OR r.rule_id IN (SELECT value FROM json_each(?))) ORDER BY i.pid, i.n`
      )
      .all(JSON.stringify(rows.map((row) => row.pid)), JSON.stringify([...this.addresses.keys()])) as Array<{ pid: number; rule_id: string; about_site: number; change: IssueChange; was: number | null; now: number | null }>;
    for (const row of found) {
      const addresses = this.addresses.get(row.rule_id)?.get(row.pid);
      const differ = addressesDiffer({ addresses });
      if (row.change === 'stayed' && !differ) continue;
      const list = issues.get(row.pid) ?? [];
      list.push({ ruleId: row.rule_id, change: row.change, before: statusOfRank(row.was), after: statusOfRank(row.now), ...(differ && { addresses }), ...(measured.issues.has(issueKey(row.pid, row.rule_id)) && { sameHtml: true as const }), ...(row.about_site && { site: true as const }) });
      issues.set(row.pid, list);
    }
    return rows.map((row) => ({
      url: row.url,
      presence: presenceOf(row),
      kinds: kindsOf(row.kinds),
      pageId: row.now_id,
      previousPageId: row.was_id,
      statusBefore: row.was_status,
      statusAfter: row.now_status,
      facts: (compared.get(row.pid)?.facts ?? []).map((fact) => (measured.values.get(row.pid)?.has(fact.fact) ? { ...fact, sameHtml: true as const } : fact)),
      metrics: (compared.get(row.pid)?.metrics ?? []).map((metric) => (measured.values.get(row.pid)?.has(metric.metric) ? { ...metric, sameHtml: true as const } : metric)),
      issues: issues.get(row.pid) ?? [],
      ...(measured.pages.has(row.pid) && { sameHtml: true as const }),
    }));
  }

  /** Everything about one page in the two crawls; null when neither asked for it */
  page(url: string): PageComparison | null {
    const row = this.db.prepare(`SELECT * FROM ${this.tables}_pages ${url === this.was.storedAs ? '' : 'WHERE url = ?'}`).get(...(url === this.was.storedAs ? [] : [url])) as DiffPageRow | undefined;
    if (!row) return null;
    const pages = getPagesById(this.db, [row.now_id, row.was_id].filter((id): id is number => id !== null));
    const now = pages.get(row.now_id ?? -1) ?? null;
    const was = pages.get(row.was_id ?? -1) ?? null;
    // One page asked for by name is compared whatever the crawls' own limit left out
    const [pair] = this.hasFacts ? pagePairs(this.db, `${this.tables}_pages`, `p.pid = ${row.pid}`) : [];
    const served = pair?.alike ? this.sameFor(pair, 'served', true) : null;
    const same = (from: ReadFrom | null) => from !== null && this.sameFor(pair, from, true) === true;
    return {
      url: row.url,
      presence: presenceOf(row),
      kinds: kindsOf(row.kinds),
      before: row.was_there ? sideOf(was) : null,
      after: row.now_there ? sideOf(now) : null,
      contentEdited: now && was ? contentEdited(was, now) : null,
      ...(served !== null && { html: served ? ('same' as const) : ('changed' as const) }),
      facts: (now && was ? compareFacts(was, now, sitemapsRead(this.db, this.now.id, this.was.id)) : []).map((fact) => (fact.state === 'changed' && same(valueReads(fact.fact)) ? { ...fact, sameHtml: true as const } : fact)),
      metrics: (now && was ? this.metricRows(was, now) : []).map((metric) => (metric.state === 'changed' && same(valueReads(metric.metric)) ? { ...metric, sameHtml: true as const } : metric)),
      issues: this.issueRows(row).map((issue) => (MOVES.some((change) => change === issue.change) && same(ruleReads(issue.ruleId)) ? { ...issue, sameHtml: true as const } : issue)),
    };
  }

  private metricRows(was: StoredPageRow, now: StoredPageRow): MetricRow[] {
    if (!numbersCompare(was, now)) return [];
    const before = getPageMetrics(this.db, was.id);
    const after = getPageMetrics(this.db, now.id);
    return METRICS.filter(({ name }) => name !== 'word_count' && name !== 'redirects' && (name in before || name in after)).map(({ name, unit, label }) => {
      const row = { metric: name, unit, label, before: before[name] ?? null, after: after[name] ?? null };
      if (row.before === null || row.after === null) {
        const [side, page] = row.before === null ? (['earlier', was] as const) : (['later', now] as const);
        const why = FROM_RENDER.has(name) && page.render !== null && page.render !== 'done' ? ` (${RENDER_WORDS[page.render]})` : '';
        return { ...row, state: 'not-measured', why: `not measured in the ${side} crawl${why}` };
      }
      if (row.before === row.after) return { ...row, state: 'same' };
      return metricChanged(name, row.before, row.after) ? { ...row, state: 'changed' } : { ...row, state: 'moved', why: whyUncounted(name) };
    });
  }

  private issueRows(row: DiffPageRow): PageIssueRow[] {
    const changes = this.db
      .prepare(
        `SELECT r.rule_id, r.name, r.category, r.advisory, r.about_site, i.change, i.was, i.now FROM ${this.tables}_issues i JOIN ${this.tables}_rules r ON r.n = i.n
         WHERE i.pid = ? ORDER BY i.change = 'stayed', i.n`
      )
      .all(row.pid) as Array<{ rule_id: string; name: string; category: string; advisory: number; about_site: number; change: IssueChange; was: number | null; now: number | null }>;
    const said = (audit: AuditRef, id: number | null) => messagesOf(this.db, audit, id, storedUrl(audit, row.url));
    const after = said(this.now, row.now_id);
    const before = said(this.was, row.was_id);
    return changes.map((issue) => ({
      ruleId: issue.rule_id,
      ruleName: issue.name,
      categoryId: issue.category,
      advisory: issue.advisory === 1,
      change: issue.change,
      before: statusOfRank(issue.was),
      after: statusOfRank(issue.now),
      beforeMessage: before.get(issue.rule_id) ?? null,
      // A check that passed there for want of a page has nothing to say, and the address does
      afterMessage: after.get(issue.rule_id) ?? (issue.change === 'not-measured-now' ? row.now_instead : null),
      ...(issue.was! > 0 && issue.now! > 0 && namesAddresses(issue.rule_id) && { addresses: this.addresses.get(issue.rule_id)?.get(row.pid) ?? { added: [], gone: [] } }),
      ...(issue.about_site && { site: true as const }),
    }));
  }
}

interface SiteRuleRow {
  n: number;
  rule_id: string;
  name: string;
  category: string;
  advisory: number;
  now_ref: number | null;
  was_ref: number | null;
  now_quiet: number;
  was_quiet: number;
}

function fateOf(before: SiteFindingSide | null, after: SiteFindingSide | null): SiteFindingFate {
  const worth = (side: SiteFindingSide | null) => (side?.status === 'fail' ? 2 : side?.status === 'warn' ? 1 : 0);
  const [was, now] = [worth(before), worth(after)];
  if (was > 0 && now > 0) return now > was ? 'worse' : now < was ? 'lighter' : 'stayed';
  if (now > 0) return before === null ? 'new-page' : before.status === 'pass' ? 'appeared' : 'measured-now';
  return after === null ? 'not-seen' : after.status === 'pass' ? 'resolved' : 'not-measured-now';
}

interface DiffPageRow extends PairRow {
  url: string;
  now_status: number | null;
  was_status: number | null;
  now_there: number;
  was_there: number;
  /** Why the address shows no page now: see `markNoPages` */
  now_instead: string | null;
  kinds: number;
}

const presenceOf = (row: DiffPageRow): PageChange['presence'] => (!row.now_there ? 'not-requested' : row.was_there ? 'both' : 'new');

/** The numbers only a browser gives: without one of these, whether the page rendered explains nothing */
const FROM_RENDER = new Set(['lcp_ms', 'cls', 'inp_ms', 'fcp_ms', 'ttfb_ms', 'tbt_ms', ...PAGE_METRICS.filter((metric) => metric.render).map(({ name }) => name)]);

const RENDER_WORDS: Record<NonNullable<StoredPageRow['render']>, string> = {
  off: 'it did not render pages',
  done: 'rendered',
  'time-limit': 'the render ran out of time',
  'load-timeout': 'the page did not finish loading',
  failed: 'the render failed',
  skipped: 'nothing to render',
};

function sideOf(page: StoredPageRow | null): PageSide {
  return {
    pageId: page?.id ?? null,
    state: page?.state ?? null,
    statusCode: page?.firstStatus ?? null,
    redirectedTo: page && page.redirects > 0 ? page.finalUrl : null,
    render: page?.render ?? null,
    error: page?.error ?? null,
  };
}

/** What each rule that did not pass said on one page */
function messagesOf(db: Database.Database, audit: AuditRef, pageId: number | null, url: string): Map<string, string> {
  if (audit.counted) return new Map(pageId === null ? [] : getPageFindings(db, pageId).map((finding) => [finding.ruleId, finding.message]));
  const rows = db
    .prepare("SELECT rule_id, message FROM audit_results WHERE audit_id = ? AND page_url_hash = ? AND page_url = ? AND (status <> 'pass' OR weight = 0)")
    .all(audit.id, hashUrl(url), url) as Array<{ rule_id: string; message: string }>;
  return new Map(rows.map((row) => [row.rule_id, row.message]));
}

// ─── One set of tables per pair ─────────────────────────────────────────────

const open = new WeakMap<Database.Database, { next: number; pairs: Map<string, CrawlDiff> }>();

/** The earlier audit's address of the page, when both are of that page alone and the later one wrote it differently */
function otherSpelling(db: Database.Database, nowId: number, wasId: number): { storedAs?: string } {
  const [now, was] = [getAuditById(db, nowId), getAuditById(db, wasId)];
  if (!now || !was || !ofOnePage(db, now, was)) return {};
  const urls = [now, was].map(({ id }) => db.prepare(`SELECT url FROM (${pagesSql({ id, counted: hasRuleCounts(db, id) })})`).pluck().all(id) as string[]);
  return urls.every((list) => list.length === 1) && urls[0]![0] !== urls[1]![0] ? { storedAs: urls[1]![0]! } : {};
}

/**
 * The comparison of two audits, by their `audits.id`. Its tables are made on
 * the first call and kept: a completed audit does not change. One that is
 * resumed or finished meanwhile has another `completed_at`, so is read again.
 *
 * @param html - Where the pages' HTML is; without it nothing is known of any page's HTML
 */
export function crawlDiff(db: Database.Database, currentAuditId: number, previousAuditId: number, html?: HtmlStore): CrawlDiff {
  const state = open.get(db) ?? { next: 1, pairs: new Map<string, CrawlDiff>() };
  open.set(db, state);
  const stamp = db.prepare("SELECT audit_id || ' ' || status || ' ' || COALESCE(completed_at, '') || ' ' || total_rules FROM audits WHERE id = ?").pluck();
  const key = [currentAuditId, previousAuditId].map((id) => `${id} ${String(stamp.get(id))}`).join(' | ');
  const known = state.pairs.get(key);
  if (known) return known;

  for (const [old, diff] of [...state.pairs].slice(0, Math.max(0, state.pairs.size - KEPT_PAIRS + 1))) {
    state.pairs.delete(old);
    for (const table of ['issues', 'rules', 'pages']) db.prepare(`DROP TABLE IF EXISTS temp.${diff.tables}_${table}`).run();
  }
  const auditIdOf = (id: number) => getAuditById(db, id)?.auditId ?? '';
  const ref = (id: number): AuditRef => ({ id, counted: hasRuleCounts(db, id) });
  const now = ref(currentAuditId);
  const was = { ...ref(previousAuditId), ...otherSpelling(db, currentAuditId, previousAuditId) };
  const tables = `crawl_diff_${state.next++}`;
  // One transaction: both audits are read as they are at one moment, and a
  // failure leaves no half-made tables behind
  const { site, addresses } = db.transaction(() => build(db, tables, now, was))();
  const diff = new CrawlDiff(db, tables, now, was, site, addresses, html ? new SameHtml(html, { now: auditIdOf(currentAuditId), was: auditIdOf(previousAuditId) }) : null);
  state.pairs.set(key, diff);
  return diff;
}

/**
 * How one rule's affected pages (failed or warned) moved between two audits,
 * in fewer words than {@link RuleIssueChange}.
 */
export interface RulePageChange {
  ruleId: string;
  affected: number;
  previouslyAffected: number;
  /** In both audits, affected only now */
  appeared: number;
  /** A page in both audits, affected only before */
  fixed: number;
  /** Affected in both */
  stayed: number;
  /** Affected now, on a page the previous audit did not have */
  onNewPages: number;
  /**
   * Affected before, on a URL that is no page in the current audit: not
   * requested, no answer, or an answer other than a 2xx. Not fixed.
   */
  onGonePages: number;
  /** Affected in one audit and not measured in the other, or read from an error page then: neither new nor fixed */
  unclear: number;
}

/** Per rule, how its affected pages changed; rules with none in either audit are left out */
export function getRulePageChanges(db: Database.Database, currentAuditId: number, previousAuditId: number, html?: HtmlStore): RulePageChange[] {
  return crawlDiff(db, currentAuditId, previousAuditId, html)
    .issues()
    .map((rule) => ({
      ruleId: rule.ruleId,
      affected: rule.after,
      previouslyAffected: rule.before,
      appeared: rule.appeared + rule.onBrokenPages,
      fixed: rule.resolved,
      stayed: rule.stayed,
      onNewPages: rule.onNewPages,
      onGonePages: rule.onGonePages + rule.onUnseenPages,
      unclear: rule.onErrorPages + rule.notMeasuredNow + rule.newlyMeasured,
    }))
    .sort((a, b) => a.ruleId.localeCompare(b.ruleId));
}

