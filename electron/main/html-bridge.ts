/**
 * HTML Bridge: stored page HTML and page diffs over IPC, through the same
 * functions as the web dashboard's `/api/audits/:id/html` routes.
 */

import { ipcMain } from 'electron';
import { AuditsDatabase } from '@core/storage/audits-db/index.js';
import { getAuditHtml, getPageHtml, getPageLines, type AuditHtmlDto, type PageHtmlDto, type PageLinesDto, type PageLinesQuery } from '@core/dashboard/html-api.js';
import { diffStoredPages, type StoredPageDiff, type StoredPageDiffOptions } from '@core/diff/index.js';
import { IPC_CHANNELS, type DbPageHtmlArgs } from '../shared/ipc-types.js';

export function registerHtmlHandlers(): void {
  ipcMain.handle(
    IPC_CHANNELS.DB_HTML_STATUS,
    (_event, args: Pick<DbPageHtmlArgs, 'auditId' | 'document'> & { url?: string }): AuditHtmlDto | null =>
      getAuditHtml(AuditsDatabase.getInstance(), args.auditId, args.url, args.document)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_PAGE_HTML,
    (_event, args: DbPageHtmlArgs): PageHtmlDto | null =>
      getPageHtml(AuditsDatabase.getInstance(), args.auditId, args.url, args.document)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_PAGE_LINES,
    (_event, query: PageLinesQuery): PageLinesDto | { unavailable: string } | null =>
      getPageLines(AuditsDatabase.getInstance(), query)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_PAGE_DIFF,
    (_event, options: StoredPageDiffOptions): StoredPageDiff | null =>
      diffStoredPages(AuditsDatabase.getInstance(), options)
  );
}
