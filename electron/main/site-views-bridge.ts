/**
 * Site Views Bridge: issues by folder, an issue's history and duplicate groups
 * over IPC, through the same functions as the web dashboard's routes and the
 * commands.
 */

import { ipcMain } from 'electron';
import { AuditsDatabase } from '@core/storage/audits-db/index.js';
import {
  getRuleHistory,
  getSiteRuleHistory,
  listAuditFolders,
  listDuplicateGroups,
  type AuditDuplicatesDto,
  type AuditFoldersDto,
  type RuleHistoryDto,
} from '@core/dashboard/site-views.js';
import { IPC_CHANNELS, type DbRuleHistoryArgs, type DuplicateQuery, type FolderQuery } from '../shared/ipc-types.js';

export function registerSiteViewHandlers(): void {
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
}
