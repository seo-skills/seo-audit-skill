import type Database from 'better-sqlite3';
import { openDatabase } from '../open-database.js';
import * as fs from 'fs';
import * as path from 'path';
import { getAuditsDbPath, getGlobalDir } from '../paths.js';
import { initializeAuditsSchema, getAuditsDbStats } from './schema.js';
import * as audits from './audits.js';
import * as results from './results.js';
import * as issues from './issues.js';
import * as pages from './pages.js';
import type { PageMetricValues } from '../../types.js';
import { crawlDiff, getRulePageChanges, type CrawlDiff, type RulePageChange } from './crawl-diff.js';
import { sweepInterrupted } from './runs.js';
import { getSiteFiles, type StoredSiteFiles } from './site-files.js';
import * as comparisons from './comparisons.js';
import type { AuditComparison, ScoreTrendPoint } from './comparisons.js';
import { HtmlStore } from '../html-store.js';
import type {
  HydratedAudit,
  StoredRuleSummary,
  HydratedAuditCategory,
  HydratedAuditResult,
  HydratedIssue,
  HydratedAuditComparison,
  AuditSummary,
  AuditQueryOptions,
  RuleResultQueryOptions,
  IssueQueryOptions,
  CreateAuditInput,
  InsertCategoryInput,
  InsertResultInput,
  InsertIssueInput,
  RuleResultStatus,
  IssueSeverity,
  CategoryDelta,
} from '../types.js';

/**
 * Centralized SQLite database for storing audit results
 *
 * Stored at ~/.seomator/audits.db to enable:
 * - Cross-project analytics
 * - Historical trend tracking
 * - Audit comparisons
 */
export class AuditsDatabase {
  private db: Database.Database;
  private static instance: AuditsDatabase | null = null;
  /** Where this instance's file lives */
  readonly path: string;
  /** The stored HTML of the audits' pages, in `html.db` beside this file; opened when first used */
  readonly html: HtmlStore;

  /**
   * Open or create an audits database file
   */
  private constructor(dbPath: string) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.path = dbPath;
    this.db = openDatabase(dbPath);

    initializeAuditsSchema(this.db);
    sweepInterrupted(this.db);
    this.html = new HtmlStore(this.db, dbPath);
  }

  /**
   * Get the singleton instance at the global path (`$SEOMATOR_HOME/audits.db`)
   */
  static getInstance(): AuditsDatabase {
    if (!AuditsDatabase.instance) {
      const globalDir = getGlobalDir();
      if (!fs.existsSync(globalDir)) {
        fs.mkdirSync(globalDir, { recursive: true });
      }
      AuditsDatabase.instance = new AuditsDatabase(getAuditsDbPath());
    }
    return AuditsDatabase.instance;
  }

  /**
   * Open a database at an explicit path, outside the singleton.
   *
   * For tests and for tools that need a second connection. The caller owns
   * it and must `close()` it.
   */
  static open(dbPath: string): AuditsDatabase {
    return new AuditsDatabase(dbPath);
  }

  /**
   * Close the singleton instance
   */
  static closeInstance(): void {
    if (AuditsDatabase.instance) {
      AuditsDatabase.instance.close();
      AuditsDatabase.instance = null;
    }
  }

  /**
   * Get the underlying database instance (for advanced operations)
   */
  getDb(): Database.Database {
    return this.db;
  }

  /**
   * Close the database connection
   */
  close(): void {
    this.html.close();
    this.db.close();
  }

  /**
   * Get database statistics
   */
  getStats(): {
    audits: number;
    categories: number;
    results: number;
    issues: number;
    pages: number;
    comparisons: number;
    dbSizeBytes: number;
  } {
    return getAuditsDbStats(this.db);
  }

  // ===========================================================================
  // Audit Operations
  // ===========================================================================

  /**
   * Create a new audit
   */
  createAudit(input: CreateAuditInput): HydratedAudit {
    return audits.createAudit(this.db, input);
  }

  /**
   * Get an audit by its ID (e.g., "2024-01-23-abc123")
   */
  getAudit(auditId: string): HydratedAudit | null {
    return audits.getAudit(this.db, auditId);
  }

  /**
   * Get an audit by database ID
   */
  getAuditById(id: number): HydratedAudit | null {
    return audits.getAuditById(this.db, id);
  }

  /**
   * Get the most recent audit for a domain
   */
  getLatestAudit(domain: string): HydratedAudit | null {
    return audits.getLatestAudit(this.db, domain);
  }

  /**
   * Get the previous completed audit of the same kind, for comparison
   */
  getPreviousAudit(domain: string, beforeAuditId: string): HydratedAudit | null {
    return audits.getPreviousAudit(this.db, domain, beforeAuditId);
  }

  /**
   * List audits with optional filtering
   */
  listAudits(options?: AuditQueryOptions): AuditSummary[] {
    return audits.listAudits(this.db, options);
  }

  /**
   * Complete an audit with final results
   */
  completeAudit(
    auditId: string,
    stats: {
      overallScore: number;
      totalRules: number;
      passedCount: number;
      warningCount: number;
      failedCount: number;
      pagesAudited: number;
    }
  ): HydratedAudit | null {
    return audits.completeAudit(this.db, auditId, stats);
  }

  /**
   * Fail an audit
   */
  failAudit(auditId: string): HydratedAudit | null {
    return audits.failAudit(this.db, auditId);
  }

  /**
   * Delete an audit and all associated data
   */
  deleteAudit(auditId: string): boolean {
    const deleted = audits.deleteAudit(this.db, auditId);
    if (deleted) {
      try {
        this.html.delete(auditId);
      } catch {
        // Locked by another process: HTML without an audit goes when the next audit ends
      }
    }
    return deleted;
  }

  /**
   * Get audit count
   */
  getAuditCount(domain?: string): number {
    return audits.getAuditCount(this.db, domain);
  }

  /**
   * Get unique domains with audits
   */
  getAuditedDomains(): string[] {
    return audits.getAuditedDomains(this.db);
  }

  // ===========================================================================
  // Category Operations
  // ===========================================================================

  /**
   * Insert category results
   */
  insertCategories(auditId: number, categories: InsertCategoryInput[]): number {
    return results.insertCategories(this.db, auditId, categories);
  }

  /**
   * Get category results for an audit
   */
  getCategories(auditId: number): HydratedAuditCategory[] {
    return results.getCategories(this.db, auditId);
  }

  /**
   * Get a specific category result
   */
  getCategory(auditId: number, categoryId: string): HydratedAuditCategory | null {
    return results.getCategory(this.db, auditId, categoryId);
  }

  // ===========================================================================
  // Result Operations
  // ===========================================================================

  /**
   * Insert rule results
   */
  /** One row per page: a crawl's Link Scores, too many for the extras row */
  insertLinkScores(auditId: number, scores: Record<string, number>): void {
    const insert = this.db.prepare('INSERT INTO audit_link_scores (audit_id, url, score) VALUES (?, ?, ?)');
    for (const [url, score] of Object.entries(scores)) insert.run(auditId, url, score);
  }

  /** Every value the run's extractions pulled, one row per value */
  insertCustomValues(auditId: number, extractions: Array<{ name: string; pages: Array<{ url: string; values: string[] }> }>): void {
    const insert = this.db.prepare(
      'INSERT INTO audit_custom_values (audit_id, extraction, url, position, value) VALUES (?, ?, ?, ?, ?)'
    );
    for (const extraction of extractions) {
      for (const page of extraction.pages) {
        page.values.forEach((value, position) => insert.run(auditId, extraction.name, page.url, position, value));
      }
    }
  }

  /** A stored audit's extracted values, grouped as the run reported them */
  getCustomValues(auditId: number): Map<string, Array<{ url: string; values: string[] }>> {
    const rows = this.db
      .prepare('SELECT extraction, url, value FROM audit_custom_values WHERE audit_id = ? ORDER BY rowid')
      .all(auditId) as Array<{ extraction: string; url: string; value: string }>;
    const byName = new Map<string, Array<{ url: string; values: string[] }>>();
    for (const row of rows) {
      const pages = byName.get(row.extraction) ?? [];
      const last = pages[pages.length - 1];
      if (last && last.url === row.url) last.values.push(row.value);
      else pages.push({ url: row.url, values: [row.value] });
      byName.set(row.extraction, pages);
    }
    return byName;
  }

  /** A stored audit's Link Scores by page URL; empty when it has none */
  getLinkScores(auditId: number): Record<string, number> {
    const rows = this.db.prepare('SELECT url, score FROM audit_link_scores WHERE audit_id = ?').all(auditId) as Array<{ url: string; score: number }>;
    return Object.fromEntries(rows.map((row) => [row.url, row.score]));
  }

  insertResults(auditId: number, resultInputs: InsertResultInput[]): number {
    return results.insertResults(this.db, auditId, resultInputs);
  }

  /**
   * Get results with filtering (capped at 1,000 rows unless `limit` is given)
   */
  getResults(auditId: number, options?: RuleResultQueryOptions): HydratedAuditResult[] {
    return results.getResults(this.db, auditId, options);
  }

  /**
   * Every stored result row of an audit, uncapped: what did not pass, plus the
   * passes of an audit from before schema 10.
   */
  getAllResults(auditId: number): HydratedAuditResult[] {
    return results.getAllResults(this.db, auditId);
  }

  /**
   * One aggregated summary per rule, computed in SQL. For display.
   */
  getRuleSummaries(auditId: number): StoredRuleSummary[] {
    return results.getRuleSummaries(this.db, auditId);
  }

  /**
   * Every page this audit stored results for, in first-seen order.
   */
  getAuditPages(auditId: number): string[] {
    return results.getAuditPages(this.db, auditId);
  }

  /**
   * Get results by rule
   */
  getResultsByRule(auditId: number, ruleId: string): HydratedAuditResult[] {
    return results.getResultsByRule(this.db, auditId, ruleId);
  }

  /**
   * Get results by status
   */
  getResultsByStatus(auditId: number, status: RuleResultStatus): HydratedAuditResult[] {
    return results.getResultsByStatus(this.db, auditId, status);
  }

  /**
   * Get results for a page
   */
  getResultsByPage(auditId: number, pageUrl: string): HydratedAuditResult[] {
    return results.getResultsByPage(this.db, auditId, pageUrl);
  }

  /**
   * Get failed results
   */
  getFailedResults(auditId: number): HydratedAuditResult[] {
    return results.getFailedResults(this.db, auditId);
  }

  /**
   * Get result counts
   */
  getResultCounts(auditId: number): { pass: number; warn: number; fail: number; notMeasured: number; total: number } {
    return results.getResultCounts(this.db, auditId);
  }

  /**
   * Get failed rules
   */
  getFailedRules(auditId: number): Array<{ ruleId: string; ruleName: string; failCount: number }> {
    return results.getFailedRules(this.db, auditId);
  }

  // ===========================================================================
  // Issue Operations
  // ===========================================================================

  /**
   * Insert issues
   */
  insertIssues(auditId: number, issueInputs: InsertIssueInput[]): number {
    return issues.insertIssues(this.db, auditId, issueInputs);
  }

  /**
   * Get issues with filtering
   */
  getIssues(auditId: number, options?: IssueQueryOptions): HydratedIssue[] {
    return issues.getIssues(this.db, auditId, options);
  }

  /**
   * Get issues by severity
   */
  getIssuesBySeverity(auditId: number, severity: IssueSeverity): HydratedIssue[] {
    return issues.getIssuesBySeverity(this.db, auditId, severity);
  }

  /**
   * Get critical issues
   */
  getCriticalIssues(auditId: number): HydratedIssue[] {
    return issues.getCriticalIssues(this.db, auditId);
  }

  /**
   * Get top priority issues
   */
  getTopPriorityIssues(auditId: number, limit?: number): HydratedIssue[] {
    return issues.getTopPriorityIssues(this.db, auditId, limit);
  }

  /**
   * Get issue counts
   */
  getIssueCounts(auditId: number): { critical: number; warning: number; info: number; total: number } {
    return issues.getIssueCounts(this.db, auditId);
  }

  /**
   * Generate issues from results
   */
  generateIssuesFromResults(auditId: number): number {
    return issues.generateIssuesFromResults(this.db, auditId);
  }

  // ===========================================================================
  // Pages (audits stored since schema 10; an older one has none)
  // ===========================================================================

  /** A filtered, sorted slice of an audit's pages, with how many match */
  listPages(auditId: number, options?: pages.PageListOptions): { total: number; pages: pages.StoredPageRow[] } {
    return pages.listPages(this.db, auditId, options);
  }

  /** An audit's robots.txt and sitemap URLs; null when they were not stored */
  getSiteFiles(auditId: number): StoredSiteFiles | null {
    return getSiteFiles(this.db, auditId);
  }

  /** One page by its id (`audit_pages.id`) */
  getPage(pageId: number): pages.StoredPageRow | null {
    return pages.getPage(this.db, pageId);
  }

  /** One page of an audit by its URL */
  getPageByUrl(auditId: number, url: string): pages.StoredPageRow | null {
    return pages.getPageByUrl(this.db, auditId, url);
  }

  /** What an audit's rules found on one page, worst first */
  getPageFindings(pageId: number): pages.PageFinding[] {
    return pages.getPageFindings(this.db, pageId);
  }

  /** Per rule, how many pages came to have the issue and how many lost it */
  getRulePageChanges(currentAuditId: number, previousAuditId: number): RulePageChange[] {
    return getRulePageChanges(this.db, currentAuditId, previousAuditId, this.html);
  }

  /**
   * What changed between two audits, page by page and rule by rule, as every
   * surface shows it. Worked out once per pair and kept for this connection.
   */
  crawlDiff(currentAuditId: number, previousAuditId: number): CrawlDiff {
    return crawlDiff(this.db, currentAuditId, previousAuditId, this.html);
  }

  /** Pages whose stored facts differ between two audits, with both values */
  getPageFactChanges(currentAuditId: number, previousAuditId: number, options?: pages.FactChangeOptions): pages.PageFactChange[] {
    return pages.getPageFactChanges(this.db, currentAuditId, previousAuditId, options);
  }

  /** Every number measured on a page, by metric name (`METRICS` describes them) */
  getPageMetrics(pageId: number): PageMetricValues {
    return pages.getPageMetrics(this.db, pageId);
  }

  /** Numbers measured on a page in both audits that differ, with both values */
  getPageMetricChanges(currentAuditId: number, previousAuditId: number, options?: pages.MetricChangeOptions): pages.PageMetricChange[] {
    return pages.getPageMetricChanges(this.db, currentAuditId, previousAuditId, options);
  }

  /** Mark runs whose process is gone as interrupted; done on open as well */
  sweepInterrupted(): number {
    return sweepInterrupted(this.db);
  }

  // ===========================================================================
  // Comparison Operations
  // ===========================================================================

  /**
   * Compute a comparison without storing it
   */
  buildComparison(currentAuditId: number, previousAuditId: number): AuditComparison | null {
    return comparisons.buildComparison(this.db, currentAuditId, previousAuditId);
  }

  /**
   * Compute and store a comparison (the save path does this once per audit)
   */
  recordComparison(currentAuditId: number, previousAuditId: number): HydratedAuditComparison | null {
    return comparisons.recordComparison(this.db, currentAuditId, previousAuditId);
  }

  /**
   * Get comparison for an audit
   */
  getComparison(currentAuditId: number): HydratedAuditComparison | null {
    return comparisons.getComparison(this.db, currentAuditId);
  }

  /**
   * Get comparisons for a domain
   */
  getComparisonsByDomain(domain: string, limit?: number): HydratedAuditComparison[] {
    return comparisons.getComparisonsByDomain(this.db, domain, limit);
  }

  /**
   * Get score trend for a domain
   */
  getScoreTrend(domain: string, limit?: number): ScoreTrendPoint[] {
    return comparisons.getScoreTrend(this.db, domain, limit);
  }
}

/**
 * Get the audits database singleton
 */
export function getAuditsDatabase(): AuditsDatabase {
  return AuditsDatabase.getInstance();
}

/**
 * Close the audits database singleton
 */
export function closeAuditsDatabase(): void {
  AuditsDatabase.closeInstance();
}

export { diffRules, diffRuleSummaries, rollupByRule } from './rule-diff.js';
export { METRICS } from './pages.js';
export type {
  FactChangeOptions,
  MetricChangeOptions,
  MetricInfo,
  PageMetricChange,
  PageFactChange,
  PageFinding,
  PageListOptions,
  StoredPageRow,
} from './pages.js';
export type { CrawlDiff, RulePageChange } from './crawl-diff.js';
export type * from './crawl-diff-model.js';
export type { RuleChange, RuleDiff } from './rule-diff.js';

// Re-export types
export type {
  AuditComparison,
  ScoreTrendPoint,
  StoredRuleSummary,
  HydratedAudit,
  HydratedAuditCategory,
  HydratedAuditResult,
  HydratedIssue,
  HydratedAuditComparison,
  AuditSummary,
  AuditQueryOptions,
  RuleResultQueryOptions,
  IssueQueryOptions,
  CreateAuditInput,
  InsertCategoryInput,
  InsertResultInput,
  InsertIssueInput,
  RuleResultStatus,
  IssueSeverity,
  CategoryDelta,
};
