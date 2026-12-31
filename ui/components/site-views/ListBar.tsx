/**
 * What a list is made of, over the list: one bar whose parts are links to
 * their rows. A part's link takes the place of the filters there are, so its
 * number is the number of rows it opens. Back undoes it.
 *
 *   <ListBar label="Pages by status" unit={PAGES} parts={parts} />
 *   <ListBar … by={{ label: 'Draw the bar by', value, options, onChange }} />
 *
 * `parts` is undefined while they are read, which keeps the bar's place, and
 * null for a list that is no whole of parts.
 */

import type { ComponentProps, ReactNode } from 'react';
import { Distribution, type ChartPart, type ChartUnit } from '../charts/index.js';
import { Segmented } from '../Segmented.js';
import './lists.css';

export function ListBar<T extends string>({ label, unit, parts, by, hint, children }: { label: string; unit: ChartUnit; parts: readonly ChartPart[] | null | undefined; by?: ComponentProps<typeof Segmented<T>>; /** Why no change in it has a colour */ hint?: string; /** In the bar's place, where there is none */ children?: ReactNode }) {
  return (
    <div className="list-bar">
      {by && <Segmented {...by} />}
      {parts !== null && (
        <div className="list-bar-room" title={hint} aria-busy={(parts === undefined && !children) || undefined}>
          {children ?? (parts && <Distribution label={label} unit={unit} parts={parts} height={16} />)}
        </div>
      )}
    </div>
  );
}
