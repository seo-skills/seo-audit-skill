/**
 * Database record types for SQLite storage
 *
 * Naming conventions:
 * - Db* prefix: Raw database record (matches SQLite column names)
 * - Hydrated*: Enriched record with parsed JSON fields
 * - *Options: Query/filter options for list operations
 */

import type { RuleStatus, AuditRunOptions } from '../types.js';

// The run options belong to the result, not to its persistence; re-exported so
// existing storage imports keep working.
export type { AuditRunOptions };
import type { PartialSeomatorConfig } from '../config/schema.js';

// =============================================================================
// Audits Database Types (centralized at ~/.seomator/audits.db)
// =============================================================================

/**
 * Audit status values.
 *
 * `interrupted`: the run stopped before it finished (cancelled, killed, or it
 * failed part way). Its pages and results up to then are stored; its scores
 * and counts cover those pages, without the rules that need the whole site.
 */
export type AuditStatus = 'running' | 'completed' | 'interrupted' | 'failed';

/**
 * Which surface produced an audit.
 */
export type AuditSource = 'cli' | 'dashboard' | 'desktop' | 'api' | 'mcp';

/**
 * The options an audit ran with, recorded so a run can be repeated the same
 * way and so a stored audit can explain itself.
 */

/**
 * Audit record - represents a complete SEO audit
 */
export interface DbAudit {
  id: number;
  audit_id: string;
  domain: string;
  project_name: string | null;
  crawl_id: string | null;
  start_url: string;
  overall_score: number;
  total_rules: number;
  passed_count: number;
  warning_count: number;
  failed_count: number;
  pages_audited: number;
  config_json: string | null;
  started_at: string;
  completed_at: string | null;
  status: AuditStatus;
  /** NULL on rows written before 3.4.0 */
  source: string | null;
  /** NULL on rows written before 3.4.0 */
  engine_version: string | null;
  /** NULL on rows written before 3.4.0 */
  run_json: string | null;
  /** NULL on rows written before 8.0.0, and when the run had nothing to store */
  extras_json?: string | null;
}

/**
 * Audit with parsed fields
 */
export interface HydratedAudit {
  id: number;
  auditId: string;
  domain: string;
  projectName: string | null;
  crawlId: string | null;
  startUrl: string;
  overallScore: number;
  totalRules: number;
  passedCount: number;
  warningCount: number;
  failedCount: number;
  pagesAudited: number;
  config: PartialSeomatorConfig | null;
  startedAt: Date;
  completedAt: Date | null;
  status: AuditStatus;
  /** null for audits stored before 3.4.0 */
  source: AuditSource | null;
  /** null for audits stored before 3.4.0 — shown as "unknown", never as "changed" */
  engineVersion: string | null;
  /** null for audits stored before 3.4.0 */
  run: AuditRunOptions | null;
  /**
   * Run-level data stored with the audit (caps, override marks, crawl-wide
   * sections). Null when none was stored, or when the stored value could not
   * be read.
   */
  extras: Record<string, unknown> | null;
}

/**
 * Audit summary for listing
 */
export interface AuditSummary {
  id: number;
  auditId: string;
  domain: string;
  projectName: string | null;
  startUrl: string;
  overallScore: number;
  pagesAudited: number;
  passedCount: number;
  warningCount: number;
  failedCount: number;
  startedAt: Date;
  completedAt: Date | null;
  status: AuditStatus;
  source: AuditSource | null;
  engineVersion: string | null;
}

/**
 * Category result record
 */
export interface DbAuditCategory {
  id: number;
  audit_id: number;
  category_id: string;
  category_name: string;
  score: number;
  weight: number;
  pass_count: number;
  warn_count: number;
  fail_count: number;
}

/**
 * Category result with hydrated fields
 */
export interface HydratedAuditCategory {
  id: number;
  auditId: number;
  categoryId: string;
  categoryName: string;
  score: number;
  weight: number;
  passCount: number;
  warnCount: number;
  failCount: number;
}

/**
 * Rule result status.
 *
 * Re-exported from the engine rather than declared again: two independent
 * copies of this union is how a new status value could cross the storage
 * boundary through a cast without the type checker noticing.
 */
export type RuleResultStatus = RuleStatus;

/**
 * Per-rule, per-page audit result record
 */
export interface DbAuditResult {
  id: number;
  audit_id: number;
  category_id: string;
  rule_id: string;
  rule_name: string;
  page_url: string;
  page_url_hash: string;
  status: RuleResultStatus;
  score: number;
  message: string;
  details_json: string | null;
  executed_at: string;
  /**
   * The rule's declared weight for this result. 0 marks a check that could not
   * take a reading (see `notMeasured()`); NULL on rows written before 3.4.0,
   * which are read as weight 1 — the behaviour they had.
   */
  weight: number | null;
}

/**
 * Audit result with parsed fields
 */
export interface HydratedAuditResult {
  id: number;
  auditId: number;
  categoryId: string;
  ruleId: string;
  ruleName: string;
  pageUrl: string;
  pageUrlHash: string;
  status: RuleResultStatus;
  score: number;
  message: string;
  details: Record<string, unknown> | null;
  executedAt: Date;
  /** See `DbAuditResult.weight`; null means "written before 3.4.0" */
  weight: number | null;
}

/**
 * One rule of one audit, aggregated across every page it ran on.
 *
 * This is what the dashboard and `report` show: a 1,000-page crawl produces
 * ~332,000 result rows but only ~330 of these.
 */
export interface StoredRuleSummary {
  categoryId: string;
  ruleId: string;
  ruleName: string;
  /** Worst status among measured pages; 'warn' when nothing was measured */
  status: RuleResultStatus;
  /** Score of the worst measured page; 50 when nothing was measured */
  score: number;
  /** Message of the worst measured page */
  message: string;
  details: Record<string, unknown> | null;
  totalPages: number;
  /** Pages where the rule took a reading (weight not 0) */
  measuredPages: number;
  /** Measured pages that did not pass */
  affectedPages: number;
  /** Measured pages that failed; the rest of `affectedPages` warned */
  failedPages: number;
  /** True when every page row has weight 0 */
  notMeasured: boolean;
  /** Up to five pages, worst first */
  samplePages: Array<{ pageUrl: string; status: RuleResultStatus; message: string }>;
  /** From an advisory rule: reported, not counted in the score */
  advisory: boolean;
  /** Why the rule took no reading, when it measured nothing; null when unrecorded */
  reason: string | null;
}

/**
 * Audit comparison record
 */
export interface DbAuditComparison {
  id: number;
  current_audit_id: number;
  previous_audit_id: number;
  domain: string;
  score_delta: number;
  category_deltas_json: string | null;
  new_issues_count: number;
  fixed_issues_count: number;
  compared_at: string;
}

/**
 * Category score delta
 */
export interface CategoryDelta {
  categoryId: string;
  categoryName: string;
  previousScore: number;
  currentScore: number;
  delta: number;
}

/**
 * Audit comparison with parsed fields
 */
export interface HydratedAuditComparison {
  id: number;
  currentAuditId: number;
  previousAuditId: number;
  domain: string;
  scoreDelta: number;
  categoryDeltas: CategoryDelta[];
  newIssuesCount: number;
  fixedIssuesCount: number;
  comparedAt: Date;
}

// =============================================================================
// Query Options
// =============================================================================

/**
 * Pagination options
 */
export interface PaginationOptions {
  limit?: number;
  offset?: number;
}

/**
 * Audit query options
 */
export interface AuditQueryOptions extends PaginationOptions {
  domain?: string;
  projectName?: string;
  minScore?: number;
  maxScore?: number;
  since?: Date;
  until?: Date;
  status?: AuditStatus;
}

/**
 * Rule result query options
 */
export interface RuleResultQueryOptions extends PaginationOptions {
  categoryId?: string;
  ruleId?: string;
  status?: RuleResultStatus;
  pageUrl?: string;
}

// =============================================================================
// Input Types (for creating records)
// =============================================================================

/**
 * Input for creating an audit
 */
export interface CreateAuditInput {
  auditId: string;
  domain: string;
  projectName?: string;
  crawlId?: string;
  startUrl: string;
  config?: PartialSeomatorConfig;
  source?: AuditSource;
  engineVersion?: string;
  run?: AuditRunOptions;
  /** Run-level data: caps, override marks and crawl-wide sections */
  extras?: Record<string, unknown>;
}

/**
 * Input for inserting a category result
 */
export interface InsertCategoryInput {
  categoryId: string;
  categoryName: string;
  score: number;
  weight: number;
  passCount: number;
  warnCount: number;
  failCount: number;
}

/**
 * Input for inserting a rule result
 */
export interface InsertResultInput {
  categoryId: string;
  ruleId: string;
  ruleName: string;
  pageUrl: string;
  status: RuleResultStatus;
  score: number;
  message: string;
  details?: Record<string, unknown>;
  /** Defaults to 1; pass 0 for a not-measured result */
  weight?: number;
  /** Why a not-measured result took no reading */
  reason?: string;
  /** From an advisory rule */
  advisory?: boolean;
}

// =============================================================================
// Migration Types
// =============================================================================

/**
 * Migration record
 */
export interface DbMigration {
  id: number;
  name: string;
  applied_at: string;
}

/**
 * Migration definition
 */
export interface Migration {
  name: string;
  up: (db: unknown) => void;
  down?: (db: unknown) => void;
}

/**
 * Migration result
 */
export interface MigrationResult {
  applied: string[];
  skipped: string[];
  errors: Array<{ name: string; error: string }>;
}
