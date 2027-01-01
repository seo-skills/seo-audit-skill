/**
 * @seomator/seo-audit - Programmatic API
 *
 * Usage:
 *   import { createAuditor } from '@seomator/seo-audit';
 *
 *   const auditor = createAuditor({
 *     categories: ['core', 'security', 'perf'],
 *     measureCwv: false,
 *     onCategoryComplete: (id, name, result) => {
 *       console.log(`${name}: ${result.score}/100`);
 *     },
 *   });
 *
 *   const result = await auditor.audit('https://example.com');
 *   console.log(`Overall Score: ${result.overallScore}`);
 */

export { Auditor, createAuditor } from './audit/auditor.js';

// Registering the rules on import means the counts below are live the moment a
// consumer imports the package, rather than zero until an audit has been run.
import './rules/loader.js';

// The registry and category table, so the rule count a consumer (or the docs
// sync script) reports is read from the same source the auditor runs, and can
// never be a number someone typed by hand.
export {
  getAllRules,
  getRuleById,
  getRulesByCategory,
  getRuleCount,
} from './rules/registry.js';
export { categories, getCategoryById, getCategoryIds } from './categories/index.js';
export type {
  AuditorOptions,
  OnCategoryStartCallback,
  OnCategoryCompleteCallback,
  OnRuleCompleteCallback,
  OnPageCompleteCallback,
  OnCrawlProgressCallback,
} from './audit/auditor.js';

// Two honest answers to "how many findings?" — per rule and per rule-page.
// Surfaces quote the one that matches what they are showing, and say which.
export { countLiveResult, countFromSummaries, ledgerSums } from './dashboard/counts.js';
export type { AuditCounts, CountLedger } from './dashboard/counts.js';

// What to fix first. Server-side only by design: the weights it reads exist
// only after the whole rule registry has loaded, so this must not be pulled
// into a browser bundle — surfaces receive the computed number instead.
export { rulePriority, byPriority } from './rules/priority.js';
export type { PriorityInput } from './rules/priority.js';

// One score, one verdict, shared by every surface. A consumer rendering an
// audit should derive its grade and label here rather than re-deriving them.
export { scoreToVerdict, verdictCssVar } from './scoring/verdict.js';
export type { Verdict, VerdictToken } from './scoring/verdict.js';
export { AUDIT_SCHEMA_VERSION } from './types.js';

// `audit()` rejects with these, so a consumer that catches needs to name them.
// `AuditAbortedError` is what an aborted `signal` produces; every other
// failure arrives as an `AuditError` carrying a code and often a hint.
export {
  AuditError,
  AuditAbortedError,
  isAbortError,
} from './shared/errors.js';
export { classifyError } from './shared/classify-error.js';
export type { AuditErrorCode } from './shared/errors.js';

// A watchable run: start, cancel, and subscribe to one bounded state object.
// This is what the desktop app and the local dashboard are built on.
export { AuditSession, normalizeRunArgs } from './dashboard/audit-session.js';
export type {
  AuditRunArgs,
  Capabilities,
  CategoryProgress,
  NormalizedRunArgs,
  RunError,
  RunOutcome,
  RunPhase,
  RunState,
  RunStatus,
} from './dashboard/audit-session.js';

// Stored audits: the database, the read queries every surface shares, and the
// transport-neutral shapes they return.
export { AuditsDatabase, getAuditsDatabase, closeAuditsDatabase } from './storage/audits-db/index.js';
export { saveAuditToDatabase } from './storage/save-audit.js';
export { hasScore } from './types.js';
// A page's URL roles: the requested URL is `context.url`; these read the rest
export { finalUrlOf, baseUrlOf, stripUserinfo } from './crawler/url-filter.js';
export type { RobotsSnapshot, RobotsTxtOutcome } from './crawler/robots.js';
export { diffRules } from './storage/audits-db/rule-diff.js';
export {
  getAuditDetail,
  getTrend,
  listAudits,
  listDomains,
} from './dashboard/queries.js';
export { compareChangedPages, compareChanges, comparePage, compareStored } from './dashboard/comparison.js';
export { CHANGE_KINDS, COUNTED_METRICS, ISSUE_CHANGES } from './storage/audits-db/crawl-diff-model.js';
export type * from './storage/audits-db/crawl-diff-model.js';
export { getPageDetail, getPagesOverview, listAuditPages, pagesCsv } from './dashboard/pages.js';
export { getRuleHistory, getSiteRuleHistory, listAuditFolders, listDuplicateGroups } from './dashboard/site-views.js';
export { getSiteReports, siteReportsCsv, type SiteReportsDto } from './dashboard/site-reports.js';
export type * from './storage/audits-db/site-reports-model.js';
export type { AuditDuplicatesDto, AuditFoldersDto, HistoryAudit, RuleHistoryDto } from './dashboard/site-views.js';
export type * from './storage/audits-db/site-views-model.js';
export { filesCsv, listAuditFiles } from './dashboard/files.js';
export type { AuditFilesDto } from './dashboard/files.js';
export { countFiles, FILE_CHECKS, FILE_KINDS, FILE_SCOPES } from './storage/audits-db/files-model.js';
export type { FileCell, FileCheckFilter, FileQuery, FileRow, FileScope } from './storage/audits-db/files-model.js';
export type { AuditPagesDto, PageDetailDto, PageHistoryRow, PageNumber, PagesOverviewDto } from './dashboard/pages.js';
export { PAGE_FIELDS, PAGE_VIEWS, PageQueryError } from './storage/audits-db/page-explorer-model.js';
export type { PageField, PageQuery, PageRow, PageRows, PageView } from './storage/audits-db/page-explorer-model.js';
export type { PageLimit } from './pages/page-limits.js';
// Which pages link to a page, what a page links to, and the pages that carry a broken link
export { allLinksCsv, listAllLinks, listAuditLinks, listBrokenLinks, linksCsv } from './dashboard/links.js';
export type { AllLinksDto, AuditLinksDto, BrokenLinksDto } from './dashboard/links.js';
export { LINK_CHECKS, LINK_LISTS, LINK_TYPES } from './storage/audits-db/links-model.js';
export type { AllLinksCounts, AllLinksQuery, AnchorNumbers, AnchorSummary, LinkCheck, LinkCheckCounts, LinkCounts, LinkList, LinkQuery, LinkRow, LinkTargetQuery, LinkTargetRow, LinkType, TargetSummary } from './storage/audits-db/links-model.js';
export type {
  AuditDetail,
  AuditMetaDto,
  AuditSummaryDto,
  ComparisonNotice,
  CrawlChanges,
  DomainSummary,
  RuleMetadata,
  RuleSummary,
  ScoreTrendPointDto,
  StoredComparison,
} from './dashboard/contract.js';
// Each page's stored HTML, and what changed on a page between two audits
export { HtmlStore, htmlPolicy } from './storage/html-store.js';
export type { HtmlPolicy, HtmlRemovalReason, HtmlState, HtmlStats, HtmlStatus, StoredPageHtml } from './storage/html-store.js';
export * from './diff/index.js';
export type { RuleChange, RuleDiff } from './storage/audits-db/rule-diff.js';
export type { AuditRunOptions, AuditSource } from './storage/types.js';

export type {
  AuditResult,
  StoredAuditResult,
  ScoreCap,
  AuditContext,
  AuditRule,
  CategoryResult,
  RuleTally,
  PageMetrics,
  CategoryDefinition,
  RuleResult,
  RuleStatus,
  CoreWebVitals,
  LcpParts,
  LcpNode,
  LayoutShiftInfo,
  LayoutShiftImage,
  LinkInfo,
  ImageInfo,
  InvalidLinkInfo,
  SpecialLinkInfo,
  RedirectChainEntry,
  // Remaining AuditContext members, so every field of the context a custom
  // rule receives can be named by consumers.
  FigureInfo,
  InlineSvgInfo,
  PictureElementInfo,
  CookieInfo,
  SitemapEntry,
  SitemapFetchResult,
  RenderDiagnostics,
  ConsoleMessageInfo,
  FailedRequestInfo,
  AssetInfo,
  ResourceLedger,
  ResourceTypeTotals,
  SiteContext,
  PageSnapshot,
} from './types.js';
