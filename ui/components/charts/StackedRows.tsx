/**
 * The same parts for each value of a second subject, on one scale: pages by
 * status for each depth. The rows are one Tab stop; the arrow keys go through
 * their parts. The table of all its numbers is the screen's to offer.
 *
 *   <StackedRows label="Status by depth" unit={PAGES} parts={parts}
 *     rows={[{ id: '0', label: 'Depth 0', parts: [{ id: '2xx', value: 1, to: … }] }]} />
 */

import type { CSSProperties } from 'react';
import { amount, number, partFills, tip, toneWord, wrongLast, type ChartPart, type ChartUnit } from './model.js';
import { Nothing } from './NotMeasured.js';
import { Dash, Mark, useRove } from './parts.js';
import './charts.css';

export interface StackedRow {
  id: string;
  label: string;
  /** By the ids of the chart's parts; one that is left out is 0. A null makes the row's own total unknown. */
  parts: ReadonlyArray<{ id: string; value: number | null; to: string | null }>;
}

export function StackedRows({ label, parts, rows, unit, nameWidth = 60 }: { label: string; /** The key, with the numbers of all rows together */ parts: readonly ChartPart[]; rows: readonly StackedRow[]; unit: ChartUnit; nameWidth?: number }) {
  const rove = useRove();
  const inOrder = wrongLast(parts);
  const fills = partFills(inOrder);
  const drawn = rows.map((row) => {
    const of = new Map(row.parts.map((part) => [part.id, part]));
    const segments = inOrder.flatMap((part) => {
      const { value = 0, to = null } = of.get(part.id) ?? {};
      return value ? [{ part, value, to }] : [];
    });
    return { row, segments, sum: segments.reduce((all, { value }) => all + value, 0), known: row.parts.every(({ value }) => value !== null) };
  });
  const longest = Math.max(0, ...drawn.map(({ sum }) => sum));
  if (longest === 0 && drawn.every(({ known }) => known)) return <Nothing />;
  let mark = 0;
  return (
    <div>
      <ul className="chart-stack" aria-label={label} style={{ '--name': `${nameWidth}px`, '--digits': `${Math.max(4, number(longest).length)}ch` } as CSSProperties} {...rove.group}>
        {drawn.map(({ row, segments, sum, known }) => (
          <li key={row.id} data-row={row.id} className="chart-row">
            <span className="chart-name">
              <span className="chart-cut" title={row.label}>{row.label}</span>
            </span>
            <span className={`chart-track ${known ? '' : 'chart-unknown'}`}>
              <span className="chart-bar" style={{ width: `${longest > 0 ? (sum / longest) * 100 : 0}%` }}>
                {segments.map(({ part, value, to }) => (
                  <Mark
                    key={part.id}
                    to={to}
                    className="chart-part"
                    data-fill={fills.get(part.id)}
                    style={{ flex: `${value} 1 0` }}
                    {...(to ? { 'aria-label': `${row.label}, ${toneWord(part.tone)}${part.label}: ${amount(value, unit)}`, ...rove.item(mark++) } : {})}
                    {...tip(`${row.label} · ${part.label}`, known ? `${number(value)} of ${amount(sum, unit)}` : amount(value, unit))}
                  >
                    {!to && (
                      <span className="sr-only">
                        {toneWord(part.tone)}
                        {part.label} {number(value)}
                      </span>
                    )}
                  </Mark>
                ))}
              </span>
            </span>
            <span className="chart-number figure">{known ? number(sum) : <Dash words="not known" />}</span>
          </li>
        ))}
      </ul>
      <ul className="chart-key" aria-label={`${label}, together`}>
        {inOrder.map((part) => (
          <li key={part.id} data-part={part.id}>
            <Mark to={part.to} className="chart-key-part">
              <span aria-hidden="true" className="chart-swatch" data-fill={fills.get(part.id)} />
              <span className="chart-key-name">
                <span className="sr-only">{toneWord(part.tone)}</span>
                {part.label}
              </span>{' '}
              {part.value === null ? <Dash words="not in this audit" /> : <span className="figure font-medium">{number(part.value)}</span>}
            </Mark>
          </li>
        ))}
      </ul>
    </div>
  );
}
