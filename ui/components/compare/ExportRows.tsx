/** Saves one list of a comparison as CSV: every row of it, not the page on screen */

import { getReads } from '../../lib/api-client.js';
import type { ComparisonCsvKind, CrawlChanges, PageChangeQuery } from '../../../electron/shared/ipc-types.js';
import { ExportCsv } from '../ExportCsv.js';

export function ExportRows({
  changes,
  rows,
  query = {},
  label,
  disabled = false,
}: {
  changes: CrawlChanges;
  rows: ComparisonCsvKind;
  /** The filters the list is shown with */
  query?: PageChangeQuery;
  /** What is exported, for the button's name */
  label: string;
  disabled?: boolean;
}) {
  return <ExportCsv label={label} disabled={disabled} save={(delimiter) => getReads().exportComparison(changes.currentAuditId, changes.previousAuditId, rows, query, delimiter)} />;
}
