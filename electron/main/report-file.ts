/** Writes a report where the person chooses, for a stored audit and for a run held in memory */
import { dialog } from 'electron';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { renderHtmlReport } from '@core/reporters/html-reporter.js';
import { renderMarkdownReport } from '@core/reporters/markdown-reporter.js';
import { renderLlmReport } from '@core/reporters/llm-reporter.js';
import type { StoredAuditResult } from '@core/types.js';
import type { ReportFormat } from '../shared/ipc-types.js';

/**
 * Ask where to put it, then write it. `json` is what the JSON format holds,
 * in pieces, made only when asked for. Returns the path, or null when the person cancelled.
 */
export async function saveReport(id: string, format: ReportFormat, result: StoredAuditResult, json: () => Iterable<string>): Promise<string | null> {
  const extension = format === 'markdown' ? 'md' : format === 'llm' ? 'txt' : format === 'json-full' ? 'json' : format;
  const { canceled, filePath } = await dialog.showSaveDialog({ defaultPath: `seo-report-${id}${format === 'json-full' ? '-full' : ''}.${extension}` });
  if (canceled || !filePath) return null;

  if (format === 'json' || format === 'json-full') {
    await pipeline(Readable.from(json()), fs.createWriteStream(filePath));
    return filePath;
  }
  const body =
    format === 'html'
      ? renderHtmlReport(result)
      : format === 'markdown'
        ? renderMarkdownReport(result)
        : renderLlmReport(result);
  fs.writeFileSync(filePath, body, 'utf8');
  return filePath;
}
