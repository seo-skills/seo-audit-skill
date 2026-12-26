/**
 * The All checks filter: All | Fails | Warnings | Passes | Advisory | Not
 * measured, each with its status shape, the active one in ink (DESIGN.md).
 * The number beside the name is of checks. On a crawl the small one under it is
 * the same page by page: what failed on 40 pages is one check and 40 results.
 */

import { StatusShape, type StatusKind } from './Status.js';
import type { FilterStatus } from '../lib/checks.js';

interface FilterTabsProps {
  active: FilterStatus;
  counts: Record<FilterStatus, number>;
  /** Results on every page, on a crawl */
  onPages?: Record<FilterStatus, number> | undefined;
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
export function FilterTabs({ active, counts, onPages, onChange }: FilterTabsProps) {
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
            {onPages && (
              <span className="figure segment-under">
                <span className="sr-only">page by page </span>
                {onPages[key].toLocaleString()}
              </span>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}
