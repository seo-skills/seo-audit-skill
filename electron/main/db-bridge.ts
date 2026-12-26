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
} from '@core/dashboard/comparison.js';
import {
  getAuditDetail,
  getTrend,
  listAudits,
  listDomains,
} from '@core/dashboard/queries.js';
import {
  renderHtmlReport,
  renderMarkdownReport,
  renderLlmReport,
} from '@core/reporters/index.js';
import { dialog } from 'electron';
import * as fs from 'fs';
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
} from '../shared/ipc-types.js';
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

  ipcMain.handle(IPC_CHANNELS.DB_DELETE_AUDIT, (_event, auditId: string): boolean =>
    AuditsDatabase.getInstance().deleteAudit(auditId)
  );

  // The one place the two hosts genuinely differ: the browser downloads an
  // export through a URL, while the desktop app has to ask where to put it.
  ipcMain.handle(
    IPC_CHANNELS.DB_EXPORT_AUDIT,
    async (_event, auditId: string, format: 'html' | 'markdown' | 'json' | 'llm'): Promise<string | null> => {
      const detail = getAuditDetail(AuditsDatabase.getInstance(), auditId);
      if (!detail) return null;

      const extension = format === 'markdown' ? 'md' : format === 'llm' ? 'txt' : format;
      const { canceled, filePath } = await dialog.showSaveDialog({
        defaultPath: `seo-report-${auditId}.${extension}`,
      });
      if (canceled || !filePath) return null;

      const body =
        format === 'html'
          ? renderHtmlReport(detail.result)
          : format === 'markdown'
            ? renderMarkdownReport(detail.result)
            : format === 'llm'
              ? renderLlmReport(detail.result)
              : JSON.stringify(detail, null, 2);

      fs.writeFileSync(filePath, body, 'utf8');
      return filePath;
    }
  );
}
