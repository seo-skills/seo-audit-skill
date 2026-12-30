/** Saves a list as CSV, for whichever spreadsheet reads it. What is saved is the caller's: every row, not the ones on the screen. */

import { useState } from 'react';
import type { CsvDelimiterName } from '../../electron/shared/ipc-types.js';
import { Menu } from './Menu.js';

const FORMATS: ReadonlyArray<[CsvDelimiterName, string, string]> = [
  ['comma', 'CSV', 'commas'],
  ['semicolon', 'CSV for Excel in Turkish', 'semicolons'],
  ['tab', 'Tab-separated', 'tabs'],
];

export function ExportCsv({ label, disabled = false, save }: { /** What is exported, for the button's name */ label: string; disabled?: boolean; save: (delimiter: CsvDelimiterName) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (delimiter: CsvDelimiterName) => {
    setBusy(true);
    setError(null);
    try {
      await save(delimiter);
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
        items={FORMATS.map(([delimiter, name, hint]) => ({ label: name, hint, disabled: busy || disabled, onSelect: () => void run(delimiter) }))}
      />
      {error && (
        <p role="alert" className="mt-1 text-[13px]" style={{ color: 'var(--color-fail)' }}>
          {error}
        </p>
      )}
    </div>
  );
}
