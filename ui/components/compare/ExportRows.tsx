/** Saves one list of a comparison as CSV: every row of it, not the page on screen */

import { useState } from 'react';
import { getReads } from '../../lib/api-client.js';
import type { ComparisonCsvKind, CrawlChanges, CsvDelimiterName, PageChangeQuery } from '../../../electron/shared/ipc-types.js';
import { Menu } from '../Menu.js';

const FORMATS: ReadonlyArray<[CsvDelimiterName, string, string]> = [
  ['comma', 'CSV', 'commas'],
  ['semicolon', 'CSV for Excel in Turkish', 'semicolons'],
  ['tab', 'Tab-separated', 'tabs'],
];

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (delimiter: CsvDelimiterName) => {
    setBusy(true);
    setError(null);
    try {
      await getReads().exportComparison(changes.currentAuditId, changes.previousAuditId, rows, query, delimiter);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The export failed.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <Menu
        label={label}
        button={
          <>
            {busy ? 'Preparing…' : 'Export CSV'}
            <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
              <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </>
        }
        items={FORMATS.map(([delimiter, name, hint]) => ({ label: name, hint, disabled: busy || disabled, onSelect: () => void save(delimiter) }))}
      />
      {error && (
        <p role="alert" className="mt-1 text-[13px]" style={{ color: 'var(--color-fail)' }}>
          {error}
        </p>
      )}
    </div>
  );
}
