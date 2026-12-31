/** Which columns the page list shows: any fact or number stored about a page */

import { useState } from 'react';
import { PAGE_FIELDS, PAGE_FIELD_GROUPS, screenLabel } from '../../../src/storage/audits-db/page-explorer-model.js';
import { Popover } from '../Popover.js';

export function ColumnChooser({
  columns,
  fields,
  isDefault,
  whole,
  onWhole,
  onChange,
}: {
  columns: readonly string[];
  /** Fields at least one page has a value for */
  fields: ReadonlySet<string>;
  isDefault: boolean;
  /** Each address in full, on as many lines as it needs */
  whole?: boolean;
  onWhole?: (whole: boolean) => void;
  /** Null for the usual columns */
  onChange: (columns: string[] | null) => void;
}) {
  return (
    <Popover label="Choose columns" button={<>Columns <span className="figure text-[var(--color-text-muted)]">{columns.length}</span></>} width={460}>
      {() => <ColumnList columns={columns} fields={fields} isDefault={isDefault} whole={whole} onWhole={onWhole} onChange={onChange} />}
    </Popover>
  );
}

export function ColumnList({ columns, fields, isDefault, whole = false, onWhole, onChange }: Parameters<typeof ColumnChooser>[0]) {
  const [text, setText] = useState('');
  const wanted = text.trim().toLowerCase();
  const matching = PAGE_FIELDS.filter((field) => !wanted || `${screenLabel(field)} ${field.hint ?? ''} ${field.name}`.toLowerCase().includes(wanted));
  const toggle = (name: string) => onChange(columns.includes(name) ? columns.filter((one) => one !== name) : [...columns, name]);
  return (
    <div className="p-3">
      <div className="flex gap-2">
        <input type="search" className="field flex-1 min-w-0" placeholder="Find a column" aria-label="Find a column" value={text} onChange={(event) => setText(event.target.value)} />
        <button type="button" className="btn h-10" disabled={isDefault} onClick={() => onChange(null)}>
          Reset
        </button>
      </div>
      {onWhole && (
        <label className="mt-2 flex items-center gap-2 min-h-7 px-1 text-[13px] rounded-[4px] cursor-pointer hover:bg-[var(--color-bg-hover)]" title="Each address in full, on as many lines as it needs">
          <input type="checkbox" className="accent-[var(--color-accent)]" checked={whole} onChange={(event) => onWhole(event.target.checked)} />
          Whole addresses
        </label>
      )}
      <div className="relative mt-2 max-h-[min(420px,50vh)] overflow-y-auto space-y-4">
        {matching.length === 0 && <p className="text-[13px] text-[var(--color-text-muted)]">No column has that name.</p>}
        {PAGE_FIELD_GROUPS.map((group) => {
          const inGroup = matching.filter((field) => field.group === group);
          if (inGroup.length === 0) return null;
          return (
            <fieldset key={group}>
              <legend className="label mb-1">{group}</legend>
              {inGroup.map((field) => {
                const empty = !fields.has(field.name);
                return (
                  <label
                    key={field.name}
                    title={field.hint}
                    className={`flex items-center gap-2 py-1 px-1 text-[13px] rounded-[4px] cursor-pointer hover:bg-[var(--color-bg-hover)] ${empty ? 'text-[var(--color-text-muted)]' : ''}`}
                  >
                    <input
                      type="checkbox"
                      className="accent-[var(--color-accent)]"
                      checked={columns.includes(field.name)}
                      disabled={field.name === 'url'}
                      onChange={() => toggle(field.name)}
                    />
                    {screenLabel(field)}
                    {field.name === 'title' && !columns.includes('title') && <span className="ml-auto text-[var(--color-text-muted)]">under the address</span>}
                    {empty && <span className="ml-auto">no values</span>}
                  </label>
                );
              })}
            </fieldset>
          );
        })}
      </div>
    </div>
  );
}
