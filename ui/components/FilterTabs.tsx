/**
 * The All checks filter: All | Fails | Warnings | Passes | Advisory | Not
 * measured, each with its status shape, the active one in ink (DESIGN.md).
 * The number is of checks, as many as the tab lists: what failed on 40 pages is one.
 */

import { StatusShape, type StatusKind } from './Status.js';
import type { FilterStatus } from '../lib/checks.js';

interface FilterTabsProps {
  active: FilterStatus;
  counts: Record<FilterStatus, number>;
  onChange: (status: FilterStatus) => void;
}

const FILTERS: { key: FilterStatus; label: string; shape?: StatusKind }[] = [
  { key: 'all', label: 'All' },
  { key: 'fail', label: 'Fails', shape: 'fail' },
  { key: 'warn', label: 'Warnings', shape: 'warn' },
  { key: 'pass', label: 'Passes', shape: 'pass' },
  { key: 'advisory', label: 'Advisory', shape: 'advisory' },
  { key: 'notmeasured', label: 'Not measured', shape: 'not-measured' },
];

/**
 * A segmented control, ink when active (DESIGN.md): the status words carry the
 * meaning, so the tabs do not need to be red, amber and green to be read.
 */
export function FilterTabs({ active, counts, onChange }: FilterTabsProps) {
  return (
    <div className="segmented flex-wrap" role="group" aria-label="Filter checks">
      {FILTERS.filter(({ key }) => (key !== 'notmeasured' && key !== 'advisory') || counts[key] > 0 || active === key).map(({ key, label, shape }) => (
        <button
          key={key}
          type="button"
          aria-pressed={active === key}
          onClick={() => onChange(key)}
          className={`segment gap-1.5 ${active === key ? 'segment-active' : ''}`}
        >
          {shape && (
            <span className="status" aria-hidden="true">
              <StatusShape status={shape} />
            </span>
          )}
          <span>
            {label} <span className="figure opacity-70 ml-0.5">{counts[key].toLocaleString()}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
