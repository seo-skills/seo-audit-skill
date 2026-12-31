/**
 * Preload Script — secure bridge between main and renderer processes.
 *
 * Uses contextBridge to expose a typed `electronAPI` on the window object.
 * The renderer never gets direct access to Node.js or Electron APIs.
 */

import { contextBridge, ipcRenderer } from 'electron';
import { handlerError } from '../shared/ipc-error.js';
import { IPC_CHANNELS } from '../shared/ipc-types.js';
import type {
  AuditDuplicatesDto,
  AuditFilesDto,
  MenuCounts,
  AuditFoldersDto,
  AuditHtmlDto,
  AllLinksDto,
  AllLinksQuery,
  AuditLinksDto,
  AuditPagesDto,
  BrokenLinksDto,
  LinkQuery,
  LinkTargetQuery,
  AuditRunArgs,
  AuditStartResult,
  AuditSaveResult,
  AuditCompletePayload,
  AuditDetail,
  AuditSummaryDto,
  AppInfoIpc,
  ProjectSettingsDto,
  ComparisonCsvKind,
  CrawlChanges,
  CsvDelimiterName,
  DbListAuditsArgs,
  DbPageHtmlArgs,
  DbRuleHistoryArgs,
  HistoryExportQuery,
  DbScoreTrendArgs,
  DomainSummary,
  DuplicateQuery,
  FileQuery,
  SiteReportQuery,
  SiteReportsDto,
  FolderQuery,

  MenuCommand,
  PageContentsDto,
  PageDetailDto,
  PageDocument,
  PageSchemaDto,
  PagePlaceDto,
  PageHtmlDto,
  PageLinesDto,
  PageLinesQuery,
  PageChange,
  PageChangeQuery,
  PageComparison,
  PageQuery,
  PagesOverviewDto,
  ReportFormat,
  RuleHistoryDto,
  RunError,
  RunState,
  ScoreTrendPointDto,
  StoredComparison,
  StoredPageDiff,
  StoredPageDiffOptions,
} from '../shared/ipc-types.js';

export interface ElectronAPI {
  // Audit actions
  runAudit: (args: AuditRunArgs) => Promise<AuditStartResult>;
  /** Continue an interrupted crawl with the settings it was started with */
  resumeAudit: (auditId: string) => Promise<AuditStartResult>;
  cancelAudit: () => Promise<boolean>;
  /** The run state as it stands now, for a window that opened mid-run */
  getAuditState: () => Promise<RunState>;
  /** Store the finished run that is not stored: its save failed, or was turned off */
  saveRun: (runId: string) => Promise<AuditSaveResult>;
  /** Write the finished run to a file the person chooses; null when they cancelled */
  exportRun: (runId: string, format: ReportFormat) => Promise<string | null>;

  // Audit event listeners (returns unsubscribe function)
  /** Fires on every change with the whole run state */
  onAuditState: (cb: (state: RunState) => void) => () => void;
  onAuditComplete: (cb: (payload: AuditCompletePayload) => void) => () => void;
  onAuditError: (cb: (error: RunError) => void) => () => void;

  // Database queries
  listAudits: (args?: DbListAuditsArgs) => Promise<AuditSummaryDto[]>;
  getScoreTrend: (args: DbScoreTrendArgs) => Promise<ScoreTrendPointDto[]>;
  getAuditedDomains: () => Promise<string[]>;
  listDomains: () => Promise<DomainSummary[]>;
  getAuditDetail: (auditId: string) => Promise<AuditDetail | null>;
  compare: (auditId: string, against?: string) => Promise<StoredComparison | null>;
  /** Pages by kind of change, issues per rule, robots.txt and the sitemaps */
  compareChanges: (auditId: string, against?: string, sitemapUrls?: number) => Promise<CrawlChanges | null>;
  /** The pages that changed, filtered and paged */
  comparePages: (auditId: string, against?: string, query?: PageChangeQuery) => Promise<{ total: number; pages: PageChange[] } | null>;
  /** Every change on one page; null when neither audit has it */
  comparePage: (auditId: string, against: string | undefined, url: string) => Promise<PageComparison | null>;
  deleteAudit: (auditId: string) => Promise<void>;
  /** Opens a save dialog; resolves with the written path, or null if cancelled */
  exportAudit: (auditId: string, format: ReportFormat) => Promise<string | null>;

  // The pages of one audit
  /** Filtered, sorted and cut to a slice */
  listPages: (auditId: string, query?: PageQuery) => Promise<AuditPagesDto | null>;
  /** What the list can be asked: views with their counts, checks, fields */
  getPagesOverview: (auditId: string) => Promise<PagesOverviewDto | null>;
  /** Everything stored about one page; null when the audit has nothing on it */
  getPageDetail: (auditId: string, url: string) => Promise<PageDetailDto | null>;
  /** Where a page is in the list `query` asks for, and the pages before and after it */
  getPagePlace: (auditId: string, url: string, query?: PageQuery) => Promise<PagePlaceDto | null>;
  /** The images and structured data in a page's stored HTML, or why there are none to read */
  getPageContents: (auditId: string, url: string, document?: PageDocument) => Promise<PageContentsDto | null>;
  /** A page's structured data as a tree with its issues, or why there is none to read */
  getPageSchema: (auditId: string, url: string, document?: PageDocument) => Promise<PageSchemaDto | null>;
  /** A page's links as CSV, through a save dialog; null if cancelled */
  exportLinks: (auditId: string, url: string, query: LinkQuery, delimiter: CsvDelimiterName) => Promise<string | null>;
  /** Every matching page as CSV, through a save dialog; resolves with the written path, or null if cancelled */
  exportPages: (auditId: string, query: PageQuery, delimiter: CsvDelimiterName) => Promise<string | null>;
  /** The links to a URL or on its page; null when the audit has neither the page nor a link to it */
  listLinks: (auditId: string, url: string, query?: LinkQuery) => Promise<AuditLinksDto | null>;
  /** The audit's broken links, each URL with the pages that carry it */
  listBrokenLinks: (auditId: string, query?: LinkTargetQuery) => Promise<BrokenLinksDto | null>;
  /** Every link of the audit, the URLs they lead to, or their texts */
  listAllLinks: (auditId: string, query?: AllLinksQuery) => Promise<AllLinksDto | null>;
  /** One of those lists as CSV, through a save dialog; null if cancelled */
  exportAllLinks: (auditId: string, query: AllLinksQuery, delimiter: CsvDelimiterName) => Promise<string | null>;

  // Stored page HTML
  /** Whether an audit's HTML is stored; with `url`, also the audits that have that page */
  getHtmlStatus: (args: Pick<DbPageHtmlArgs, 'auditId' | 'document'> & { url?: string }) => Promise<AuditHtmlDto | null>;
  getPageHtml: (args: DbPageHtmlArgs) => Promise<PageHtmlDto | null>;
  /** A stored page's lines, a slice at a time, to read or to search */
  getPageLines: (query: PageLinesQuery) => Promise<PageLinesDto | { unavailable: string } | null>;
  /** What changed on a page between two audits; null when an audit does not exist */
  diffPage: (options: StoredPageDiffOptions) => Promise<StoredPageDiff | null>;

  // An audit's issues and pages, put together another way
  /** Issues by host and folder, opened a level at a time */
  listFolders: (auditId: string, query?: FolderQuery) => Promise<AuditFoldersDto | null>;
  /** On how many pages each check had an issue, audit by audit: one check, or all in one call */
  getRuleHistory: (args: DbRuleHistoryArgs) => Promise<RuleHistoryDto | null>;
  /** Pages that are duplicates of each other, as groups */
  getMenuCounts: (auditId: string) => Promise<MenuCounts | null>;
  listDuplicates: (auditId: string, query?: DuplicateQuery) => Promise<AuditDuplicatesDto | null>;
  /** The images, scripts and stylesheets the pages use */
  listFiles: (auditId: string, query?: FileQuery) => Promise<AuditFilesDto | null>;
  /** The audit in numbers and distributions, beside the crawl before it */
  getSiteReports: (auditId: string, query?: SiteReportQuery) => Promise<SiteReportsDto | null>;
  /** Those numbers as CSV, through a save dialog; null if cancelled */
  exportSiteReports: (auditId: string, query: SiteReportQuery, delimiter: CsvDelimiterName) => Promise<string | null>;
  /** The whole folder tree, every page of every group, every file, or a history of checks audit by audit, as CSV through a save dialog; null if cancelled */
  exportFolders: (auditId: string, query: FolderQuery, delimiter: CsvDelimiterName) => Promise<string | null>;
  exportDuplicates: (auditId: string, query: DuplicateQuery, delimiter: CsvDelimiterName) => Promise<string | null>;
  exportFiles: (auditId: string, query: FileQuery, delimiter: CsvDelimiterName) => Promise<string | null>;
  exportHistory: (auditId: string, query: HistoryExportQuery, delimiter: CsvDelimiterName) => Promise<string | null>;

  // Build facts
  getAppInfo: () => Promise<AppInfoIpc>;
  /** The configuration the next run reads; with an audit, also what that one used and the run would not */
  getProjectSettings: (auditId?: string) => Promise<ProjectSettingsDto>;
  /** Asks for a seomator.toml; false when the person cancelled */
  chooseProjectConfig: () => Promise<boolean>;
  clearProjectConfig: () => Promise<void>;

  /** How many audits are stored, in every state */
  countAudits: (domain?: string) => Promise<number>;
  /** A comparison's issues or pages as CSV, through a save dialog; null if cancelled */
  exportComparison: (auditId: string, against: string, rows: ComparisonCsvKind, query: PageChangeQuery, delimiter: CsvDelimiterName) => Promise<string | null>;
  /** A menu item was chosen; returns unsubscribe */
  onMenuCommand: (cb: (command: MenuCommand) => void) => () => void;
}

function createEventSubscriber<T>(channel: string) {
  return (callback: (data: T) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: T) => callback(data);
    ipcRenderer.on(channel, handler);
    return () => {
      ipcRenderer.removeListener(channel, handler);
    };
  };
}

/** Ask the main process; a refusal comes back in its own words */
const invoke = (channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(channel, ...args).catch((error: unknown) => {
    throw handlerError(error);
  });

const electronAPI: ElectronAPI = {
  // Audit actions
  runAudit: (args) => invoke(IPC_CHANNELS.AUDIT_RUN, args),
  resumeAudit: (auditId) => invoke(IPC_CHANNELS.AUDIT_RESUME, auditId),
  cancelAudit: () => invoke(IPC_CHANNELS.AUDIT_CANCEL),
  getAuditState: () => invoke(IPC_CHANNELS.AUDIT_GET_STATE),
  saveRun: (runId) => invoke(IPC_CHANNELS.AUDIT_SAVE, runId),
  exportRun: (runId, format) => invoke(IPC_CHANNELS.AUDIT_EXPORT, runId, format),

  // Audit event subscriptions
  onAuditState: createEventSubscriber(IPC_CHANNELS.AUDIT_STATE),
  onAuditComplete: createEventSubscriber(IPC_CHANNELS.AUDIT_COMPLETE),
  onAuditError: createEventSubscriber(IPC_CHANNELS.AUDIT_ERROR),

  // Database queries
  listAudits: (args) => invoke(IPC_CHANNELS.DB_LIST_AUDITS, args),
  getScoreTrend: (args) => invoke(IPC_CHANNELS.DB_GET_SCORE_TREND, args),
  getAuditedDomains: () => invoke(IPC_CHANNELS.DB_GET_AUDITED_DOMAINS),
  listDomains: () => invoke(IPC_CHANNELS.DB_LIST_DOMAINS),
  getAuditDetail: (auditId) => invoke(IPC_CHANNELS.DB_GET_AUDIT_DETAIL, auditId),
  compare: (auditId, against) => invoke(IPC_CHANNELS.DB_COMPARE, auditId, against),
  compareChanges: (auditId, against, sitemapUrls) =>
    invoke(IPC_CHANNELS.DB_COMPARE_CHANGES, auditId, against, sitemapUrls),
  comparePages: (auditId, against, query) => invoke(IPC_CHANNELS.DB_COMPARE_PAGES, auditId, against, query),
  comparePage: (auditId, against, url) => invoke(IPC_CHANNELS.DB_COMPARE_PAGE, auditId, against, url),
  deleteAudit: (auditId) => invoke(IPC_CHANNELS.DB_DELETE_AUDIT, auditId),
  exportAudit: (auditId, format) => invoke(IPC_CHANNELS.DB_EXPORT_AUDIT, auditId, format),

  // The pages of one audit
  listPages: (auditId, query) => invoke(IPC_CHANNELS.DB_LIST_PAGES, auditId, query),
  getPagesOverview: (auditId) => invoke(IPC_CHANNELS.DB_PAGES_OVERVIEW, auditId),
  getPageDetail: (auditId, url) => invoke(IPC_CHANNELS.DB_PAGE_DETAIL, auditId, url),
  getPagePlace: (auditId, url, query) => invoke(IPC_CHANNELS.DB_PAGE_PLACE, auditId, url, query),
  getPageContents: (auditId, url, document) => invoke(IPC_CHANNELS.DB_PAGE_CONTENTS, auditId, url, document),
  getPageSchema: (auditId, url, document) => invoke(IPC_CHANNELS.DB_PAGE_SCHEMA, auditId, url, document),
  exportLinks: (auditId, url, query, delimiter) => invoke(IPC_CHANNELS.DB_EXPORT_LINKS, auditId, url, query, delimiter),
  exportPages: (auditId, query, delimiter) => invoke(IPC_CHANNELS.DB_EXPORT_PAGES, auditId, query, delimiter),
  listLinks: (auditId, url, query) => invoke(IPC_CHANNELS.DB_LIST_LINKS, auditId, url, query),
  listBrokenLinks: (auditId, query) => invoke(IPC_CHANNELS.DB_BROKEN_LINKS, auditId, query),
  listAllLinks: (auditId, query) => invoke(IPC_CHANNELS.DB_ALL_LINKS, auditId, query),
  exportAllLinks: (auditId, query, delimiter) => invoke(IPC_CHANNELS.DB_EXPORT_ALL_LINKS, auditId, query, delimiter),

  // Stored page HTML
  getHtmlStatus: (args) => invoke(IPC_CHANNELS.DB_HTML_STATUS, args),
  getPageHtml: (args) => invoke(IPC_CHANNELS.DB_PAGE_HTML, args),
  getPageLines: (query) => invoke(IPC_CHANNELS.DB_PAGE_LINES, query),
  diffPage: (options) => invoke(IPC_CHANNELS.DB_PAGE_DIFF, options),

  // An audit's issues and pages, put together another way
  listFolders: (auditId, query) => invoke(IPC_CHANNELS.DB_FOLDERS, auditId, query),
  getRuleHistory: (args) => invoke(IPC_CHANNELS.DB_RULE_HISTORY, args),
  getMenuCounts: (auditId) => invoke(IPC_CHANNELS.DB_MENU_COUNTS, auditId),
  listDuplicates: (auditId, query) => invoke(IPC_CHANNELS.DB_DUPLICATES, auditId, query),
  listFiles: (auditId, query) => invoke(IPC_CHANNELS.DB_FILES, auditId, query),
  getSiteReports: (auditId, query) => invoke(IPC_CHANNELS.DB_SITE_REPORTS, auditId, query),
  exportSiteReports: (auditId, query, delimiter) => invoke(IPC_CHANNELS.DB_EXPORT_SITE_REPORTS, auditId, query, delimiter),
  exportFolders: (auditId, query, delimiter) => invoke(IPC_CHANNELS.DB_EXPORT_FOLDERS, auditId, query, delimiter),
  exportHistory: (auditId, query, delimiter) => invoke(IPC_CHANNELS.DB_EXPORT_HISTORY, auditId, query, delimiter),
  exportDuplicates: (auditId, query, delimiter) => invoke(IPC_CHANNELS.DB_EXPORT_DUPLICATES, auditId, query, delimiter),
  exportFiles: (auditId, query, delimiter) => invoke(IPC_CHANNELS.DB_EXPORT_FILES, auditId, query, delimiter),

  // Build facts
  getAppInfo: () => invoke(IPC_CHANNELS.APP_GET_INFO),
  getProjectSettings: (auditId) => invoke(IPC_CHANNELS.PROJECT_SETTINGS, auditId),
  chooseProjectConfig: () => invoke(IPC_CHANNELS.PROJECT_CHOOSE),
  clearProjectConfig: () => invoke(IPC_CHANNELS.PROJECT_CLEAR),

  countAudits: (domain) => invoke(IPC_CHANNELS.DB_COUNT_AUDITS, domain),
  exportComparison: (auditId, against, rows, query, delimiter) =>
    invoke(IPC_CHANNELS.DB_EXPORT_COMPARISON, auditId, against, rows, query, delimiter),
  onMenuCommand: createEventSubscriber(IPC_CHANNELS.MENU_COMMAND),
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
