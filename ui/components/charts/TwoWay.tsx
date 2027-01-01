/**
 * Two numbers from one line: what was resolved to the left in green, what is
 * new to the right in red. `better: 'right'` turns the colours around, for
 * points that went down and up.
 *
 *   <TwoWay label="Issues that moved" unit={PAGES} rows={[{ id, label, tone: 'fail', left: 61, right: 12, to }]} />
 */

import type { ReactNode } from 'react';
import { number, tip, type ChartTone, type ChartUnit } from './model.js';
import { Nothing } from './NotMeasured.js';
import { Dash, Mark, Tone } from './parts.js';
import './charts.css';

export interface TwoWayRow {
  id: string;
  label: string;
  tone: ChartTone;
  /** Null is not known */
  left: number | null;
  right: number | null;
  to: string | null;
  /** This row alone has no colour: its number is neither better nor worse */
  muted?: boolean;
}

export function TwoWay({
  label,
  rows,
  unit,
  names = ['Resolved', 'New'],
  better = 'left',
  muted = false,
  format = number,
}: {
  label: string;
  rows: readonly TwoWayRow[];
  unit: ChartUnit;
  /** Over the two sides */
  names?: readonly [left: string, right: string];
  better?: 'left' | 'right';
  /** The two audits do not compare: the numbers stand, without a colour that calls them better or worse */
  muted?: boolean;
  format?: (value: number) => string;
}) {
  const most = Math.max(0, ...rows.flatMap(({ left, right }) => [left ?? 0, right ?? 0]));
  if (rows.length === 0) return <Nothing />;
  const side = (value: number | null, which: 'left' | 'right', plain = muted) => (
    <span className="chart-side" data-side={which}>
      <span className={`figure ${value ? 'font-medium' : 'text-[var(--color-text-muted)]'}`}>
        <span className="sr-only">{names[which === 'left' ? 0 : 1]}: </span>
        {value === null ? <Dash words="not known" /> : format(value)}
      </span>
      {value !== null && value > 0 && <span aria-hidden="true" className="chart-side-bar" data-way={plain ? 'muted' : which === better ? 'better' : 'worse'} style={{ '--part': value / most } as React.CSSProperties} />}
    </span>
  );
  return (
    <div className="chart-two">
      <div aria-hidden="true" className="chart-two-head label">
        <span />
        <span>{names[0]}</span>
        <span>{names[1]}</span>
      </div>
      <ul aria-label={label}>
        {rows.map((row) => (
          <li key={row.id} data-row={row.id}>
            <Mark to={row.to} className="chart-two-row" {...tip(row.label, `${names[0]} ${known(row.left, format, unit)} · ${names[1]} ${known(row.right, format, unit)}`)}>
              <TwoWayName row={row} /> {side(row.left, 'left', muted || row.muted)} {side(row.right, 'right', muted || row.muted)}
            </Mark>
          </li>
        ))}
      </ul>
    </div>
  );
}

const known = (value: number | null, format: (value: number) => string, unit: ChartUnit): string => (value === null ? 'not known' : `${format(value)} ${unit[value === 1 ? 0 : 1]}`);

const TwoWayName = ({ row }: { row: TwoWayRow }): ReactNode => (
  <span className="chart-name">
    <Tone tone={row.tone} />
    <span className="chart-cut">{row.label}</span>
  </span>
);
