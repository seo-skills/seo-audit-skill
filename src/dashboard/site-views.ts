/**
 * Issues by folder, an issue's history and duplicate groups of stored audits,
 * for every surface: the commands, the dashboard's routes, the desktop app's
 * IPC handlers and MCP call these and nothing else, so they cannot answer
 * differently.
 *
 * Reads only. The queries are in `storage/audits-db/`.
 */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { HydratedAudit } from '../storage/types.js';
import { CSV_BOM, csvRecord, type CsvDelimiter, type CsvDelimiterName } from '../shared/csv.js';
import { duplicateGroups, type DuplicateAnswer } from '../storage/audits-db/duplicate-groups.js';
import { folderTree, type FolderAnswer } from '../storage/audits-db/folders.js';
import { hasPageRows, urlCounts, type UrlCounts } from '../storage/audits-db/page-explorer.js';
import { chooseBaseline } from '../storage/audits-db/audit-kinds.js';
import { checkedUrls, historyAudits, isCrawl, pageOverlap, ruleHistory } from '../storage/audits-db/rule-history.js';
import { scoringVersionOf } from '../storage/audits-db/scoring-model.js';
import { DUPLICATE_STATES, type DuplicateQuery, type FolderQuery, type FolderRow, type RuleHistoryQuery, type RuleHistoryRow } from '../storage/audits-db/site-views-model.js';
import { comparabilityOf, type Comparability } from './comparison.js';
import { issueNames, withFolderIssueNames, withIssueNames } from './issue-names.js';
import { inlinksNotice } from './pages.js';
import { endedWithoutPages } from './queries.js';

/** What to know about an audit that did not finish; null for one that did */
export function unfinished(audit: HydratedAudit, what: string): string | null {
  if (audit.status === 'completed') return null;
  const how = audit.status === 'running' ? 'is still running' : audit.status === 'interrupted' ? 'was interrupted' : 'failed';
  return `This audit ${how}: ${what}`;
}

export const sentences = (...parts: Array<string | null>): string | null => parts.filter(Boolean).join(' ') || null;

// ─── Folders ────────────────────────────────────────────────────────────────

/** `GET /api/audits/:id/folders`, the desktop app's `db:folders`, and `seomator folders --format json` */
export interface AuditFoldersDto extends FolderAnswer {
  auditId: string;
  notice: string | null;
  /** The URLs of the audit, as pages and files: a folder's `pages` counts both. Null without a list of pages. */
  urls: UrlCounts | null;
}

/**
 * An audit's issues by host and folder; null when there is no such audit
 *
 * @throws {PageQueryError} When the query names a folder, check or order that does not exist
 */
export function listAuditFolders(db: AuditsDatabase, auditId: string, query: FolderQuery = {}): AuditFoldersDto | null {
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const tree = folderTree(db.getDb(), audit.id, query);
  const name = issueNames(db, audit.id);
  const answer = {
    ...tree,
    parent: tree.parent && withFolderIssueNames(tree.parent, name),
    folders: tree.folders.map((folder) => withFolderIssueNames(folder, name)),
    urls: urlCounts(db.getDb(), audit.id),
  };
  const without = endedWithoutPages(audit);
  if (without) return { auditId, notice: `${without}, so there are no folders to list.`, ...answer };
  return {
    auditId,
    notice: sentences(
      unfinished(audit, 'these are the pages it stored, without the checks that need the whole site.'),
      hasPageRows(db.getDb(), audit.id) ? null : 'This audit kept only the results of its checks: a URL that gave no answer is not counted.',
      answer.unmeasured.length > 0 ? `No page was measured by ${answer.unmeasured.slice(0, 5).join(', ')}${answer.unmeasured.length > 5 ? ` and ${answer.unmeasured.length - 5} more` : ''}: no issue there does not mean the pages are fine.` : null
    ),
    ...answer,
  };
}

/** Folders as rows, each before the ones in it */
export const flatFolders = (rows: readonly FolderRow[]): FolderRow[] => rows.flatMap((row) => [row, ...flatFolders(row.children ?? [])]);

export function foldersCsv(answer: FolderAnswer, delimiter: CsvDelimiter = ','): string {
  const head = ['Host', 'Folder', 'Level', 'Pages', 'Checked pages', 'Pages directly in it', 'Folders in it', 'Pages with an issue', 'Pages with fails', 'Pages with warnings', 'Fails', 'Warnings', 'Top checks', 'Scored fails', 'Advisory fails', 'Scored warnings', 'Advisory warnings'];
  return (
    CSV_BOM +
    csvRecord(head, delimiter) +
    flatFolders(answer.folders)
      .map((row) =>
        csvRecord(
          [row.host, row.path, row.level, row.pages, row.checkedPages, row.directPages, row.folders, row.affectedPages, row.failPages, row.warnPages, row.fails, row.warnings,
            row.topRules.map((rule) => `${rule.ruleId} (${rule.failPages + rule.warnPages})`).join(', '),
            row.scoredFails, row.advisoryFails, row.scoredWarnings, row.advisoryWarnings],
          delimiter
        )
      )
      .join('')
  );
}

/** Every folder at every level: what the checks and the order leave of the tree, not the rows on a screen */
export const wholeTree = ({ folder, ruleIds, categories, affected, sort }: FolderQuery): FolderQuery => ({ folder, ruleIds, categories, affected, sort, depth: 20, limit: -1 });

/** Every page of every group that matches */
export const wholeGroups = ({ kinds, state, url, search, group }: DuplicateQuery): DuplicateQuery => ({ kinds, state, url, search, group, limit: -1, members: -1 });

/** What the file of a view is called. Excel opens a `.csv` by its commas, so one with tabs is a `.tsv`. */
export const siteViewFileName = (audit: Pick<HydratedAudit, 'domain' | 'auditId'>, view: 'folders' | 'duplicates' | 'history' | 'files' | 'reports', delimiter: CsvDelimiterName): string =>
  `${audit.domain.replace(/[^a-z0-9.-]/gi, '-')}-${view}-${audit.auditId}.${delimiter === 'tab' ? 'tsv' : 'csv'}`;

// ─── History ────────────────────────────────────────────────────────────────

/** An audit of a history, and how far the one before it can be held against it */
export interface HistoryAudit {
  auditId: string;
  startedAt: string;
  status: HydratedAudit['status'];
  /** It did not finish: it covers part of the site, without the checks that need all of it */
  partial: boolean;
  crawl: boolean;
  pages: number;
  /** null when no page was audited */
  score: number | null;
  engineVersion: string | null;
  scoringVersion: number | null;
  /**
   * Against the audit of this list Compare would take: the last completed one
   * before it that did not read far less of the site. Null for the first. A
   * partial audit is never what a later one is held against.
   */
  since:
    | (Comparability & {
        auditId: string;
        engineChanged: boolean;
        /** Pages that audit checked and this one did not: an issue on them is not fixed, it was not looked at */
        missingPages: number;
        /** Pages only this one checked */
        newPages: number;
      })
    | null;
}

/** `GET /api/audits/:id/history`, the desktop app's `db:rule-history`, and `seomator compare --trend --rule <id> --json` */
export interface RuleHistoryDto {
  domain: string;
  /** Oldest first; the lists of every check follow this order */
  audits: HistoryAudit[];
  rules: RuleHistoryRow[];
  /** Audits of the site not taken in, by why */
  leftOut: { partial: number; otherKind: number };
}

/**
 * On how many pages each check had an issue, over the site's audits up to
 * this one; null when there is no such audit
 *
 * @throws {PageQueryError} When it names a check none of the audits ran
 */
export function getRuleHistory(db: AuditsDatabase, auditId: string, query: RuleHistoryQuery = {}): RuleHistoryDto | null {
  const asked = db.getAudit(auditId);
  if (!asked) return null;
  const raw = db.getDb();
  const { ids, leftOut } = historyAudits(raw, asked.id, query);
  // The audit on the screen first; a check it does not have is called by what the ones before found
  const rules = withIssueNames(ruleHistory(raw, ids, query), issueNames(db, ...[...ids].reverse()));

  /** The completed ones so far, the last first */
  const earlier: Array<{ audit: HydratedAudit; urls: Set<string> }> = [];
  const audits = ids.map((id): HistoryAudit => {
    const audit = db.getAuditById(id)!;
    const urls = ids.length > 1 ? checkedUrls(raw, id) : new Set<string>();
    const { baseline, passedOver } = chooseBaseline(earlier, (one) => one.audit.pagesAudited, audit.pagesAudited);
    const since = baseline && {
      auditId: baseline.audit.auditId,
      engineChanged: audit.engineVersion !== null && baseline.audit.engineVersion !== null && audit.engineVersion !== baseline.audit.engineVersion,
      ...comparabilityOf(db, audit, baseline.audit, passedOver.map((one) => one.audit)),
      ...pageOverlap(baseline.urls, urls),
    };
    if (audit.status === 'completed') earlier.unshift({ audit, urls });
    return {
      auditId: audit.auditId,
      startedAt: audit.startedAt.toISOString(),
      status: audit.status,
      partial: audit.status !== 'completed',
      crawl: isCrawl(audit),
      pages: audit.pagesAudited,
      score: audit.pagesAudited > 0 ? audit.overallScore : null,
      engineVersion: audit.engineVersion,
      scoringVersion: scoringVersionOf(audit.run),
      since,
    };
  });
  return { domain: asked.domain, audits, rules, leftOut };
}

/** The same for a site, up to its latest completed audit; null when it has none */
export function getSiteRuleHistory(db: AuditsDatabase, domain: string, query: RuleHistoryQuery = {}): RuleHistoryDto | null {
  const latest = db.getLatestAudit(domain);
  return latest && getRuleHistory(db, latest.auditId, query);
}

/**
 * One record per check and audit, the newest audit of a check first. A number
 * an audit does not have stays empty: 0 would say that nothing was wrong.
 * `search` is text in a check's name, its id or the name of its issue, as the screen narrows by it.
 */
export function ruleHistoryCsv({ audits, rules }: RuleHistoryDto, delimiter: CsvDelimiter = ',', search = ''): string {
  const head = ['Check', 'Rule ID', 'Category', 'Advisory', 'Audit', 'Started', 'Status', 'Pages in the audit', 'Pages checked', 'Pages with an issue', 'Fail', 'Warn', 'Share', 'Held against', 'Difference', 'Comparable', 'Engine'];
  const find = search.trim().toLowerCase();
  const place = new Map(audits.map((audit, index) => [audit.auditId, index]));
  return (
    CSV_BOM +
    csvRecord(head, delimiter) +
    rules
      .filter((rule) => !find || [rule.issueName, rule.ruleName, rule.ruleId].some((text) => text?.toLowerCase().includes(find)))
      .flatMap((rule) => {
        const affected = (index: number): number | null => {
          const [fail, warn] = [rule.fail[index] ?? null, rule.warn[index] ?? null];
          return fail === null && warn === null ? null : (fail ?? 0) + (warn ?? 0);
        };
        return audits
          .map((audit, index) => {
            const now = affected(index);
            // As the screen: a part of the site is not fewer pages
            const before = audit.since && !audit.partial ? affected(place.get(audit.since.auditId)!) : null;
            return csvRecord(
              [rule.ruleName, rule.ruleId, rule.categoryId, rule.advisory ? 'yes' : 'no', audit.auditId, audit.startedAt, audit.status, audit.pages, rule.checked[index] ?? null, now, rule.fail[index] ?? null, rule.warn[index] ?? null,
                rule.share[index] ?? null, audit.partial ? null : (audit.since?.auditId ?? null), now === null || before === null ? null : now - before, audit.since && !audit.partial ? (audit.since.comparable && !audit.since.scoringModelChanged ? 'yes' : 'no') : null, audit.engineVersion],
              delimiter
            );
          })
          .reverse();
      })
      .join('')
  );
}

// ─── Duplicates ─────────────────────────────────────────────────────────────

/** `GET /api/audits/:id/duplicates`, the desktop app's `db:duplicates`, and `seomator duplicates --format json` */
export interface AuditDuplicatesDto extends DuplicateAnswer {
  auditId: string;
  /** False when no kind of group can be told for this audit; each kind's `unavailable` says why */
  stored: boolean;
  notice: string | null;
}

/**
 * Pages of an audit that are duplicates of each other, as groups; null when there is no such audit
 *
 * @throws {PageQueryError} When it names a group the audit does not have
 */
export function listDuplicateGroups(db: AuditsDatabase, auditId: string, query: DuplicateQuery = {}): AuditDuplicatesDto | null {
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const answer = duplicateGroups(db.getDb(), audit.id, query);
  const stored = answer.kinds.some((kind) => kind.unavailable === null);
  // Each kind's `unavailable` says the rest
  const without = endedWithoutPages(audit);
  if (without) return { auditId, stored, notice: `${without}.`, ...answer };
  return {
    auditId,
    stored,
    notice: sentences(
      unfinished(audit, 'groups are among the pages it stored, and similar content was not compared.'),
      hasPageRows(db.getDb(), audit.id) || !stored
        ? null
        : 'This audit kept only the results of its checks: groups are read from those, without status, canonical or links. Which are open is not known, and a URL that redirects counts as a page.',
      inlinksNotice(db, audit)
    ),
    ...answer,
  };
}

/** One record per page of a group */
export function duplicatesCsv(answer: DuplicateAnswer, delimiter: CsvDelimiter = ','): string {
  const head = ['Group', 'Kind', 'Shared text', 'Pages in group', 'State', 'Canonical of the group', 'URL', 'Status', 'Indexability', 'Canonical', 'Inlinks', 'URLs redirecting here', 'Similarity'];
  const label = new Map(answer.kinds.map((kind) => [kind.kind, kind.label]));
  return (
    CSV_BOM +
    csvRecord(head, delimiter) +
    answer.groups
      .flatMap((group) =>
        group.members.map((page) =>
          csvRecord(
            [group.id, label.get(group.kind), group.value, group.size, DUPLICATE_STATES[group.state], group.canonicalTarget, page.url, page.statusCode, page.indexability, page.canonical, page.inlinks, page.redirectsHere, page.similarity],
            delimiter
          )
        )
      )
      .join('')
  );
}
