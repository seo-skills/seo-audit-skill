/**
 * One number crawl by crawl, the last column stronger. A crawl that did not
 * measure it leaves a dashed box, and one that found nothing a written 0. One
 * Tab stop; the arrow keys go from crawl to crawl.
 *
 *   <Columns label="Pages with it" unit={PAGES} tone="fail" columns={[{ id, label: 'Dec 24', value: 263, to: … }]} />
 */

import type { CSSProperties } from 'react';
import { amount, number, tip, type ChartTone, type ChartUnit } from './model.js';
import { Nothing } from './NotMeasured.js';
import { Mark, useRove } from './parts.js';
import './charts.css';

export interface Column {
  id: string;
  label: string;
  value: number | null;
  to: string | null;
}

export function Columns({ label, columns, unit, tone = 'neutral', height = 92 }: { label: string; columns: readonly Column[]; unit: ChartUnit; tone?: ChartTone; height?: number }) {
  const linked = columns.flatMap(({ to }, index) => (to ? [index] : []));
  const rove = useRove(Math.max(0, linked.length - 1));
  if (columns.length === 0) return <Nothing />;
  const most = Math.max(1, ...columns.map(({ value }) => value ?? 0));
  const widest = Math.max(...columns.map((column) => Math.max(column.label.length, number(column.value ?? 0).length)));
  return (
    <ul className="chart-columns" aria-label={label} style={{ '--high': `${height}px`, '--widest': `${widest + 1}ch` } as CSSProperties} {...rove.group}>
      {columns.map(({ id, label: when, value, to }, index) => {
        const says = value === null ? 'not measured' : amount(value, unit);
        return (
          <li key={id} data-column={id} className={index === columns.length - 1 ? 'is-last' : undefined}>
            <Mark to={to} className="chart-column" {...(to && { 'aria-label': `${when}: ${says}`, ...rove.item(linked.indexOf(index)) })} {...tip(when, says)}>
              {/* Drawn under the column, and read before it, as the label has it */}
              <span className="chart-column-name">{when}</span>{' '}
              <span className="chart-column-box">
                {value === null ? (
                  <span className="chart-unknown h-full">
                    <span className="sr-only">not measured</span>
                  </span>
                ) : (
                  <>
                    <span className="chart-column-value figure">{number(value)}</span>
                    {value > 0 && <span className="chart-column-bar" data-tone={tone} style={{ height: `${(value / most) * 100}%` }} />}
                  </>
                )}
              </span>
            </Mark>
          </li>
        );
      })}
    </ul>
  );
}
