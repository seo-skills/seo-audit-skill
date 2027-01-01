/**
 * Transport-neutral shapes shared by every surface that shows stored audits:
 * the CLI `report` command, the Electron app (over IPC) and the web dashboard
 * (over HTTP). Dates travel as ISO strings so the same object can cross a
 * structured-clone boundary or a JSON one unchanged.
 */

import type { AdviceDiffers } from '../reporters/fix-kinds.js';
import type { SitePair } from '../shared/contrast-pairs.js';
import type { UpdateState } from '../update/check.js';
import type { RuleResult, StoredAuditResult } from '../types.js';
import type {
  AuditRunOptions,
  AuditSource,
  AuditStatus,
  AuditSummary,
  CategoryDelta,
  RuleResultStatus,
} from '../storage/types.js';
import type { RuleDiff } from '../storage/audits-db/rule-diff.js';
import type { ProfileDifference } from '../storage/audits-db/run-profile.js';
import type { PageChangeCounts, RuleIssueChange, SiteChanges, SiteFindingChange, SameHtmlChanges } from '../storage/audits-db/crawl-diff-model.js';

/** One row of the audit list */
/** What the last update check left in its cache; `message` is there when there is something to do about it */
export interface UpdateStatusDto {
  status: UpdateState;
  current: string;
  latest?: string;
  /** When the check last read what is published */
  checkedAt?: string;
  /** The CLI's own line: which version is out, or was withdrawn, and the command for this install */
  message?: string;
}

export interface AuditSummaryDto {
  id: number;
  auditId: string;
  domain: string;
  projectName: string | null;
  startUrl: string;
  /** null when no page was audited: there is nothing to score, and 0 would read as the worst score */
  overallScore: number | null;
  /** Set when no page was audited: a crawl cut short before its first page */
  noPages?: true;
  pagesAudited: number;
  passedCount: number;
  warningCount: number;
  failedCount: number;
  startedAt: string;
  completedAt: string | null;
  status: AuditStatus;
  /** null for audits stored before 3.4.0 */
  source: AuditSource | null;
  /** null for audits stored before 3.4.0 */
  engineVersion: string | null;
  /** A crawl, or an audit of one page */
  crawl: boolean;
  /**
   * Score points since the last completed audit of the same kind, the one
   * Compare picks; null without one, for an audit that is not completed, and
   * when either audited no page
   */
  change: number | null;
  /** True when `change` crosses a change of scoring model, so it is not the site's alone; null with no `change` */
  scoringModelChanged: boolean | null;
  /** True when one of the two crawls behind `change` read far less of the site than the other, so it is not the site's alone; null with no `change` */
  coverageDiffers: boolean | null;
}

/** Everything about the stored audit row itself, without its results */
export interface AuditMetaDto extends AuditSummaryDto {
  totalRules: number;
  /** null for audits stored before 3.4.0 */
  run: AuditRunOptions | null;
}

/** A point on a domain's score history, oldest first */
export interface ScoreTrendPointDto {
  auditId: string;
  score: number;
  date: string;
  engineVersion: string | null;
  /** The scoring model behind `score`; null when the audit does not record one */
  scoringVersion: number | null;
  /** How many pages the score is of: one page and a crawl are not one trend */
  pagesAudited?: number;
  /** Of a crawl, and not of an audit of one page */
  crawl?: boolean;
}

/** Display metadata for a rule, resolved from the registry at read time */
export interface RuleMetadata {
  name: string;
  description: string;
  fix: string;
  /** An advisory rule that stays a note and is never counted in the score */
  informational?: boolean;
}

/**
 * A rule as the detail view shows it: one entry per rule, aggregated across
 * pages. Extends `RuleResult` so the existing reporters and the renderer keep
 * working unchanged; the extra fields let a crawl audit say "failed on 3 of
 * 12 pages" instead of listing the same rule twelve times.
 */
export interface RuleSummary extends RuleResult {
  ruleName: string;
  /**
   * How much attention this finding deserves relative to the others in its
   * audit; 0 means "not something to fix". Computed server-side, because the
   * weights behind it exist only once the whole rule registry has loaded.
   */
  priority: number;
  /**
   * Score points the audit would gain if this rule passed everywhere it was
   * measured (`rules/points.ts`). The report ranks fixes by it; every
   * finding's points add up to what the score is missing. Absent on payloads
   * from builds before 8.1.
   */
  points?: number;
  totalPages: number;
  measuredPages: number;
  affectedPages: number;
  /** Measured pages where the rule failed, as opposed to warned */
  failedPages?: number;
  /** Measured pages where it warned; with `failedPages`, all of `affectedPages` */
  warnedPages?: number;
  notMeasured: boolean;
  samplePages: Array<{ pageUrl: string; status: RuleResultStatus; message: string }>;
  /** The colours behind a contrast finding on all its pages; absent for other rules and in audits stored before they were kept */
  contrastPairs?: SitePair[];
  /**
   * Set when the check gave its pages different advice, so `recommendation` in
   * `details` is one page's: `address` when only what it names differs, `kind`
   * when there is something else to do; `older` when the audit is from before
   * 9.1, whose advice may since have been corrected. Absent for one advice, or none.
   */
  adviceDiffers?: AdviceDiffers;
}

/** A stored audit rebuilt for display */
export interface AuditDetail {
  audit: AuditMetaDto;
  /** `categoryResults[].results` entries are `RuleSummary` objects */
  result: StoredAuditResult;
  ruleMetadata: Record<string, RuleMetadata>;
  /**
   * Category weights (summing to 100), so the report can draw each category
   * as wide as it counts without importing the engine. Absent from builds
   * before 8.1.
   */
  categoryWeights?: Record<string, number>;
  /**
   * Set on an interrupted crawl that can go on from the pages it fetched, here
   * or in a terminal. Absent on any other audit.
   */
  resume?: { pages: number; command: string };
}

/** One row of the domain overview */
export interface DomainSummary {
  domain: string;
  auditCount: number;
  latest: AuditSummaryDto;
  /** `latest.change`: since the last audit of the same kind; null when there is none */
  scoreDelta: number | null;
  /**
   * The scoring model behind each side of `scoreDelta` (null for an audit that
   * does not record one); null when there is no previous audit
   */
  scoringVersions: { previous: number | null; current: number | null } | null;
  /** True when `scoreDelta` crosses a change of scoring model, so it is not the site's alone */
  scoringModelChanged: boolean;
  /** Rules that fail now and did not before; null when there is no previous one */
  regressedRules: number | null;
  /** Rules that failed before and do not now; null when there is no previous one */
  improvedRules: number | null;
  /** Up to the last ten scores, oldest first */
  sparkline: number[];
  /** Up to the last seven audits of the latest one's kind, oldest first */
  trend: ScoreTrendPointDto[];
}

/** Something to know before believing a difference between two audits */
export interface ComparisonNotice {
  code: 'same-audit' | 'different-site' | 'different-kind' | 'other-address' | 'different-pages' | 'different-coverage' | 'passed-over' | 'partial' | 'reversed' | 'page-limit' | 'not-all-fetched' | 'no-page-data' | 'measurement-changed' | 'no-page-now';
  /** The two are then not like-for-like, whatever their settings */
  material: boolean;
  message: string;
  /** The newer of the two with an earlier audit that it does compare with, when these two do not and there is one */
  instead?: { previous: string; current: string; command: string };
}

/** Two stored audits compared on demand */
export interface StoredComparison {
  current: AuditSummaryDto;
  previous: AuditSummaryDto;
  /** null when one of the two has no score, because no page was audited */
  scoreDelta: number | null;
  /** As on a category: the score went up and no issue was fixed. Absent otherwise */
  gainNotFixed?: true;
  categoryDeltas: CategoryDelta[];
  /** True when both engine versions are known and differ */
  engineChanged: boolean;
  /** Each audit's scoring model; null when an audit does not record one */
  scoringVersions: { previous: number | null; current: number | null };
  /**
   * True when the two scores come from different scoring models, so the
   * deltas are not the site's alone. An unrecorded model next to a recorded
   * one counts; two unrecorded ones do not.
   */
  scoringModelChanged: boolean;
  /** False when the two were measured differently, or one is partial */
  comparable: boolean;
  /** Settings that differ, the page limit and crawl mode included */
  runDifferences: ProfileDifference[];
  notices: ComparisonNotice[];
  rules: RuleDiff;
}

/** What changed on a site between two audits, page by page */
export interface CrawlChanges {
  currentAuditId: string;
  previousAuditId: string;
  /** False when either audit has no page data: then only issues are compared */
  pageFacts: boolean;
  pages: PageChangeCounts;
  /** Every rule with an issue in either crawl; those about the site carry `site: true` */
  issues: RuleIssueChange[];
  /** What differs on pages whose HTML does not: the measurement changed there, not the page */
  sameHtml: SameHtmlChanges;
  /** Addresses that answer 200 now and show no page, which they did not before, and what the audit says of the first; null when there is none */
  noPage: { pages: number; why: string } | null;
  /** The findings about the site, once each: they change no page */
  siteFindings: SiteFindingChange[];
  site: SiteChanges;
}

/** An audit's score, or that no page was audited: its row then holds a 0 nobody measured */
export function scoreOf(audit: { overallScore: number; pagesAudited: number }): Pick<AuditSummaryDto, 'overallScore' | 'noPages'> {
  return audit.pagesAudited > 0 ? { overallScore: audit.overallScore } : { overallScore: null, noPages: true };
}

/** Serialize a storage summary for transport */
export function toAuditSummaryDto(summary: AuditSummary, standing: Pick<AuditSummaryDto, 'crawl' | 'change' | 'scoringModelChanged' | 'coverageDiffers'>): AuditSummaryDto {
  return {
    id: summary.id,
    auditId: summary.auditId,
    domain: summary.domain,
    projectName: summary.projectName,
    startUrl: summary.startUrl,
    ...scoreOf(summary),
    pagesAudited: summary.pagesAudited,
    passedCount: summary.passedCount,
    warningCount: summary.warningCount,
    failedCount: summary.failedCount,
    startedAt: summary.startedAt.toISOString(),
    completedAt: summary.completedAt ? summary.completedAt.toISOString() : null,
    status: summary.status,
    source: summary.source,
    engineVersion: summary.engineVersion,
    crawl: standing.crawl,
    change: standing.change,
    scoringModelChanged: standing.scoringModelChanged,
    coverageDiffers: standing.coverageDiffers,
  };
}
