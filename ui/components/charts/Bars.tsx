/**
 * A row for each part: name, bar, number, share, change.
 *
 * - `ranges`: a number cut into ranges, in order. The longest has the full length.
 * - `ranking`: the largest first. No share: the parts are no whole.
 * - `coverage`: each bar is a share of its own whole, on a track; the part
 *   without it is hatched when a check calls that wrong.
 *
 *   <Bars label="Words" kind="ranges" unit={PAGES} parts={parts} />
 *   <Bars label="Tags" kind="coverage" unit={PAGES} total={1148} parts={[{ …, value: 842, tone: 'warn' }]} />
 */

import type { CSSProperties, ReactNode } from 'react';
import { amount, isWrong, number, shareText, tip, type ChartPart, type ChartUnit } from './model.js';
import { Nothing } from './NotMeasured.js';
import { ChangeMark, Mark, Tone } from './parts.js';
import './charts.css';

export interface BarPart extends ChartPart {
  /** Drawn in place of the label, which stays what the tip says: an address cut in its middle */
  name?: ReactNode;
  /** Written in place of the number and its unit: "16 B" */
  said?: string;
}

export function Bars({
  label,
  kind,
  parts,
  unit,
  total,
  nameWidth = 120,
  absent = 'Not in this audit',
}: {
  label: string;
  kind: 'ranges' | 'ranking' | 'coverage';
  parts: readonly BarPart[];
  unit: ChartUnit;
  /** What the shares are of; without it, the sum of the parts */
  total?: number;
  /** Of the names, in px. A longer one is cut at its end and whole in the tip. */
  nameWidth?: number;
  /** Why a part has no number */
  absent?: string;
}) {
  const values = parts.flatMap(({ value }) => (value === null ? [] : [value]));
  // A coverage of 0 is a finding, not a chart of nothing
  if (parts.length === 0 || (kind !== 'coverage' && values.length === parts.length && values.every((value) => value === 0))) return <Nothing />;
  const sum = total ?? (values.length === parts.length ? values.reduce((all, value) => all + value, 0) : null);
  const longest = Math.max(1, ...values);
  const shares = kind !== 'ranking' && (sum !== null || parts.some((part) => part.total !== undefined));
  const changes = parts.some(({ change }) => change !== undefined);
  // The numbers of a chart take the same room in every row, so its bars start and end alike
  const digits = Math.max(4, ...parts.map(({ value, said }) => (value === null ? 0 : (said ?? number(value)).length)));
  const moved = Math.max(4, ...parts.map(({ change }) => change?.short.length ?? 0));
  return (
    <ul className="chart-rows" aria-label={label} data-kind={kind} style={{ '--name': `${nameWidth}px`, '--digits': `${digits}ch`, '--moved': `${moved}ch` } as CSSProperties}>
      {parts.map((part) => {
        const { value, tone } = part;
        const name = part.name ?? part.label;
        if (value === null) {
          return (
            <li key={part.id} data-part={part.id} className="chart-row" {...tip(part.label, absent)}>
              <span className="chart-name">
                <span className="chart-cut">{name}</span>
              </span>
              <span aria-hidden="true" className="chart-track chart-unknown" />
              <span className="chart-absent">
                <span aria-hidden="true" className="figure">–</span> {absent}
              </span>
            </li>
          );
        }
        const whole = part.total ?? sum;
        const covers = kind === 'coverage' && whole !== null;
        const length = covers ? (whole > 0 ? Math.min(1, value / whole) : 0) : value / longest;
        const lacks = kind === 'coverage' && isWrong(tone) && length < 1;
        return (
          <li key={part.id} data-part={part.id}>
            <Mark to={part.to} className="chart-row" {...tip(part.label, `${part.said ?? amount(value, unit)}${shares && whole !== null ? ` · ${shareText(value, whole)}` : ''}`)}>
              <span className="chart-name">
                {(kind === 'coverage' ? lacks : value > 0) && <Tone tone={tone} />}
                <span className="chart-cut">{name}</span>
              </span>{' '}
              <span aria-hidden="true" className={`chart-track ${kind === 'coverage' ? 'is-whole' : ''}`}>
                {value > 0 && <span className="chart-part" data-fill={kind === 'coverage' ? 'neutral-0' : `${tone}-0`} style={{ width: `${length * 100}%` }} />}
                {lacks && <span className="chart-part flex-1" data-fill={`${tone}-1`} />}
              </span>
              <span className="chart-number figure">
                {part.said ?? number(value)}
                {part.said === undefined && <span className="sr-only"> {unit[value === 1 ? 0 : 1]}</span>}
              </span>{' '}
              {shares && <span className="chart-share figure">{whole !== null && shareText(value, whole)}</span>}{' '}
              {changes && <span className="chart-change figure">{part.change !== undefined && <ChangeMark change={part.change} />}</span>}
            </Mark>
          </li>
        );
      })}
    </ul>
  );
}
