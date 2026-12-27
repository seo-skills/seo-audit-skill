/**
 * Database Bridge — exposes the stored-audit queries over IPC.
 *
 * The queries themselves live in `src/dashboard/queries.ts`, shared with the
 * web dashboard, so both surfaces show the same audit the same way. This file
 * is the transport.
 */

import { ipcMain } from 'electron';
import { AuditsDatabase } from '@core/storage/audits-db/index.js';
import { getAuditsDbPath } from '@core/storage/paths.js';
import {
  compareChangedPages,
  compareChanges,
  comparePage,
  compareStored,
  pairOf,
} from '@core/dashboard/comparison.js';
import { comparisonCsv, comparisonFileName, type ComparisonCsvKind } from '@core/dashboard/comparison-csv.js';
import { CSV_DELIMITERS, type CsvDelimiterName } from '@core/shared/csv.js';
import {
  countAudits,
  getAuditDetail,
  getTrend,
  listAudits,
  listDomains,
} from '@core/dashboard/queries.js';
import type {
  AuditDetail,
  AuditSummaryDto,
  CrawlChanges,
  DomainSummary,
  ScoreTrendPointDto,
  StoredComparison,
} from '@core/dashboard/contract.js';
import {
  IPC_CHANNELS,
  type DbListAuditsArgs,
  type DbScoreTrendArgs,
  type AppInfoIpc,
  type PageChange,
  type PageChangeQuery,
  type PageComparison,
  type ReportFormat,
} from '../shared/ipc-types.js';
import { saveCsv } from './csv-file.js';
import { fullJson, summaryDocument } from '@core/dashboard/audit-json.js';
import { saveReport } from './report-file.js';
import { getRuleCount } from '@core/rules/registry.js';
import { categories } from '@core/categories/index.js';
import { getVersion } from '@core/version.js';
import { DESKTOP_CAPABILITIES } from './audit-bridge.js';

export function registerDbHandlers(): void {
  // Counted from the registry the way the CLI banner does it, so the numbers
  // the app advertises cannot fall behind the rules it actually runs.
  ipcMain.handle(
    IPC_CHANNELS.APP_GET_INFO,
    (): AppInfoIpc => ({
      ruleCount: getRuleCount(),
      categoryCount: categories.length,
      categories: categories.map((c) => ({ id: c.id, name: c.name, weight: c.weight })),
      version: getVersion(),
      capabilities: DESKTOP_CAPABILITIES,
      dataDirectory: getAuditsDbPath(),
    })
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_LIST_AUDITS,
    (_event, args?: DbListAuditsArgs): AuditSummaryDto[] =>
      listAudits(AuditsDatabase.getInstance(), {
        ...(args?.domain && { domain: args.domain }),
        ...(args?.status && { status: args.status }),
        limit: args?.limit ?? 50,
        offset: args?.offset ?? 0,
      })
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_GET_SCORE_TREND,
    (_event, args: DbScoreTrendArgs): ScoreTrendPointDto[] =>
      getTrend(AuditsDatabase.getInstance(), args.domain, args.limit)
  );

  ipcMain.handle(IPC_CHANNELS.DB_GET_AUDITED_DOMAINS, (): string[] =>
    AuditsDatabase.getInstance().getAuditedDomains()
  );

  ipcMain.handle(IPC_CHANNELS.DB_LIST_DOMAINS, (): DomainSummary[] =>
    listDomains(AuditsDatabase.getInstance())
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_GET_AUDIT_DETAIL,
    (_event, auditId: string): AuditDetail | null =>
      getAuditDetail(AuditsDatabase.getInstance(), auditId)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_COMPARE,
    (_event, auditId: string, against?: string): StoredComparison | null =>
      compareStored(AuditsDatabase.getInstance(), auditId, against)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_COMPARE_CHANGES,
    (_event, auditId: string, against?: string, sitemapUrls?: number): CrawlChanges | null =>
      compareChanges(AuditsDatabase.getInstance(), auditId, against, { sitemapUrls })
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_COMPARE_PAGES,
    (_event, auditId: string, against?: string, query?: PageChangeQuery): { total: number; pages: PageChange[] } | null =>
      compareChangedPages(AuditsDatabase.getInstance(), auditId, against, query)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_COMPARE_PAGE,
    (_event, auditId: string, against: string | undefined, url: string): PageComparison | null =>
      comparePage(AuditsDatabase.getInstance(), auditId, against, url)
  );

  ipcMain.handle(IPC_CHANNELS.DB_COUNT_AUDITS, (_event, domain?: string): number => countAudits(AuditsDatabase.getInstance(), domain));

  ipcMain.handle(
    IPC_CHANNELS.DB_EXPORT_COMPARISON,
    async (_event, auditId: string, against: string, rows: ComparisonCsvKind, query: PageChangeQuery, delimiter: CsvDelimiterName): Promise<string | null> => {
      const db = AuditsDatabase.getInstance();
      const pair = pairOf(db, auditId, against);
      return pair && saveCsv(comparisonFileName(pair, rows, delimiter), comparisonCsv(db, pair, rows, query, CSV_DELIMITERS[delimiter]));
    }
  );

  ipcMain.handle(IPC_CHANNELS.DB_DELETE_AUDIT, (_event, auditId: string): boolean =>
    AuditsDatabase.getInstance().deleteAudit(auditId)
  );

  // The one place the two hosts genuinely differ: the browser downloads an
  // export through a URL, while the desktop app has to ask where to put it.
  ipcMain.handle(
    IPC_CHANNELS.DB_EXPORT_AUDIT,
    async (_event, auditId: string, format: ReportFormat): Promise<string | null> => {
      const detail = getAuditDetail(AuditsDatabase.getInstance(), auditId);
      if (!detail) return null;

      return saveReport(auditId, format, detail.result, () =>
        format === 'json-full' ? fullJson(AuditsDatabase.getInstance(), detail) : [JSON.stringify(summaryDocument(detail), null, 2)]
      );
    }
  );
}
