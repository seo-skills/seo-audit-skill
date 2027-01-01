/**
 * Site Views Bridge: issues by folder, an issue's history, duplicate groups,
 * the pages' files and the reports over IPC, through the same functions as the web dashboard's routes and the
 * commands.
 */

import { ipcMain } from 'electron';
import { AuditsDatabase } from '@core/storage/audits-db/index.js';
import { CSV_DELIMITERS } from '@core/shared/csv.js';
import {
  duplicatesCsv,
  foldersCsv,
  getRuleHistory,
  getSiteRuleHistory,
  listAuditFolders,
  listDuplicateGroups,
  ruleHistoryCsv,
  siteViewFileName,
  wholeGroups,
  wholeTree,
  type AuditDuplicatesDto,
  type AuditFoldersDto,
  type RuleHistoryDto,
} from '@core/dashboard/site-views.js';
import { filesCsv, listAuditFiles, wholeFiles, type AuditFilesDto } from '@core/dashboard/files.js';
import { getMenuCounts, type MenuCounts } from '@core/dashboard/menu-counts.js';
import { getSiteReports, siteReportsCsv, type SiteReportsDto } from '@core/dashboard/site-reports.js';
import { IPC_CHANNELS, type CsvDelimiterName, type DbRuleHistoryArgs, type DuplicateQuery, type FileQuery, type FolderQuery, type HistoryExportQuery, type SiteReportQuery } from '../shared/ipc-types.js';
import { saveCsv } from './csv-file.js';

export function registerSiteViewHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.DB_MENU_COUNTS, (_event, auditId: string): MenuCounts | null => getMenuCounts(AuditsDatabase.getInstance(), auditId));

  ipcMain.handle(
    IPC_CHANNELS.DB_FOLDERS,
    (_event, auditId: string, query?: FolderQuery): AuditFoldersDto | null => listAuditFolders(AuditsDatabase.getInstance(), auditId, query)
  );

  ipcMain.handle(IPC_CHANNELS.DB_RULE_HISTORY, (_event, { auditId, domain, ...query }: DbRuleHistoryArgs): RuleHistoryDto | null => {
    const db = AuditsDatabase.getInstance();
    if (auditId !== undefined) return getRuleHistory(db, auditId, query);
    return domain === undefined ? null : getSiteRuleHistory(db, domain, query);
  });

  ipcMain.handle(
    IPC_CHANNELS.DB_DUPLICATES,
    (_event, auditId: string, query?: DuplicateQuery): AuditDuplicatesDto | null => listDuplicateGroups(AuditsDatabase.getInstance(), auditId, query)
  );

  ipcMain.handle(IPC_CHANNELS.DB_FILES, (_event, auditId: string, query?: FileQuery): AuditFilesDto | null => listAuditFiles(AuditsDatabase.getInstance(), auditId, query));

  ipcMain.handle(IPC_CHANNELS.DB_EXPORT_FOLDERS, async (_event, auditId: string, query: FolderQuery, delimiter: CsvDelimiterName): Promise<string | null> => {
    const db = AuditsDatabase.getInstance();
    const answer = listAuditFolders(db, auditId, wholeTree(query));
    return answer && saveCsv(siteViewFileName(db.getAudit(auditId)!, 'folders', delimiter), [foldersCsv(answer, CSV_DELIMITERS[delimiter])].values());
  });

  ipcMain.handle(IPC_CHANNELS.DB_EXPORT_HISTORY, async (_event, auditId: string, { search, ...query }: HistoryExportQuery, delimiter: CsvDelimiterName): Promise<string | null> => {
    const db = AuditsDatabase.getInstance();
    const history = getRuleHistory(db, auditId, query);
    return history && saveCsv(siteViewFileName(db.getAudit(auditId)!, 'history', delimiter), [ruleHistoryCsv(history, CSV_DELIMITERS[delimiter], search)].values());
  });

  ipcMain.handle(IPC_CHANNELS.DB_EXPORT_DUPLICATES, async (_event, auditId: string, query: DuplicateQuery, delimiter: CsvDelimiterName): Promise<string | null> => {
    const db = AuditsDatabase.getInstance();
    const answer = listDuplicateGroups(db, auditId, wholeGroups(query));
    return answer && saveCsv(siteViewFileName(db.getAudit(auditId)!, 'duplicates', delimiter), [duplicatesCsv(answer, CSV_DELIMITERS[delimiter])].values());
  });

  ipcMain.handle(IPC_CHANNELS.DB_EXPORT_FILES, async (_event, auditId: string, query: FileQuery, delimiter: CsvDelimiterName): Promise<string | null> => {
    const db = AuditsDatabase.getInstance();
    const answer = listAuditFiles(db, auditId, wholeFiles(query));
    return answer && saveCsv(siteViewFileName(db.getAudit(auditId)!, 'files', delimiter), [filesCsv(answer, CSV_DELIMITERS[delimiter])].values());
  });

  ipcMain.handle(
    IPC_CHANNELS.DB_SITE_REPORTS,
    (_event, auditId: string, query?: SiteReportQuery): SiteReportsDto | null => getSiteReports(AuditsDatabase.getInstance(), auditId, query)
  );

  ipcMain.handle(IPC_CHANNELS.DB_EXPORT_SITE_REPORTS, async (_event, auditId: string, query: SiteReportQuery, delimiter: CsvDelimiterName): Promise<string | null> => {
    const db = AuditsDatabase.getInstance();
    const reports = getSiteReports(db, auditId, query);
    return reports && saveCsv(siteViewFileName(db.getAudit(auditId)!, 'reports', delimiter), [siteReportsCsv(reports, CSV_DELIMITERS[delimiter])].values());
  });
}
