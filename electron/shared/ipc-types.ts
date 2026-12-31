/**
 * Typed IPC channel contract between main and renderer processes.
 *
 * The shapes themselves come from `src/dashboard/contract.ts` and the shared
 * run controller, so the desktop app and the web dashboard show stored audits
 * through the same types. Only the channel names are Electron's own.
 *
 * Channels follow a namespace:action pattern:
 * - audit:*  — audit lifecycle events
 * - db:*     — database queries (invoke/handle pattern)
 */

import type { PageDocument } from '../../src/diff/index.js';
import type { AuditQueryOptions, AuditStatus } from '../../src/storage/types.js';

export type {
  AuditSummaryDto,
  AuditMetaDto,
  AuditDetail,
  ComparisonNotice,
  CrawlChanges,
  DomainSummary,
  RuleMetadata,
  RuleSummary,
  ScoreTrendPointDto,
  StoredComparison,
  UpdateStatusDto,
} from '../../src/dashboard/contract.js';

export type { AuditHtmlDto, PageHtmlDto, PageLinesDto, PageLinesQuery } from '../../src/dashboard/html-api.js';
export type {
  BlockKind,
  ChangeSide,
  DiffAspect,
  DiffCell,
  DiffChange,
  DiffHunk,
  DiffPart,
  DiffRow,
  DiffSpan,
  DiffView,
  NoiseKind,
  PageDiff,
  PageDocument,
  PageVersion,
  StoredPageDiff,
  StoredPageDiffOptions,
  TextBlock,
} from '../../src/diff/index.js';
export type {
  ChangeKind,
  PageChange,
  PageChangeQuery,
  PageComparison,
} from '../../src/storage/audits-db/crawl-diff-model.js';

export type { PageContentsDto, PageImage, StructuredItem } from '../../src/dashboard/page-contents.js';
export type { PageSchemaDto } from '../../src/dashboard/page-schema.js';
export type { AuditPagesDto, PageDetailDto, PageHistoryRow, PageNumber, PagePlaceDto, PagesOverviewDto } from '../../src/dashboard/pages.js';
export type { PageQuery, PageRow, PageValue } from '../../src/storage/audits-db/page-explorer-model.js';
export type { AllLinksDto, AuditLinksDto, BrokenLinksDto } from '../../src/dashboard/links.js';
export type {
  AllLinksCounts,
  AllLinksQuery,
  AnchorNumbers,
  AnchorSummary,
  LinkCheck,
  LinkCheckCounts,
  LinkCounts,
  LinkList,
  LinkQuery,
  LinkRow,
  LinkTargetQuery,
  LinkTargetRow,
  LinkType,
  TargetSummary,
} from '../../src/storage/audits-db/links-model.js';
export type { ProjectSettingsDto } from '../../src/dashboard/project-settings.js';
export type { CsvDelimiterName } from '../../src/shared/csv.js';

export type { MenuCounts } from '../../src/dashboard/menu-counts.js';
export type { AuditDuplicatesDto, AuditFoldersDto, HistoryAudit, RuleHistoryDto } from '../../src/dashboard/site-views.js';
export type {
  DuplicateGroup,
  DuplicateKind,
  DuplicateKindSummary,
  DuplicateMember,
  DuplicateQuery,
  DuplicateState,
  FolderQuery,
  FolderRow,
  FolderRule,
  RuleHistoryQuery,
  RuleHistoryRow,
} from '../../src/storage/audits-db/site-views-model.js';

export type { AuditFilesDto } from '../../src/dashboard/files.js';
export type { FileCell, FileCheckFilter, FileQuery, FileRow, FileScope } from '../../src/storage/audits-db/files-model.js';
export type { FileKind, FileVerdict } from '../../src/types/files.js';
export type { SiteReportsDto } from '../../src/dashboard/site-reports.js';
export type { SiteReportQuery, SiteReports } from '../../src/storage/audits-db/site-reports-model.js';

export type { RuleChange, RuleDiff } from '../../src/storage/audits-db/rule-diff.js';

export type {
  AuditRunArgs,
  Capabilities,
  CategoryProgress,
  RunError,
  RunPhase,
  RunState,
  RunStatus,
} from '../../src/dashboard/audit-session.js';

import type { RuleHistoryQuery } from '../../src/storage/audits-db/site-views-model.js';
import type { AuditResult } from '../../src/types.js';
import type { RuleMetadata } from '../../src/dashboard/contract.js';
import type { Capabilities, RunError } from '../../src/dashboard/audit-session.js';

// ─── Audit Runner ───────────────────────────────────────────────────────────

/** Sent with audit:complete once the run has finished and been stored */
export interface AuditCompletePayload {
  result: AuditResult;
  ruleMetadata: Record<string, RuleMetadata>;
  /** The stored audit's id, or null when it was not stored */
  auditId: string | null;
  /** Why the finished audit could not be stored, when that happened */
  saveError?: string;
}

// ─── Database Query Types ───────────────────────────────────────────────────

export type DbListAuditsArgs = Pick<AuditQueryOptions, 'domain' | 'limit' | 'offset'> & {
  /** Completed audits unless said otherwise; `all` adds the interrupted and the running */
  status?: AuditStatus | 'all';
};

/** One page of an audit, for its HTML */
export interface DbPageHtmlArgs {
  auditId: string;
  url: string;
  document?: PageDocument;
}

/** A history of checks: up to an audit, or up to the latest one of a domain */
export type DbRuleHistoryArgs = RuleHistoryQuery & ({ auditId: string; domain?: undefined } | { domain: string; auditId?: undefined });

/** What of an audit's history is exported; `search` is text in the name or id of a check */
export type HistoryExportQuery = RuleHistoryQuery & { search?: string };

export interface DbScoreTrendArgs {
  domain: string;
  limit?: number;
}

/**
 * Facts about the running build that the renderer would otherwise hardcode.
 *
 * The rule registry lives only in the main process, so the renderer cannot
 * count rules itself. It used to print a literal instead, which drifted 81
 * rules behind the engine between releases.
 */
export interface AppInfoIpc {
  /** Rules registered in this build */
  ruleCount: number;
  /** Categories those rules are grouped into */
  categoryCount: number;
  /** Each category with its weight, for the run form's category picker */
  categories?: Array<{ id: string; name: string; weight: number }>;
  /** Package version */
  version: string;
  /**
   * What this build can actually do. The desktop app renders pages in a
   * BrowserWindow rather than Playwright, which cannot emulate a mobile
   * viewport or drive a synthetic interaction, so the UI hides those options
   * instead of offering settings that would silently do nothing.
   */
  capabilities: Capabilities;
  /** Where audits are stored, for the settings and error messages */
  dataDirectory: string;
}

/** What `audit:run` answers with, so the renderer learns why a start failed */
export interface AuditStartResult {
  started: boolean;
  error?: RunError;
}

/** What `audit:save` answers with: the stored audit, or why there is none */
export interface AuditSaveResult {
  auditId: string | null;
  error?: string;
}

/** What a report can be exported as; `json` of a stored audit is a summary, `json-full` holds every finding */
export type ReportFormat = 'html' | 'markdown' | 'json' | 'json-full' | 'llm';

// ─── Channel Map ────────────────────────────────────────────────────────────

export const IPC_CHANNELS = {
  // Renderer <-> Main (invoke/handle)
  AUDIT_RUN: 'audit:run',
  /** Continue an interrupted crawl */
  AUDIT_RESUME: 'audit:resume',
  AUDIT_CANCEL: 'audit:cancel',
  AUDIT_GET_STATE: 'audit:get-state',
  /** Store the finished run that is not stored yet */
  AUDIT_SAVE: 'audit:save',
  /** Write the finished run to a file, stored or not */
  AUDIT_EXPORT: 'audit:export',

  // Main -> Renderer (streaming events)
  /** The whole run state on every change; replaces the per-event channels */
  AUDIT_STATE: 'audit:state',
  AUDIT_COMPLETE: 'audit:complete',
  AUDIT_ERROR: 'audit:error',

  // Renderer <-> Main (invoke/handle)
  DB_LIST_AUDITS: 'db:list-audits',
  DB_GET_SCORE_TREND: 'db:get-score-trend',
  DB_GET_AUDITED_DOMAINS: 'db:get-audited-domains',
  DB_GET_AUDIT_DETAIL: 'db:get-audit-detail',
  DB_LIST_DOMAINS: 'db:list-domains',
  DB_COMPARE: 'db:compare',
  DB_COMPARE_CHANGES: 'db:compare-changes',
  DB_COMPARE_PAGES: 'db:compare-pages',
  DB_COMPARE_PAGE: 'db:compare-page',
  DB_DELETE_AUDIT: 'db:delete-audit',
  DB_EXPORT_AUDIT: 'db:export-audit',
  DB_LIST_PAGES: 'db:list-pages',
  DB_PAGES_OVERVIEW: 'db:pages-overview',
  DB_PAGE_DETAIL: 'db:page-detail',
  /** Where a page is in a filtered list, and the pages beside it */
  DB_PAGE_PLACE: 'db:page-place',
  /** The images and structured data in a page's stored HTML */
  DB_PAGE_CONTENTS: 'db:page-contents',
  DB_PAGE_SCHEMA: 'db:page-schema',
  /** A page's links as CSV, through a save dialog */
  DB_EXPORT_LINKS: 'db:export-links',
  DB_EXPORT_PAGES: 'db:export-pages',
  DB_LIST_LINKS: 'db:list-links',
  DB_BROKEN_LINKS: 'db:broken-links',
  /** Every link of an audit, by link, linked URL or text */
  DB_ALL_LINKS: 'db:all-links',
  DB_MENU_COUNTS: 'db:menu-counts',
  /** One of those lists as CSV, through a save dialog */
  DB_EXPORT_ALL_LINKS: 'db:export-all-links',
  DB_EXPORT_FOLDERS: 'db:export-folders',
  DB_EXPORT_DUPLICATES: 'db:export-duplicates',
  DB_EXPORT_FILES: 'db:export-files',
  DB_EXPORT_HISTORY: 'db:export-history',
  DB_HTML_STATUS: 'db:html-status',
  DB_PAGE_HTML: 'db:page-html',
  DB_PAGE_LINES: 'db:page-lines',
  DB_PAGE_DIFF: 'db:page-diff',
  DB_FOLDERS: 'db:folders',
  DB_RULE_HISTORY: 'db:rule-history',
  DB_DUPLICATES: 'db:duplicates',
  DB_FILES: 'db:files',
  /** The audit in numbers and distributions, section by section */
  DB_SITE_REPORTS: 'db:site-reports',
  DB_EXPORT_SITE_REPORTS: 'db:export-site-reports',
  APP_GET_INFO: 'app:get-info',
  /** The configuration the next run reads */
  PROJECT_SETTINGS: 'project:settings',
  /** Ask for a seomator.toml and remember it */
  PROJECT_CHOOSE: 'project:choose',
  PROJECT_CLEAR: 'project:clear',

  /** How many audits are stored, for a list that shows a slice of them */
  DB_COUNT_AUDITS: 'db:count-audits',
  /** A comparison's issues or pages as CSV, through a save dialog */
  DB_EXPORT_COMPARISON: 'db:export-comparison',
  /** Main -> Renderer: a menu item the window carries out */
  MENU_COMMAND: 'menu:command',
} as const;

/** What the application menu asks of the window */
export type MenuCommand = 'new-audit' | 'history' | 'back' | 'forward' | 'find' | 'find-next' | 'find-previous';

export type { ComparisonCsvKind } from '../../src/dashboard/comparison-csv.js';
