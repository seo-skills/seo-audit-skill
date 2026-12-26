/**
 * Pages Bridge: an audit's page list, its CSV and one page in full over IPC,
 * through the same functions as the web dashboard's `/api/audits/:id/pages`
 * routes and `seomator pages`.
 */

import { dialog, ipcMain } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AuditsDatabase } from '@core/storage/audits-db/index.js';
import { CSV_DELIMITERS } from '@core/csv.js';
import {
  getPageDetail,
  getPagesOverview,
  listAuditPages,
  pagesCsv,
  pagesFileName,
  type AuditPagesDto,
  type PageDetailDto,
  type PagesOverviewDto,
} from '@core/dashboard/pages.js';
import { IPC_CHANNELS, type CsvDelimiterName, type PageQuery } from '../shared/ipc-types.js';

/** Let the windows draw between two pieces of a long export */
const breath = () => new Promise<void>((resume) => setImmediate(resume));

export function registerPageHandlers(): void {
  ipcMain.handle(
    IPC_CHANNELS.DB_LIST_PAGES,
    (_event, auditId: string, query?: PageQuery): AuditPagesDto | null => listAuditPages(AuditsDatabase.getInstance(), auditId, query)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_PAGES_OVERVIEW,
    (_event, auditId: string): PagesOverviewDto | null => getPagesOverview(AuditsDatabase.getInstance(), auditId)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_PAGE_DETAIL,
    (_event, auditId: string, url: string): PageDetailDto | null => getPageDetail(AuditsDatabase.getInstance(), auditId, url)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_EXPORT_PAGES,
    async (_event, auditId: string, query: PageQuery, delimiter: CsvDelimiterName): Promise<string | null> => {
      const db = AuditsDatabase.getInstance();
      const audit = db.getAudit(auditId);
      if (!audit) return null;
      const pieces = pagesCsv(db, audit, query, CSV_DELIMITERS[delimiter]);
      // Runs the query, so a filter that cannot be run is said before a file is asked for
      const first = pieces.next();
      const { canceled, filePath } = await dialog.showSaveDialog({ defaultPath: pagesFileName(audit, query.view, delimiter) });
      if (canceled || !filePath) return null;

      // Written beside the target and moved over it, so a failed export leaves the old file whole
      const partial = path.join(path.dirname(filePath), `.${path.basename(filePath)}.partial`);
      try {
        const file = await fs.promises.open(partial, 'w');
        try {
          for (let piece = first; !piece.done; piece = pieces.next()) {
            await file.write(piece.value);
            await breath();
          }
        } finally {
          await file.close();
        }
        await fs.promises.rename(partial, filePath);
      } catch (error) {
        await fs.promises.rm(partial, { force: true });
        throw error;
      }
      return filePath;
    }
  );
}
