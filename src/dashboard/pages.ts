/**
 * The pages of one stored audit, for every surface: `seomator pages`, the
 * dashboard's routes and the desktop app's IPC handlers call these and nothing
 * else, so they cannot answer differently.
 *
 * Reads only. The list's SQL is in `storage/audits-db/page-explorer.ts`.
 */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { HydratedAudit } from '../storage/types.js';
import { countPages, explorePages, findPages, placeOfPage, hasPageRows, hostCounts, urlCounts, urlHost, measuredFields, readPages, type UrlCounts } from '../storage/audits-db/page-explorer.js';
import { PAGE_VIEWS, resolvePageQuery, type PageField, type PageQuery, type PageRows } from '../storage/audits-db/page-explorer-model.js';
import { adviceText, isOlderThanAdvice } from '../reporters/own-advice.js';
import { getPageByUrl, getPageFindings, getPageMetrics, METRICS, type MetricInfo, type PageFinding, type StoredPageRow } from '../storage/audits-db/pages.js';
import { hasOlderInlinks } from '../storage/audits-db/page-aliases.js';
import { getOldPageFindings } from '../storage/audits-db/finding-pages.js';
import { hasRuleCounts, otherPasses, type DbAuditRule } from '../storage/audits-db/page-store.js';
import { PAGE_METRICS } from '../pages/page-metrics.js';
import { REDIRECT_RULES } from '../pages/redirect-pages.js';
import { PAGE_LIMITS, isPastLimit, type PageLimit } from '../pages/page-limits.js';
import { judgeAgainstRobots } from '../crawler/robots.js';
import { listPageVersions, missingHtml, spellings } from '../diff/stored.js';
import { CSV_BOM, csvRecord, type CsvDelimiter, type CsvDelimiterName } from '../shared/csv.js';
import type { HtmlRemovalReason } from '../storage/html-store.js';
import { getVersion } from '../version.js';
import { listAllLinks } from './links.js';
import { storedBy } from './read-scope.js';
import { issueNames, withIssueNames } from './issue-names.js';
import { buildRuleMetadata, endedWithoutPages, summaryOf } from './queries.js';
import type { AuditSummaryDto, RuleMetadata } from './contract.js';

/** What to know about an older audit's `inlinks`; null when they mean what they do now */
export const inlinksNotice = (db: AuditsDatabase, audit: HydratedAudit): string | null =>
  hasOlderInlinks(db.getDb(), audit.id)
    ? 'The inlinks of this audit can be too high: it was stored by a version that counted a page again for every URL that redirects to it. Audit the site again to correct them.'
    : null;

/** Why an audit has no pages to list, or what to know about those it has; null when there is nothing to say */
function pagesNotice(db: AuditsDatabase, audit: HydratedAudit, stored: boolean): string | null {
  if (!stored) {
    const without = endedWithoutPages(audit);
    if (without) return `${without}, so there are no pages to list.`;
    return audit.status === 'running'
      ? 'This audit has only just started and has stored no page yet.'
      : `This audit has no list of pages${audit.engineVersion ? `: it was stored by ${audit.engineVersion === getVersion() ? storedBy(audit.engineVersion) : `SEOmator ${audit.engineVersion}`}, which kept only the results of its checks` : ', only the results of its checks'}. Audit the site again to get one.`;
  }
  if (audit.status === 'completed') return inlinksNotice(db, audit);
  const how = audit.status === 'running' ? 'is still running' : audit.status === 'interrupted' ? 'was interrupted' : 'failed';
  return `This audit ${how}. These are the pages it stored; depth, inlinks, the sitemap and duplicate checks are worked out at the end of a crawl, so they can be missing.`;
}

/** `GET /api/audits/:id/pages`, the desktop app's `db:list-pages`, and `seomator pages --format json` */
export interface AuditPagesDto extends PageRows {
  auditId: string;
  /** False for an audit that kept no row per page; `notice` says why */
  stored: boolean;
  notice: string | null;
  /** Set on a list of the URLs that redirect, when links lead to others the crawl did not request */
  linkedRedirects?: LinkedRedirects;
}

/**
 * The site's own addresses that redirect and that the audit knows only from its
 * links. A crawl checks where a link leads without always requesting it as a
 * page, so a list of pages alone reads as "these are all the redirects".
 */
export interface LinkedRedirects {
  /** Internal linked URLs that redirect, those the crawl requested included */
  total: number;
  /** Of them, not a page of this audit that redirects */
  notListed: number;
  /** Lists all of `total` */
  command: string;
}

/** Whether a query asks for the URLs that redirect: the view of that name, or a filter that says `redirects>0` or `redirects>=1` */
const asksForRedirects = (query: PageQuery): boolean =>
  resolvePageQuery(query).filters.some(
    (filter) => filter.kind === 'field' && filter.field.name === 'redirects' && ((filter.op === '>' && filter.values[0] === '0') || (filter.op === '>=' && filter.values[0] === '1'))
  );

function linkedRedirects(db: AuditsDatabase, audit: HydratedAudit): LinkedRedirects | null {
  const { rows, total } = listAllLinks(db, audit.auditId, { list: 'targets', check: 'redirect', scope: 'internal', limit: -1 })!;
  if (total === 0) return null;
  const listed = new Set(db.getDb().prepare('SELECT url FROM audit_pages WHERE audit_id = ? AND redirects > 0').pluck().all(audit.id) as string[]);
  const notListed = rows.filter((row) => 'target' in row && !listed.has(row.target.url)).length;
  return notListed === 0 ? null : { total, notListed, command: `seomator links ${audit.auditId} --all --list targets --check redirect --scope internal` };
}

/** "Links on the site also lead to 23 …": what the list of pages leaves out, for the terminal and beside a CSV */
export const linkedRedirectsText = ({ total, notListed, command }: LinkedRedirects): string =>
  `This list has the URLs the crawl requested. Links on the site also lead to ${notListed.toLocaleString('en-US')} internal ${notListed === 1 ? 'address that redirects and is' : 'addresses that redirect and are'} not in this list. All ${total.toLocaleString('en-US')} linked ones: ${command}`;

/**
 * An audit's pages, filtered, sorted and cut to a slice; null when there is no such audit
 *
 * @throws {PageQueryError} When the query names a field, view or value that does not exist
 */
export function listAuditPages(db: AuditsDatabase, auditId: string, query: PageQuery = {}): AuditPagesDto | null {
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const stored = hasPageRows(db.getDb(), audit.id);
  const pages = explorePages(db.getDb(), audit.id, query);
  const linked = stored && asksForRedirects(query) ? linkedRedirects(db, audit) : null;
  return { auditId, stored, notice: pagesNotice(db, audit, stored) ?? (stored ? laterFieldsNotice(db, audit.id, query) : null), ...(linked && { linkedRedirects: linked }), ...pages };
}

/** An audit from before the types of structured data were stored has no page with a Product as far as it knows, which is not "none" */
function laterFieldsNotice(db: AuditsDatabase, auditRef: number, { filters = [], columns = [], sort = '' }: PageQuery): string | null {
  // The name stands first in all three; `title~robots` asks for no robots directives
  const asked = new Set([...filters, ...columns, sort].map((part) => /^[\s-]*([a-z][a-z0-9_]*)/.exec(part)?.[1]));
  const missing = LATER_FIELDS.filter(({ names }) => names.some((name) => asked.has(name)))
    .filter(({ column }) => !db.getDb().prepare(`SELECT 1 FROM audit_pages WHERE audit_id = ? AND ${column} IS NOT NULL LIMIT 1`).get(auditRef))
    .map(({ words }) => words);
  return missing.length === 0 ? null : `This audit was stored without ${missing.join(' and ')}. Audit the site again to list pages by them.`;
}

/** Fields older audits do not have, and the column that tells */
const LATER_FIELDS: ReadonlyArray<{ names: readonly string[]; column: string; words: string }> = [
  { names: ['schema_types'], column: 'schema_types', words: 'the types of its structured data' },
  { names: ['robots'], column: 'noindex', words: 'the robots directives of its pages' },
  { names: ['compression'], column: 'compression', words: 'the compression of its pages' },
  { names: ['hreflang'], column: 'hreflang', words: 'the hreflang codes of its pages' },
  { names: ['modified_on', 'modified_days'], column: 'modified_on', words: 'the dates its pages give' },
];

/** `GET /api/audits/:id/pages/overview`, and the desktop app's `db:pages-overview`: what a page list can be asked */
export interface PagesOverviewDto {
  audit: AuditSummaryDto;
  stored: boolean;
  notice: string | null;
  total: number;
  /** The same rows as pages and files; null without a list of pages */
  urls: UrlCounts | null;
  /** Ready-made views and how many pages each holds, in the order they are listed */
  views: Array<{ id: string; count: number }>;
  /** The hosts its URLs are on, most first: one, unless the crawl covered several */
  hosts: Array<{ host: string; count: number }>;
  /** Checks that did not pass somewhere, most pages first */
  rules: Array<{ ruleId: string; ruleName: string; /** What it is called as an issue: the headline of its fix */ issueName: string; fail: number; warn: number; notMeasured: number }>;
  /** Fields at least one page has a value for */
  fields: string[];
}

export function getPagesOverview(db: AuditsDatabase, auditId: string): PagesOverviewDto | null {
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const raw = db.getDb();
  const stored = hasPageRows(raw, audit.id);
  const views = PAGE_VIEWS.map(({ id }) => ({ id, count: stored ? countPages(raw, audit.id, { view: id }) : 0 }));
  return {
    audit: summaryOf(db, audit),
    stored,
    notice: pagesNotice(db, audit, stored),
    total: views[0]!.count,
    urls: urlCounts(raw, audit.id),
    views,
    hosts: stored ? hostCounts(raw, audit.id) : [],
    rules: withIssueNames(
      raw
      .prepare(
        `SELECT rule_id AS ruleId, rule_name AS ruleName, fail_pages AS fail, warn_pages AS warn, not_measured_pages AS notMeasured
         FROM audit_rules WHERE audit_id = ? AND fail_pages + warn_pages + not_measured_pages > 0
         ORDER BY fail_pages DESC, warn_pages DESC, rule_id`
      )
      .all(audit.id) as Array<Omit<PagesOverviewDto['rules'][number], 'issueName'>>,
      issueNames(db, audit.id)
    ),
    fields: stored ? measuredFields(raw, audit.id) : [],
  };
}

/** `GET /api/audits/:id/pages/place`, and the desktop app's `db:page-place`: where a page is in a list, and what is beside it */
export interface PagePlaceDto {
  url: string;
  /** Pages in the list */
  total: number;
  /** From 0; null when the list does not have the page */
  position: number | null;
  previous: string | null;
  next: string | null;
}

/**
 * The page before and after one in a list, across its slices; null when there is no such audit
 *
 * @throws {PageQueryError} When the query names a field, view or value that does not exist
 */
export function getPagePlace(db: AuditsDatabase, auditId: string, url: string, query: PageQuery = {}): PagePlaceDto | null {
  const audit = db.getAudit(auditId);
  return audit && { url, ...placeOfPage(db.getDb(), audit.id, query, spellings(url)) };
}

const UNIT_WORDS: Partial<Record<NonNullable<PageField['unit']>, string>> = { ms: 'ms', seconds: 's', px: 'px', bytes: 'bytes', percent: '%' };
/** A column's heading in a file, which has no other place for its unit */
export const csvHeading = ({ label, unit }: PageField): string => (unit && UNIT_WORDS[unit] ? `${label} (${UNIT_WORDS[unit]})` : label);

const CSV_BATCH = 500;

/**
 * Every page that matches, as CSV, a few hundred records at a time. Only the
 * matching ids are held; no read is open between two batches, so an audit can
 * be stored meanwhile. `limit` and `offset` apply only when given.
 *
 * @throws {PageQueryError} Before the first piece, when the query cannot be run
 */
export function* pagesCsv(db: AuditsDatabase, audit: Pick<HydratedAudit, 'id'>, query: PageQuery = {}, delimiter: CsvDelimiter = ','): Generator<string> {
  const raw = db.getDb();
  const { columns, filters } = resolvePageQuery(query);
  const { limit = -1, offset = 0 } = query;
  const ids = findPages(raw, audit.id, query).slice(offset, limit < 0 ? undefined : offset + limit);
  yield CSV_BOM + csvRecord(columns.map(csvHeading), delimiter);
  for (let at = 0; at < ids.length; at += CSV_BATCH) {
    const batch = ids.slice(at, at + CSV_BATCH);
    const rows = readPages(raw, audit.id, batch, columns, filters);
    // A file that silently lacks rows is worse than none
    if (rows.length < batch.length) throw new Error('The audit was deleted while its pages were being exported.');
    yield rows.map((row) => csvRecord(columns.map(({ name }) => row[name]), delimiter)).join('');
  }
}

/** What a page list's file is called. Excel opens a `.csv` by its commas, so one with tabs is a `.tsv`. */
export const pagesFileName = (audit: Pick<HydratedAudit, 'domain' | 'auditId'>, view?: string, delimiter?: CsvDelimiterName): string =>
  `${audit.domain.replace(/[^a-z0-9.-]/gi, '-')}-pages-${view && view !== 'all' ? `${view}-` : ''}${audit.auditId}.${delimiter === 'tab' ? 'tsv' : 'csv'}`;

/** One number of a page, with the limit a check holds it to */
export interface PageNumber extends MetricInfo {
  value: number;
  /** The check that reads it or judges it, when one does */
  ruleId: string | null;
  limit: PageLimit | null;
  /** That check failed or warned on this page, and this number is past its limit */
  past: 'warn' | 'fail' | null;
}

/** A page in one of the site's audits */
export interface PageHistoryRow {
  auditId: string;
  startedAt: string;
  /** Null when this audit has no row for the page; `why` says what that means */
  page:
    | (Pick<StoredPageRow, 'statusCode' | 'firstStatus' | 'redirects' | 'state' | 'indexability' | 'title' | 'wordCount' | 'responseMs' | 'lcpMs' | 'failCount' | 'warnCount'> & {
        /** Of the two counts, those of checks that are reported and never scored */
        advisoryFails: number;
        advisoryWarns: number;
      })
    | null;
  why: string | null;
  /** Its HTML is stored in that audit */
  html: boolean;
}

/** `GET /api/audits/:id/page`, and the desktop app's `db:page-detail` */
export interface PageDetailDto {
  audit: AuditSummaryDto;
  url: string;
  /** Null when the audit kept no row for it; `notice` says why */
  page: StoredPageRow | null;
  notice: string | null;
  numbers: PageNumber[];
  linkScore: number | null;
  /** Fails, then warnings, then what was not measured */
  issues: PageFinding[];
  ruleMetadata: Record<string, RuleMetadata>;
  /**
   * Checks that passed here. Storage keeps passes as a count per check, so
   * `unknown` are the checks that passed on some pages and skipped others
   * without saying which.
   */
  passed: { count: number; unknown: number } | null;
  /** What the site's robots.txt, as the audit read it, says of this URL to Googlebot. An audit stores its start host's; a page on another is `not-stored` */
  robots: { state: 'allowed' | 'disallowed' | 'no-file' | 'unreadable' | 'not-stored'; pattern: string | null };
  /** `complete` is false when a sitemap could not be read in full, so "not listed" is not certain */
  sitemap: { listed: boolean | null; complete: boolean | null; found: boolean | null };
  html: {
    source: boolean;
    rendered: boolean;
    message: string | null;
    /** Why it is no longer there, when it was stored once */
    removed: HtmlRemovalReason | null;
  };
  /** The site's completed audits, newest first */
  history: PageHistoryRow[];
}

const HISTORY = 20;

/** Everything one audit knows about one page; null when there is no such audit, or it has nothing on this URL */
export function getPageDetail(db: AuditsDatabase, auditId: string, asked: string): PageDetailDto | null {
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const raw = db.getDb();
  const forms = spellings(asked);
  const page = forms.map((form) => getPageByUrl(raw, audit.id, form)).find(Boolean) ?? null;
  const issues = page ? getPageFindings(raw, page.id) : [];
  let passed: PageDetailDto['passed'] = page && hasRuleCounts(raw, audit.id) ? passedOn(db, audit, page, issues) : null;
  let url = page?.url ?? asked;

  if (!page) {
    // An audit from before pages had rows has one result per check and page
    const old = forms.map((form) => getOldPageFindings(raw, audit.id, form)).find(Boolean);
    if (!old) return null;
    url = old.url;
    issues.push(...old.findings);
    passed = { count: old.checks - issues.length, unknown: 0 };
  }

  if (isOlderThanAdvice(audit.engineVersion)) for (const issue of issues) if (adviceText(issue.details)) issue.adviceDiffers = 'older';

  // A crawl of several hosts stores the files of the one it started on
  const files = db.getSiteFiles(audit.id);
  const wide = audit.run?.includeSubdomains === true || (audit.run?.hosts?.length ?? 0) > 0;
  const site = files && (!wide || urlHost(files.robots.url) === urlHost(page?.finalUrl ?? url)) ? files : null;
  const versions = listPageVersions(db, url);
  const own = versions.some((version) => version.auditId === auditId);
  const scores = raw.prepare('SELECT MAX(score) FROM audit_link_scores WHERE audit_id = ? AND url = ?').pluck();

  return {
    audit: summaryOf(db, audit),
    url,
    page,
    notice: page
      ? inlinksNotice(db, audit)
      : `Only the results of the checks are stored for this page${audit.engineVersion ? `: SEOmator ${audit.engineVersion} kept nothing else` : ''}. Its status, title, numbers and links are not known. Audit the site again to store them.`,
    numbers: page ? numbersOf(getPageMetrics(raw, page.id), issues) : [],
    linkScore: scores.get(audit.id, url) as number | null,
    issues,
    ruleMetadata: buildRuleMetadata(issues),
    passed,
    robots: robotsOf(site?.robots ?? null, url),
    sitemap: { listed: page?.inSitemap ?? null, complete: site?.sitemap.complete ?? null, found: site ? site.sitemap.sources.length > 0 : null },
    html: {
      source: own,
      rendered: own && listPageVersions(db, url, 'rendered').some((version) => version.auditId === auditId),
      message: own ? null : missingHtml(db, auditId, url),
      removed: own ? null : db.html.status(auditId).removedReason,
    },
    history: historyOf(db, audit, spellings(url), new Set(versions.map((version) => version.auditId))),
  };
}

const readBy = new Map(PAGE_METRICS.map(({ name, ruleId }) => [name, ruleId]));

function numbersOf(values: Record<string, number>, issues: readonly PageFinding[]): PageNumber[] {
  const said = new Map(issues.map(({ ruleId, status }) => [ruleId, status]));
  return METRICS.filter(({ name }) => values[name] !== undefined).map((metric) => {
    const value = values[metric.name]!;
    const limit = PAGE_LIMITS[metric.name] ?? null;
    const verdict = limit && said.get(limit.ruleId);
    return {
      ...metric,
      value,
      ruleId: limit?.ruleId ?? readBy.get(metric.name) ?? null,
      limit,
      past: limit && (verdict === 'warn' || verdict === 'fail') && isPastLimit(value, limit) ? verdict : null,
    };
  });
}

/** The checks known to have passed on a page: storage has a row only for what did not */
function passedOn(db: AuditsDatabase, audit: HydratedAudit, page: StoredPageRow, issues: readonly PageFinding[]): { count: number; unknown: number } {
  if (page.state !== 'audited' && page.state !== 'redirect') return { count: 0, unknown: 0 };
  const redirect = page.state === 'redirect';
  const raw = db.getDb();
  const pages = raw.prepare(`SELECT COUNT(*) FROM audit_pages WHERE audit_id = ? AND state IN ('audited'${redirect ? ", 'redirect'" : ''})`).pluck().get(audit.id) as number;
  const found = new Set(issues.map(({ ruleId }) => ruleId));
  let count = 0;
  let unknown = 0;
  for (const rule of raw.prepare('SELECT * FROM audit_rules WHERE audit_id = ? AND pass_pages > 0').all(audit.id) as DbAuditRule[]) {
    if (found.has(rule.rule_id) || (redirect && !REDIRECT_RULES.has(rule.rule_id))) continue;
    const everywhere = rule.pass_pages + rule.warn_pages + rule.fail_pages + rule.not_measured_pages >= pages;
    if (everywhere || rule.pass_page_url === page.url || otherPasses(rule).some((pass) => pass.pageUrl === page.url)) count++;
    else unknown++;
  }
  return { count, unknown };
}

function robotsOf(robots: NonNullable<ReturnType<AuditsDatabase['getSiteFiles']>>['robots'] | null, url: string): PageDetailDto['robots'] {
  if (!robots) return { state: 'not-stored', pattern: null };
  if (robots.outcome === 'error') return { state: 'unreadable', pattern: null };
  if (robots.outcome === 'absent' || robots.content === null) return { state: 'no-file', pattern: null };
  const snapshot = { url: robots.url, origin: new URL(robots.url).origin, outcome: robots.outcome, status: robots.status, content: robots.content };
  const { allowed, pattern } = judgeAgainstRobots(snapshot, url, 'Googlebot');
  return { state: allowed ? 'allowed' : 'disallowed', pattern };
}

function historyOf(db: AuditsDatabase, audit: HydratedAudit, urls: string[], withHtml: ReadonlySet<string>): PageHistoryRow[] {
  const raw = db.getDb();
  const audits = raw
    .prepare(
      `SELECT id, audit_id AS auditId, started_at FROM audits
       WHERE domain = @domain AND (status = 'completed' OR id = @id) ORDER BY started_at DESC, id DESC LIMIT ${HISTORY}`
    )
    .all({ domain: audit.domain, id: audit.id }) as Array<{ id: number; auditId: string }>;
  const advisory = raw.prepare(
    `SELECT f.status, COUNT(*) FROM audit_findings f JOIN audit_rules r ON r.id = f.rule_ref
     WHERE f.page_id = ? AND r.advisory = 1 AND f.status IN ('fail', 'warn') GROUP BY f.status`
  );
  return audits.map(({ id, auditId }) => {
    const page = urls.map((url) => getPageByUrl(raw, id, url)).find(Boolean) ?? null;
    const unscored = new Map(page ? (advisory.raw().all(page.id) as Array<[string, number]>) : []);
    return {
      auditId,
      startedAt: db.getAudit(auditId)!.startedAt.toISOString(),
      page: page && {
        statusCode: page.statusCode,
        firstStatus: page.firstStatus,
        redirects: page.redirects,
        state: page.state,
        indexability: page.indexability,
        title: page.title,
        wordCount: page.wordCount,
        responseMs: page.responseMs,
        lcpMs: page.lcpMs,
        failCount: page.failCount,
        warnCount: page.warnCount,
        advisoryFails: unscored.get('fail') ?? 0,
        advisoryWarns: unscored.get('warn') ?? 0,
      },
      why: page ? null : hasPageRows(raw, id) ? 'Not crawled in this audit' : 'This audit kept no list of pages',
      html: withHtml.has(auditId),
    };
  });
}
