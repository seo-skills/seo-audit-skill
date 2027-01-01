import type { AuditResult } from '../types.js';
import type { SeomatorConfig } from '../config/schema.js';
import type { AuditRunOptions, AuditSource } from './types.js';
import type { PageCategory, PageHtml } from '../audit/audit-recorder.js';
import type { PageRecord } from '../site/page-record.js';
import { getAuditsDatabase, type AuditsDatabase } from './audits-db/index.js';
import { PageStore, type PageBatchEntry } from './audits-db/page-store.js';
import { writeAuditLinks } from './audits-db/link-store.js';
import { writeAuditFiles } from './audits-db/file-store.js';
import type { AuditFiles } from '../site/file-records.js';
import type { AuditLinks } from '../site/page-links.js';
import { writeSiteFiles, type SiteFiles } from './audits-db/site-files.js';
import { getCategoryById } from '../categories/index.js';
import { isListed, pageUrlOf, pagesRun, ruleTallies } from '../scoring/rule-tally.js';
import { withBusyRetry, type BusyRetryOptions } from './busy.js';
import type { HtmlPolicy } from './html-store.js';
import { HtmlRecorder } from './html-recorder.js';
import { domainOf } from './domain.js';
import { generateId } from './utils/hash.js';
import { getVersion } from '../version.js';
import { stripUserinfo } from '../crawler/url-filter.js';

/**
 * Writes a completed audit into the audits database.
 *
 * `saveAuditToDatabase` writes a finished result in one transaction: the
 * audit row, its pages and findings, the categories, the completion stats and
 * the comparison against the previous run either all land or none do. A crawl
 * that stored its pages while it ran (`audit-writer.ts`) ends in the same
 * `finishAudit`.
 */

export { domainOf } from './domain.js';

// Kept here as well, where callers have always imported them from
export { stripUserinfo } from '../crawler/url-filter.js';
export { isBusy, withBusyRetry, type BusyRetryOptions } from './busy.js';

export interface SavedAudit {
  /** Human-facing audit id, e.g. 2026-08-31-a1b2c3 */
  auditId: string;
  /** Database row id */
  id: number;
  /** Domain the audit was filed under */
  domain: string;
  /** The audit this one was compared against, when there was one */
  previousAuditId: string | null;
}

export interface SaveAuditOptions {
  projectName?: string;
  config?: SeomatorConfig;
  /** Which surface ran the audit. Defaults to 'cli'. */
  source?: AuditSource;
  /** The options the audit ran with, stored so it can be re-run */
  run?: AuditRunOptions;
  /** Database to write to. Defaults to the global singleton. */
  db?: AuditsDatabase;
  /** How long to keep retrying when another process holds the write lock */
  retry?: BusyRetryOptions;
  /**
   * What the crawl recorded about each page (`Auditor.getPageRecords()`).
   * Without it the stored pages have their URLs and results only.
   */
  pages?: readonly PageRecord[];
  /** The robots.txt and sitemaps the run read (`Auditor.getSiteFiles()`) */
  site?: SiteFiles | undefined;
  /** Every page's links (`Auditor.getPageLinks()`); a crawl stored while it runs has them already */
  links?: AuditLinks | undefined;
  /** The files its pages use (`Auditor.getPageFiles()`), likewise */
  files?: AuditFiles | undefined;
  /**
   * How page HTML is kept (`[storage]`, see `html-store.ts`). Without it a
   * crawl stored while it runs keeps none, and neither does any other audit.
   */
  html?: HtmlPolicy;
  /** The HTML of a single-page audit (`Auditor.getPageHtml()`), stored under `html` */
  pageHtml?: PageHtml | undefined;
}

/** A page known by its URL alone, for a result that came without records */
function bareRecord(url: string, position: number): PageRecord {
  return {
    position,
    url,
    finalUrl: null,
    state: 'audited',
    statusCode: 0,
    firstStatus: 0,
    redirects: 0,
    redirectTarget: null,
    error: null,
    contentType: null,
    depth: null,
    indexability: 'indexable',
    indexabilityReason: null,
    nofollow: false,
    title: null,
    description: null,
    h1: null,
    canonical: null,
    lang: null,
    pageKind: null,
    wordCount: null,
    responseMs: null,
    sizeBytes: null,
    images: 0,
    inlinks: null,
    outlinks: null,
    externalLinks: 0,
    inSitemap: null,
    contentHash: null,
    mainHash: null,
    render: null,
    lcpMs: null,
    cls: null,
    inpMs: null,
    fcpMs: null,
    ttfbMs: null,
    tbtMs: null,
    domNodes: null,
    metrics: {},
  };
}

/** A finished result as pages with their findings, the shape a crawl records */
function pagesOf(result: AuditResult, records: readonly PageRecord[] | undefined): PageBatchEntry[] {
  const entries = new Map<string, PageBatchEntry>();
  const add = (page: PageRecord) => {
    const entry: PageBatchEntry = { page, categories: [] };
    if (!entries.has(page.url)) entries.set(page.url, entry);
    return entry;
  };
  const all = (records ?? []).map(add);
  const redirects = new Set((result.coverage?.redirectedPages ?? []).map(stripUserinfo));
  let next = Math.max(-1, ...all.map((entry) => entry.page.position)) + 1;
  const pageAt = (url: string): PageBatchEntry => {
    const known = entries.get(url);
    if (known) return known;
    const entry = add({ ...bareRecord(url, next++), ...(redirects.has(url) && { state: 'redirect' as const, indexability: 'redirect' as const }) });
    all.push(entry);
    return entry;
  };
  if (!records) for (const url of result.coverage?.pages ?? []) pageAt(stripUserinfo(url));

  for (const category of result.categoryResults) {
    const tallies = ruleTallies(category);
    const byPage = new Map<PageBatchEntry, PageCategory>();
    for (const row of category.results) {
      const page = pageAt(stripUserinfo(pageUrlOf(row, result.url)));
      let part = byPage.get(page);
      if (!part) {
        byPage.set(page, (part = { categoryId: category.categoryId, results: [], tallies: [] }));
        page.categories.push(part);
      }
      if (isListed(row)) part.results.push(row);
    }
    // Every count is written once, wherever its rule's findings are
    if (tallies.length > 0) {
      const first = pageAt(stripUserinfo(result.url));
      first.categories.push({ categoryId: category.categoryId, results: [], tallies });
    }
  }
  return all;
}

/**
 * Store what only the end of a run knows, and mark the audit completed. Call
 * it inside a transaction, after the audit's pages are written.
 */
export function finishAudit(db: AuditsDatabase, id: number, auditId: string, result: AuditResult, options: SaveAuditOptions): SavedAudit {
  const domain = domainOf(stripUserinfo(result.url));
  const sums = { overallScore: result.overallScore, totalRules: 0, passedCount: 0, warningCount: 0, failedCount: 0, pagesAudited: result.crawledPages };
  const raw = db.getDb();
  // Rows of an earlier end: a run taken for dead that was only asleep
  raw.prepare('DELETE FROM audit_categories WHERE audit_id = ?').run(id);
  db.insertCategories(
    id,
    result.categoryResults.map((category) => {
      const definition = getCategoryById(category.categoryId);
      sums.passedCount += category.passCount;
      sums.warningCount += category.warnCount;
      sums.failedCount += category.failCount;
      sums.totalRules += ruleTallies(category).reduce((n, rule) => n + pagesRun(rule), 0);
      return {
        categoryId: category.categoryId,
        categoryName: definition?.name ?? category.categoryId,
        score: category.score,
        weight: definition?.weight ?? 0,
        passCount: category.passCount,
        warnCount: category.warnCount,
        failCount: category.failCount,
      };
    })
  );
  if (options.site) writeSiteFiles(raw, id, options.site);
  if (result.extras?.linkScores) db.insertLinkScores(id, result.extras.linkScores);
  if (result.extras?.custom) db.insertCustomValues(id, result.extras.custom.extractions);

  const run = runOf(result, options);
  const extras = buildStoredExtras(result);
  raw
    .prepare('UPDATE audits SET run_json = ?, extras_json = ? WHERE id = ?')
    .run(run ? JSON.stringify(run) : null, extras ? JSON.stringify(extras) : null, id);
  db.completeAudit(auditId, sums);

  const previous = db.getPreviousAudit(domain, auditId);
  if (previous) db.recordComparison(id, previous.id);
  return { auditId, id, domain, previousAuditId: previous?.auditId ?? null };
}

/**
 * The engine records how it measured (scoring version, rule filters) on the
 * result; callers add what they know, such as the configured page limit.
 * Storing only the caller's hand-built copy lost the scoring version on
 * every surface but `analyze`, so compare read a model change as a site
 * regression.
 */
function runOf(result: AuditResult, options: SaveAuditOptions): AuditRunOptions | undefined {
  return options.run ? { ...result.run, ...options.run } : result.run;
}

/** The audit row as it is when the run starts, before anything is measured */
export function createAuditRow(db: AuditsDatabase, startUrl: string, options: SaveAuditOptions): { id: number; auditId: string } {
  const url = stripUserinfo(startUrl);
  const auditId = generateId();
  const { id } = db.createAudit({
    auditId,
    domain: domainOf(url),
    startUrl: url,
    source: options.source ?? 'cli',
    engineVersion: getVersion(),
    ...(options.run && { run: options.run }),
    ...(options.projectName && { projectName: options.projectName }),
    ...(options.config && { config: options.config }),
  });
  return { id, auditId };
}

/**
 * Persist a finished audit result, with its pages and what was found on them.
 *
 * @param result - The completed audit
 * @param options - Provenance, project name, config and the database to use
 * @returns Identifiers for the stored audit
 */
export function saveAuditToDatabase(result: AuditResult, options: SaveAuditOptions = {}): SavedAudit {
  const db = options.db ?? getAuditsDatabase();
  const pages = pagesOf(result, options.pages);
  const write = db.getDb().transaction((): SavedAudit => {
    const { id, auditId } = createAuditRow(db, result.url, options);
    new PageStore(db.getDb(), id).write(pages);
    writeAuditLinks(db.getDb(), id, options.pages && options.links);
    writeAuditFiles(db.getDb(), id, options.pages && options.files);
    return finishAudit(db, id, auditId, result, options);
  });
  const saved = withBusyRetry(() => write(), options.retry);
  const { html, pageHtml } = options;
  if (html && pageHtml) {
    const recorder = HtmlRecorder.begin(db.html, html, { auditId: saved.auditId, url: result.url, crawl: false }, options.retry);
    recorder?.add(result.url, () => pageHtml);
    recorder?.finish();
  }
  return saved;
}

/** Most bytes one extras section may take; a larger one is stored as a marker */
export const MAX_EXTRAS_SECTION_BYTES = 1024 * 1024;

/** Most error pages a stored audit names; `errorResponses` counts them all */
const ERROR_PAGES_SAMPLE = 50;

/**
 * The coverage notes a crawl adds to its counts: redirected URLs and error
 * pages, URLs bot protection answered, URLs past the page limit, redirect loops, redirects
 * off the host, URLs robots.txt kept out, link forms checked, a robots.txt
 * that could not be read, sitemap pages, the hosts crawled and those left out, pages whose render did not finish, and final URLs.
 * Every URL is stored without credentials.
 */
function storedCoverageDetail(coverage: AuditResult['coverage']): Record<string, unknown> | undefined {
  if (!coverage) return undefined;
  const detail: Record<string, unknown> = {};
  if (coverage.redirected) detail['redirected'] = coverage.redirected;
  if (coverage.redirectsJudged) detail['redirectsJudged'] = coverage.redirectsJudged;
  if (coverage.errorResponses) {
    detail['errorResponses'] = coverage.errorResponses;
    detail['errorPagesSample'] = (coverage.errorPages ?? coverage.errorPagesSample ?? []).slice(0, ERROR_PAGES_SAMPLE).map(stripUserinfo);
  }
  if (coverage.botProtected) {
    detail['botProtected'] = coverage.botProtected;
    detail['botProtectedSample'] = (coverage.botProtectedSample ?? []).map(stripUserinfo);
  }
  if (coverage.pageLimit) detail['pageLimit'] = coverage.pageLimit;
  if (coverage.loops) detail['loops'] = coverage.loops;
  if (coverage.offHost) {
    detail['offHost'] = coverage.offHost;
    detail['offHostSample'] = (coverage.offHostSample ?? []).map(stripUserinfo);
  }
  if (coverage.notHtml) {
    detail['notHtml'] = coverage.notHtml;
    detail['notHtmlSample'] = coverage.notHtmlSample ?? [];
  }
  if (coverage.robotsBlocked) {
    detail['robotsBlocked'] = coverage.robotsBlocked;
    detail['robotsBlockedSample'] = (coverage.robotsBlockedSample ?? []).map(stripUserinfo);
  }
  if (coverage.formChecksEligible) {
    detail['formChecks'] = coverage.formChecks ?? 0;
    detail['formChecksEligible'] = coverage.formChecksEligible;
  }
  if (coverage.sitemapEligible) {
    detail['sitemapEligible'] = coverage.sitemapEligible;
    detail['sitemapChecked'] = coverage.sitemapChecked ?? 0;
    detail['sitemapCap'] = coverage.sitemapCap ?? coverage.sitemapEligible;
    detail['sitemapNotChecked'] = coverage.sitemapNotChecked ?? 0;
  }
  for (const name of ['filesNotAsked', 'filesHostStopped', 'filesNotListed'] as const) if (coverage[name]) detail[name] = coverage[name];
  if (coverage.sitemapPages) detail['sitemapPages'] = coverage.sitemapPages;
  if (coverage.hosts) detail['hosts'] = coverage.hosts;
  if (coverage.outOfScope) {
    detail['outOfScope'] = coverage.outOfScope;
    detail['outOfScopeHosts'] = coverage.outOfScopeHosts ?? coverage.outOfScope.length;
  }
  if (coverage.notRendered) {
    detail['notRendered'] = coverage.notRendered;
    detail['renderTimeLimited'] = coverage.renderTimeLimited ?? 0;
    detail['notRenderedSample'] = (coverage.notRenderedSample ?? []).map(({ url, problem }) => ({ url: stripUserinfo(url), problem }));
  }
  if (coverage.robotsTxtProblem) {
    detail['robotsTxtProblem'] = { url: stripUserinfo(coverage.robotsTxtProblem.url), problem: coverage.robotsTxtProblem.problem };
  }
  if (coverage.sitemapProblems?.length) detail['sitemapProblems'] = coverage.sitemapProblems;
  if (coverage.sitemapsNotRead) detail['sitemapsNotRead'] = coverage.sitemapsNotRead;
  if (coverage.sitemapUrlLimit) detail['sitemapUrlLimit'] = coverage.sitemapUrlLimit;
  if (coverage.shellPages) detail['shellPages'] = coverage.shellPages;
  if (coverage.finalUrls && Object.keys(coverage.finalUrls).length > 0) {
    detail['finalUrls'] = Object.fromEntries(
      Object.entries(coverage.finalUrls).map(([requested, served]) => [stripUserinfo(requested), stripUserinfo(served)])
    );
  }
  return Object.keys(detail).length > 0 ? detail : undefined;
}

/**
 * The run-level data stored beside an audit's results.
 *
 * The score cap and the staging waivers used to be lost on save, so history,
 * `seomator report` and the dashboard showed a capped score with no reason.
 * Each section is capped: one oversized section is stored as
 * `{ truncated: true, bytes }` instead of pushing the row past what a detail
 * view should read whole.
 */
export function buildStoredExtras(result: AuditResult): Record<string, unknown> | undefined {
  const sections: Record<string, unknown> = {};
  if (result.scoreCap) sections['scoreCap'] = result.scoreCap;
  if (result.waivedCaps) sections['waivedCaps'] = result.waivedCaps;
  // How a crawl ended and what it could not measure. Stored results are one
  // row per rule, so these counts are the only record of the gaps.
  if (result.completionState) {
    const { attempted, measured, rateLimited, failed, notFetched } = result.coverage ?? {};
    sections['completion'] = { state: result.completionState, attempted, measured, rateLimited, failed, notFetched };
  }
  // What the coverage line says beyond the page counts: loops, URLs robots.txt
  // kept out, a robots.txt that could not be read, and where pages were served
  // from. Every URL is stored without credentials.
  const coverageDetail = storedCoverageDetail(result.coverage);
  if (coverageDetail) {
    // Final URLs alone can pass the section limit on a site whose links all
    // redirect, and took every other note with them. Each page's row has its
    // own, and the reader puts them back from there (`dashboard/queries.ts`)
    if (Buffer.byteLength(JSON.stringify(coverageDetail), 'utf8') > MAX_EXTRAS_SECTION_BYTES) {
      delete coverageDetail['finalUrls'];
      coverageDetail['finalUrlsInPages'] = true;
    }
    sections['coverageDetail'] = coverageDetail;
  }

  const overrides: Record<string, unknown> = {};
  for (const category of result.categoryResults) {
    for (const rule of ruleTallies(category)) {
      if (rule.overridden) overrides[rule.ruleId] = rule.overridden;
    }
  }
  if (Object.keys(overrides).length > 0) sections['overrides'] = overrides;

  for (const [key, value] of Object.entries(result.extras ?? {})) {
    // Link Scores have a table of their own; the summary stays here
    if (key === 'linkScores') continue;
    // Extracted values have a table of their own; counts stay here
    if (key === 'custom' && result.extras?.custom) {
      sections['custom'] = {
        searches: result.extras.custom.searches,
        extractions: result.extras.custom.extractions.map((e) => ({ name: e.name, pages: [], pageCount: e.pages.length })),
      };
      continue;
    }
    if (value !== undefined && !(key in sections)) sections[key] = value;
  }

  for (const [key, value] of Object.entries(sections)) {
    const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
    if (bytes > MAX_EXTRAS_SECTION_BYTES) sections[key] = { truncated: true, bytes };
  }
  return Object.keys(sections).length > 0 ? sections : undefined;
}
