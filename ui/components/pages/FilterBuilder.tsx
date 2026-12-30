/** One more condition for the page list: a field, how to compare it, and a value */

import { useState, type FormEvent } from 'react';
import {
  PAGE_FIELDS,
  PAGE_FIELD_GROUPS,
  PAGE_OPERATORS,
  PageQueryError,
  RULE_FILTERS,
  operatorsOf,
  pageField,
  parsePageFilter,
  type PageOperator,
} from '../../../src/storage/audits-db/page-explorer-model.js';
import type { PagesOverviewDto } from '../../../electron/shared/ipc-types.js';
import { Popover } from '../Popover.js';

const isStatus = (name: string) => name === 'status' || name === 'final_status';
const RULE_NAMES = Object.keys(RULE_FILTERS) as Array<keyof typeof RULE_FILTERS>;
const COUNT = { issue: (r: Rule) => r.fail + r.warn, fail: (r: Rule) => r.fail, warn: (r: Rule) => r.warn, not_measured: (r: Rule) => r.notMeasured };
type Rule = PagesOverviewDto['rules'][number];

export function FilterBuilder({ rules, fields, onAdd }: { rules: readonly Rule[]; fields: ReadonlySet<string>; onAdd: (filter: string) => void }) {
  return (
    <Popover label="Add a filter" button="Add filter" width={400}>
      {(close) => (
        <FilterForm
          rules={rules}
          fields={fields}
          onAdd={(filter) => {
            onAdd(filter);
            close();
          }}
        />
      )}
    </Popover>
  );
}

export function FilterForm({ rules, fields, onAdd }: { rules: readonly Rule[]; fields: ReadonlySet<string>; onAdd: (filter: string) => void }) {
  const [name, setName] = useState('word_count');
  const [op, setOp] = useState<PageOperator>('<');
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const field = pageField(name);
  const ruleCount = field ? null : COUNT[name as keyof typeof COUNT];
  const noValue = op === ':empty' || op === ':set';

  const choose = (next: string) => {
    const nextField = pageField(next);
    setName(next);
    setProblem(null);
    // A status code is matched, not measured: "4xx" goes with "is"
    setOp(nextField && !isStatus(next) ? operatorsOf(nextField)[0]! : '=');
    setValue(nextField?.type === 'yesno' ? 'yes' : (nextField?.choices?.[0]?.value ?? ''));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const filter = `${name}${op}${noValue ? '' : value.trim()}`;
    try {
      parsePageFilter(filter);
      onAdd(filter);
    } catch (error) {
      if (!(error instanceof PageQueryError)) throw error;
      setProblem(value.trim() === '' && !noValue ? (ruleCount ? 'Choose a check.' : 'Give a value.') : error.message);
    }
  };

  const options = field?.type === 'yesno' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : field?.choices;
  return (
    <form onSubmit={submit} className="p-3 space-y-3">
      <label className="block">
        <span className="label">Pages where</span>
        <select className="field w-full mt-1" value={name} onChange={(event) => choose(event.target.value)}>
          <optgroup label="Checks">
            {RULE_NAMES.map((rule) => (
              <option key={rule} value={rule}>
                {RULE_FILTERS[rule]} a check
              </option>
            ))}
          </optgroup>
          {PAGE_FIELD_GROUPS.map((group) => (
            <optgroup key={group} label={group}>
              {PAGE_FIELDS.filter((one) => one.group === group).map((one) => (
                <option key={one.name} value={one.name}>
                  {one.label}
                  {fields.has(one.name) ? '' : ' (no values)'}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {field?.hint && <p className="text-[13px] text-[var(--color-text-muted)]">{field.hint}</p>}
      <div className="flex gap-2">
        {field && (
          <select className="field min-w-0 flex-1" aria-label="Comparison" value={op} onChange={(event) => setOp(event.target.value as PageOperator)}>
            {operatorsOf(field).map((one) => (
              <option key={one} value={one}>
                {PAGE_OPERATORS[one]}
              </option>
            ))}
          </select>
        )}
        {ruleCount ? (
          <select className="field min-w-0 flex-1" aria-label="Check" value={value} onChange={(event) => setValue(event.target.value)}>
            <option value="">Choose a check</option>
            {rules
              .filter((rule) => ruleCount(rule) > 0)
              .map((rule) => (
                <option key={rule.ruleId} value={rule.ruleId}>
                  {rule.ruleName} ({ruleCount(rule).toLocaleString('en-US')})
                </option>
              ))}
          </select>
        ) : noValue ? null : options ? (
          <select className="field min-w-0 flex-1" aria-label="Value" value={value} onChange={(event) => setValue(event.target.value)}>
            {options.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="field min-w-0 flex-1"
            aria-label="Value"
            inputMode={field?.type === 'number' ? 'decimal' : undefined}
            placeholder={isStatus(name) ? (op === '=' || op === '!=' ? '404 or 4xx,5xx' : '400') : field?.unit === 'ms' ? 'ms' : field?.unit === 'bytes' ? 'bytes' : ''}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </div>
      {problem && (
        <p role="alert" className="text-[13px]" style={{ color: 'var(--color-fail)' }}>
          {problem}
        </p>
      )}
      <button type="submit" className="btn">
        Add filter
      </button>
    </form>
  );
}
