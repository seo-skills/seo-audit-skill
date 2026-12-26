/**
 * Moves through a long table a page at a time. Its buttons are under the last
 * row, so a move brings the table's first row back into view.
 */

import { jumpTo } from '../lib/navigation.js';

const n = (value: number) => value.toLocaleString('en-US');

export function Pager({
  offset,
  shown,
  total,
  size,
  top,
  onMove,
}: {
  offset: number;
  /** Rows on this page */
  shown: number;
  total: number;
  size: number;
  /** The id of the element a move goes back to */
  top: string;
  onMove: (offset: number) => void;
}) {
  if (total <= size) return null;
  const move = (to: number) => {
    onMove(to);
    jumpTo(top, { smooth: false });
  };
  return (
    <div className="flex items-center gap-2 mt-3 text-[13px]">
      <span className="figure text-[var(--color-text-muted)] mr-auto">
        {n(offset + 1)}–{n(offset + shown)} of {n(total)}
      </span>
      <button type="button" className="btn" disabled={offset === 0} onClick={() => move(Math.max(0, offset - size))}>
        Previous
      </button>
      <button type="button" className="btn" disabled={offset + shown >= total} onClick={() => move(offset + size)}>
        Next
      </button>
    </div>
  );
}
