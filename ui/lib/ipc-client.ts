/**
 * Typed wrapper around window.electronAPI exposed by the preload script.
 * Returns null when running outside Electron (e.g., plain browser on Vite dev server).
 */

import type { ElectronAPI } from '../../electron/preload/index.js';
import type { CsvDelimiterName } from '../../electron/shared/ipc-types.js';
import type { SiteReportQuery, SiteReports } from '../../src/storage/audits-db/site-reports-model.js';

/** Stands in until the preload's own type has these two; then it can go, and `getAPI` returns `ElectronAPI` alone */
interface SiteReportsBridge {
  getSiteReports(auditId: string, query?: SiteReportQuery): Promise<SiteReports | null>;
  exportSiteReports(auditId: string, query: SiteReportQuery, delimiter: CsvDelimiterName): Promise<unknown>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI & SiteReportsBridge;
  }
}

export function getAPI(): (ElectronAPI & SiteReportsBridge) | null {
  // No window where a component is drawn to text
  return typeof window === 'undefined' ? null : (window.electronAPI ?? null);
}
