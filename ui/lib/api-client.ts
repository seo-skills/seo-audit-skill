/**
 * Which host is this?
 *
 * Under Electron the preload script put `electronAPI` on the window. Served by
 * `seomator serve`, it is not there and the HTTP adapter takes over. Every
 * component asks this rather than either transport directly.
 */

import { getAPI as getElectronAPI } from './ipc-client.js';
import { httpApi, httpRuns, subscribeToRun } from './http-api.js';
import type { AppInfoIpc, ProjectSettingsDto, UpdateStatusDto, AuditHtmlDto, AllLinksDto, AllLinksQuery, AuditLinksDto, AuditPagesDto, BrokenLinksDto, CsvDelimiterName, PageContentsDto, PageDetailDto, PagePlaceDto, PageQuery, PageSchemaDto, PagesOverviewDto, AuditDetail, AuditRunArgs, AuditStartResult, AuditSummaryDto, CrawlChanges, DbListAuditsArgs, DbPageHtmlArgs, DbScoreTrendArgs, DomainSummary, LinkQuery, LinkTargetQuery, PageChange, PageChangeQuery, PageComparison, PageHtmlDto, PageLinesDto, PageLinesQuery, ReportFormat, RunState, ScoreTrendPointDto, StoredComparison, StoredPageDiff, StoredPageDiffOptions, AuditDuplicatesDto, MenuCounts, AuditFoldersDto, DbRuleHistoryArgs, DuplicateQuery, FolderQuery, HistoryExportQuery, RuleHistoryDto, ComparisonCsvKind, AuditFilesDto, FileQuery } from '../../electron/shared/ipc-types.js';
import type { SiteReportQuery, SiteReportsDto } from '../../electron/shared/ipc-types.js';


export type Host = 'electron' | 'web';

/** Which shell the UI is running in */
export function getHost(): Host {
  return getElectronAPI() !== null ? 'electron' : 'web';
}

/**
 * The reads every screen needs, in whichever transport this host provides.
 */
export interface DashboardReads {
  listAudits(args?: DbListAuditsArgs): Promise<AuditSummaryDto[]>;
  getAuditDetail(auditId: string): Promise<AuditDetail | null>;
  getScoreTrend(args: DbScoreTrendArgs): Promise<ScoreTrendPointDto[]>;
  listDomains(): Promise<DomainSummary[]>;
  getAppInfo(): Promise<AppInfoIpc>;
  /** The configuration the next run reads; with an audit, also what that one used and the run would not apply */
  getProjectSettings(auditId?: string): Promise<ProjectSettingsDto>;
  /** What the last update check found; null in the desktop app, which the CLI's commands do not update */
  getUpdateStatus(): Promise<UpdateStatusDto | null>;
  compare(auditId: string, against?: string): Promise<StoredComparison | null>;
  /** Pages by kind of change, issues per rule, robots.txt and the sitemaps */
  compareChanges(auditId: string, against?: string, sitemapUrls?: number): Promise<CrawlChanges | null>;
  /** The pages that changed, filtered and paged */
  comparePages(auditId: string, against?: string, query?: PageChangeQuery): Promise<{ total: number; pages: PageChange[] } | null>;
  /** Every change on one page; null when neither audit has it */
  comparePage(auditId: string, against: string | undefined, url: string): Promise<PageComparison | null>;
  /** An audit's pages, filtered, sorted and cut to a slice */
  listPages(auditId: string, query?: PageQuery): Promise<AuditPagesDto | null>;
  /** What the page list can be asked: views with their counts, checks, fields */
  getPagesOverview(auditId: string): Promise<PagesOverviewDto | null>;
  /** Everything stored about one page; null when the audit has nothing on it */
  getPageDetail(auditId: string, url: string): Promise<PageDetailDto | null>;
  /** Where a page is in the list `query` asks for, and the pages before and after it, across its slices */
  getPagePlace(auditId: string, url: string, query?: PageQuery): Promise<PagePlaceDto | null>;
  /** The images and structured data in a page's stored HTML; `stored: false` says why there is none to read */
  getPageContents(auditId: string, url: string, document?: DbPageHtmlArgs['document']): Promise<PageContentsDto | null>;
  /** A page's structured data as a tree, its issues on the fields they are about */
  getPageSchema(auditId: string, url: string, document?: DbPageHtmlArgs['document']): Promise<PageSchemaDto | null>;
  /** Save the links of a page that match as CSV */
  exportLinks(auditId: string, url: string, query: LinkQuery, delimiter: CsvDelimiterName): Promise<void>;
  /** Save every matching page as CSV: a download in the browser, a save dialog in the desktop app */
  exportPages(auditId: string, query: PageQuery, delimiter: CsvDelimiterName): Promise<void>;
  /** The links to a URL (`direction: 'in'`) or on its page (`'out'`), a slice at a time. `stored: false` is an audit without a link list; null, a URL the audit does not know. */
  listLinks(auditId: string, url: string, query?: LinkQuery): Promise<AuditLinksDto | null>;
  /** The audit's broken links, each URL with the pages that carry it */
  listBrokenLinks(auditId: string, query?: LinkTargetQuery): Promise<BrokenLinksDto | null>;
  /** Every link of the audit, the URLs they lead to, or their texts, a slice at a time. `stored: false` is an audit without a link list. */
  listAllLinks(auditId: string, query?: AllLinksQuery): Promise<AllLinksDto | null>;
  /** Save every row of one of those lists that matches as CSV */
  exportAllLinks(auditId: string, query: AllLinksQuery, delimiter: CsvDelimiterName): Promise<void>;
  /** Whether an audit's HTML is stored; with `url`, also the audits that have that page */
  getHtmlStatus(args: { auditId: string; url?: string; document?: DbPageHtmlArgs['document'] }): Promise<AuditHtmlDto | null>;
  /** A page's stored HTML, whole; null when it is not stored */
  getPageHtml(args: DbPageHtmlArgs): Promise<PageHtmlDto | null>;
  /** A stored page's lines, a slice at a time, or why there are none */
  getPageLines(query: PageLinesQuery): Promise<PageLinesDto | { unavailable: string } | null>;
  /** What changed on a page between two audits; null when an audit does not exist */
  diffPage(options: StoredPageDiffOptions): Promise<StoredPageDiff | null>;
  /** The crawl in numbers and distributions, by section */
  getSiteReports(auditId: string, query?: SiteReportQuery): Promise<SiteReportsDto | null>;
  /** Save the numbers of the sections asked for as CSV */
  exportSiteReports(auditId: string, query: SiteReportQuery, delimiter: CsvDelimiterName): Promise<void>;
  /** Issues by host and folder, opened a level at a time */
  listFolders(auditId: string, query?: FolderQuery): Promise<AuditFoldersDto | null>;
  /** On how many pages each check had an issue, audit by audit: one check, or all in one call */
  getRuleHistory(args: DbRuleHistoryArgs): Promise<RuleHistoryDto | null>;
  /** How many rows each list of the audit opens with, for the menu; null for a list it did not store */
  getMenuCounts(auditId: string): Promise<MenuCounts | null>;
  /** Pages that are duplicates of each other, as groups */
  listDuplicates(auditId: string, query?: DuplicateQuery): Promise<AuditDuplicatesDto | null>;
  /** The images, scripts and stylesheets the pages use */
  listFiles(auditId: string, query?: FileQuery): Promise<AuditFilesDto | null>;
  /** Save the whole folder tree as CSV, whatever is open on the screen */
  exportFolders(auditId: string, query: FolderQuery, delimiter: CsvDelimiterName): Promise<void>;
  /** Save every page of every group that matches as CSV */
  exportDuplicates(auditId: string, query: DuplicateQuery, delimiter: CsvDelimiterName): Promise<void>;
  /** Save every file that matches as CSV */
  exportFiles(auditId: string, query: FileQuery, delimiter: CsvDelimiterName): Promise<void>;
  /** Save a history of checks as CSV, a record for each check and audit */
  exportHistory(auditId: string, query: HistoryExportQuery, delimiter: CsvDelimiterName): Promise<void>;
  deleteAudit(auditId: string): Promise<void>;
  exportUrl(auditId: string, format: ReportFormat): string;
  /** How many audits are stored, in every state */
  countAudits(domain?: string): Promise<number>;
  /** Save a comparison's issues or changed pages as CSV, every row of them */
  exportComparison(auditId: string, against: string, rows: ComparisonCsvKind, query: PageChangeQuery, delimiter: CsvDelimiterName): Promise<void>;
}

/** Starting and watching a run, in whichever transport this host provides */
export interface DashboardRuns {
  start(args: AuditRunArgs): Promise<void>;
  /** Continue an interrupted crawl; a rejection says why it cannot */
  resume(auditId: string): Promise<void>;
  cancel(): Promise<void>;
  getState(): Promise<RunState | null>;
  /** Called with every state change; returns unsubscribe */
  subscribe(onState: (state: RunState) => void): () => void;
  /** Store a finished run that is not stored: its save failed, or was turned off */
  save(runId: string): Promise<{ auditId: string }>;
  /** Where to download an unsaved run, or null when the host writes the file itself (`exportFile`) */
  exportUrl(runId: string, format: string): string | null;
  /** Ask where to put an unsaved run's report and write it; null in the browser, which downloads it */
  exportFile: ((runId: string, format: ReportFormat) => Promise<void>) | null;
  /** Which seomator.toml runs read, where the person chooses it; null in the browser, whose server has one */
  configFile: { choose(): Promise<boolean>; clear(): Promise<void> } | null;
}

export function getRuns(): DashboardRuns {
  const electron = getElectronAPI();
  if (electron === null) {
    return {
      start: async (args) => {
        await httpRuns.start(args);
      },
      resume: async (auditId) => {
        await httpRuns.resume(auditId);
      },
      cancel: () => httpRuns.cancel(),
      getState: () => httpRuns.getState(),
      subscribe: (onState) => subscribeToRun(onState),
      save: (runId) => httpRuns.save(runId),
      exportUrl: (runId, format) => httpRuns.exportUrl(runId, format),
      exportFile: null,
      configFile: null,
    };
  }

  const started = (outcome: AuditStartResult): void => {
    if (!outcome.started && outcome.error) {
      throw Object.assign(new Error(outcome.error.message), { hint: outcome.error.hint });
    }
  };
  return {
    start: async (args) => started(await electron.runAudit(args)),
    resume: async (auditId) => started(await electron.resumeAudit(auditId)),
    cancel: async () => {
      await electron.cancelAudit();
    },
    getState: () => electron.getAuditState(),
    subscribe: (onState) => electron.onAuditState(onState),
    save: async (runId) => {
      const outcome = await electron.saveRun(runId);
      if (!outcome.auditId) throw new Error(outcome.error ?? 'The audit could not be saved.');
      return { auditId: outcome.auditId };
    },
    exportUrl: () => null,
    configFile: { choose: () => electron.chooseProjectConfig(), clear: () => electron.clearProjectConfig() },
    exportFile: async (runId, format) => {
      await electron.exportRun(runId, format);
    },
  };
}

export function getReads(): DashboardReads {
  const electron = getElectronAPI();
  if (electron === null) return httpApi;

  return {
    listAudits: (args) => electron.listAudits(args),
    getAuditDetail: (auditId) => electron.getAuditDetail(auditId),
    getScoreTrend: (args) => electron.getScoreTrend(args),
    listDomains: () => electron.listDomains(),
    getAppInfo: () => electron.getAppInfo(),
    getProjectSettings: (auditId) => electron.getProjectSettings(auditId),
    getUpdateStatus: () => Promise.resolve(null),
    compare: (auditId, against) => electron.compare(auditId, against),
    compareChanges: (auditId, against, sitemapUrls) => electron.compareChanges(auditId, against, sitemapUrls),
    comparePages: (auditId, against, query) => electron.comparePages(auditId, against, query),
    comparePage: (auditId, against, url) => electron.comparePage(auditId, against, url),
    listPages: (auditId, query) => electron.listPages(auditId, query),
    getPagesOverview: (auditId) => electron.getPagesOverview(auditId),
    getPageDetail: (auditId, url) => electron.getPageDetail(auditId, url),
    getPagePlace: (auditId, url, query) => electron.getPagePlace(auditId, url, query),
    getPageContents: (auditId, url, document) => electron.getPageContents(auditId, url, document),
    getPageSchema: (auditId, url, document) => electron.getPageSchema(auditId, url, document),
    exportLinks: async (auditId, url, query, delimiter) => {
      await electron.exportLinks(auditId, url, query, delimiter);
    },
    exportPages: async (auditId, query, delimiter) => {
      await electron.exportPages(auditId, query, delimiter);
    },
    listLinks: (auditId, url, query) => electron.listLinks(auditId, url, query),
    listBrokenLinks: (auditId, query) => electron.listBrokenLinks(auditId, query),
    listAllLinks: (auditId, query) => electron.listAllLinks(auditId, query),
    exportAllLinks: async (auditId, query, delimiter) => {
      await electron.exportAllLinks(auditId, query, delimiter);
    },
    getHtmlStatus: (args) => electron.getHtmlStatus(args),
    getPageHtml: (args) => electron.getPageHtml(args),
    getPageLines: (query) => electron.getPageLines(query),
    diffPage: (options) => electron.diffPage(options),
    getSiteReports: (auditId, query) => electron.getSiteReports(auditId, query),
    exportSiteReports: async (auditId, query, delimiter) => {
      await electron.exportSiteReports(auditId, query, delimiter);
    },
    listFolders: (auditId, query) => electron.listFolders(auditId, query),
    getRuleHistory: (args) => electron.getRuleHistory(args),
    getMenuCounts: (auditId) => electron.getMenuCounts(auditId),
    listDuplicates: (auditId, query) => electron.listDuplicates(auditId, query),
    listFiles: (auditId, query) => electron.listFiles(auditId, query),
    exportFolders: async (auditId, query, delimiter) => {
      await electron.exportFolders(auditId, query, delimiter);
    },
    exportHistory: async (auditId, query, delimiter) => {
      await electron.exportHistory(auditId, query, delimiter);
    },
    exportDuplicates: async (auditId, query, delimiter) => {
      await electron.exportDuplicates(auditId, query, delimiter);
    },
    exportFiles: async (auditId, query, delimiter) => {
      await electron.exportFiles(auditId, query, delimiter);
    },
    deleteAudit: (auditId) => electron.deleteAudit(auditId),
    exportUrl: (auditId, format) => `/api/audits/${auditId}/export?format=${format}`,
    countAudits: (domain) => electron.countAudits(domain),
    exportComparison: async (auditId, against, rows, query, delimiter) => {
      await electron.exportComparison(auditId, against, rows, query, delimiter);
    },
  };
}
