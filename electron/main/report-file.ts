/** Writes a report where the person chooses, for a stored audit and for a run held in memory */
import { dialog } from 'electron';
import fs from 'node:fs';
import { renderHtmlReport } from '@core/reporters/html-reporter.js';
import { renderMarkdownReport } from '@core/reporters/markdown-reporter.js';
import { renderLlmReport } from '@core/reporters/llm-reporter.js';
import type { AuditResult } from '@core/types.js';
import type { ReportFormat } from '../shared/ipc-types.js';

/**
 * Ask where to put it, then write it. `json` is what the JSON format holds,
 * made only when asked for. Returns the path, or null when the person cancelled.
 */
export async function saveReport(id: string, format: ReportFormat, result: AuditResult, json: () => string): Promise<string | null> {
  const extension = format === 'markdown' ? 'md' : format === 'llm' ? 'txt' : format;
  const { canceled, filePath } = await dialog.showSaveDialog({ defaultPath: `seo-report-${id}.${extension}` });
  if (canceled || !filePath) return null;

  const body =
    format === 'html'
      ? renderHtmlReport(result)
      : format === 'markdown'
        ? renderMarkdownReport(result)
        : format === 'llm'
          ? renderLlmReport(result)
          : json();
  fs.writeFileSync(filePath, body, 'utf8');
  return filePath;
}
