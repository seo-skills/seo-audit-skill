/**
 * Pages Bridge: an audit's page list, its CSV, one page in full and its links
 * over IPC, through the same functions as the web dashboard's
 * `/api/audits/:id/pages` and `/links` routes, `seomator pages` and
 * `seomator links`.
 */

import { ipcMain } from 'electron';
import { AuditsDatabase } from '@core/storage/audits-db/index.js';
import { CSV_DELIMITERS } from '@core/shared/csv.js';
import {
  getPageDetail,
  getPagePlace,
  getPagesOverview,
  listAuditPages,
  pagesCsv,
  pagesFileName,
  type AuditPagesDto,
  type PageDetailDto,
  type PagePlaceDto,
  type PagesOverviewDto,
} from '@core/dashboard/pages.js';
import { getPageContents, type PageContentsDto } from '@core/dashboard/page-contents.js';
import { getPageSchema, type PageSchemaDto } from '@core/dashboard/page-schema.js';
import { auditLinksCsv, linksFileName, listAuditLinks, listBrokenLinks, type AuditLinksDto, type BrokenLinksDto } from '@core/dashboard/links.js';
import { IPC_CHANNELS, type CsvDelimiterName, type LinkQuery, type LinkTargetQuery, type PageDocument, type PageQuery } from '../shared/ipc-types.js';

import { saveCsv } from './csv-file.js';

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
    IPC_CHANNELS.DB_PAGE_PLACE,
    (_event, auditId: string, url: string, query?: PageQuery): PagePlaceDto | null => getPagePlace(AuditsDatabase.getInstance(), auditId, url, query)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_PAGE_CONTENTS,
    (_event, auditId: string, url: string, document?: PageDocument): PageContentsDto | null => getPageContents(AuditsDatabase.getInstance(), auditId, url, document)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_PAGE_SCHEMA,
    (_event, auditId: string, url: string, document?: PageDocument): Promise<PageSchemaDto | null> => getPageSchema(AuditsDatabase.getInstance(), auditId, url, document)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_EXPORT_LINKS,
    async (_event, auditId: string, url: string, query: LinkQuery, delimiter: CsvDelimiterName): Promise<string | null> => {
      const pieces = auditLinksCsv(AuditsDatabase.getInstance(), auditId, url, query, CSV_DELIMITERS[delimiter]);
      if (!pieces) throw new Error('This audit has no link list for this page.');
      return saveCsv(linksFileName(auditId, query.direction, delimiter), pieces);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_LIST_LINKS,
    (_event, auditId: string, url: string, query?: LinkQuery): AuditLinksDto | null => listAuditLinks(AuditsDatabase.getInstance(), auditId, url, query)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_BROKEN_LINKS,
    (_event, auditId: string, query?: LinkTargetQuery): BrokenLinksDto | null => listBrokenLinks(AuditsDatabase.getInstance(), auditId, query)
  );

  ipcMain.handle(
    IPC_CHANNELS.DB_EXPORT_PAGES,
    async (_event, auditId: string, query: PageQuery, delimiter: CsvDelimiterName): Promise<string | null> => {
      const db = AuditsDatabase.getInstance();
      const audit = db.getAudit(auditId);
      if (!audit) return null;
      return saveCsv(pagesFileName(audit, query.view, delimiter), pagesCsv(db, audit, query, CSV_DELIMITERS[delimiter]));
    }
  );
}
