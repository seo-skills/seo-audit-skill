/**
 * A score over time, one point an audit. The screen gives it audits of one
 * kind only, crawls or audits of one page. The line breaks where the scoring
 * model changed and where there is no number. One Tab stop; the arrow keys go
 * from audit to audit. Under two numbers there is no line, and nothing is drawn.
 *
 *   <TrendLine label="Score, last 7 crawls" points={[
 *     { id, label: 'Nov 19', value: 74, to: `/audits/${id}` },
 *     { id, label: 'Dec 17', value: 78, to: …, apart: 'scoring model 4 → 5' },
 *   ]} />
 */

import { number, tip } from './model.js';
import { Mark, useRove } from './parts.js';
import './charts.css';

export interface TrendPoint {
  id: string;
  /** When, as it stands under the line */
  label: string;
  value: number | null;
  to: string | null;
  /** More for its tip: "1,148 pages" */
  note?: string;
  /** Not to be joined with the point before it, and why */
  apart?: string;
  /** The same in a word or two, written at the line between them: "model 12" */
  apartShort?: string;
}

/** The scale: tens around the values, with room over the last one's number */
export function scaleOf(values: readonly number[], most: number): { low: number; high: number } {
  const low = Math.max(0, Math.floor((Math.min(...values) - 2) / 10) * 10);
  return { low, high: Math.max(low + 10, Math.min(most, Math.ceil((Math.max(...values) + 1) / 10) * 10)) };
}

/** The points a line joins, as indexes */
export function linesOf(points: readonly TrendPoint[]): number[][] {
  const lines: number[][] = [[]];
  points.forEach(({ value, apart }, index) => {
    if (value === null || apart !== undefined) lines.push([]);
    if (value !== null) lines.at(-1)!.push(index);
  });
  return lines.filter((line) => line.length > 0);
}

export function TrendLine({ label, points, height = 132, most = 100 }: { label: string; points: readonly TrendPoint[]; height?: number; /** The highest value there can be */ most?: number }) {
  const known = points.flatMap(({ value }, index) => (value === null ? [] : [index]));
  const rove = useRove(Math.max(0, known.length - 1));
  if (known.length < 2) return null;
  const { low, high } = scaleOf(known.map((index) => points[index]!.value!), most);
  const x = (index: number) => (index / (points.length - 1)) * 100;
  const y = (value: number) => (1 - (value - low) / (high - low)) * 100;
  const [first, last] = [known[0]!, known.at(-1)!];
  const named = points.reduce((last, { apartShort }, index) => (apartShort === undefined ? last : index), -1);
  return (
    <div className="chart-trend" role="group" aria-label={label} style={{ height }} {...rove.group}>
      <div className="chart-plot">
        {[low, (low + high) / 2, high].filter(Number.isInteger).map((tick) => (
          <span key={tick} aria-hidden="true" className="chart-tick" style={{ top: `${y(tick)}%` }}>
            <span>{number(tick)}</span>
          </span>
        ))}
        {points.map(({ id, apart, apartShort }, index) => {
          if (apart === undefined || index === 0) return null;
          const at = (x(index - 1) + x(index)) / 2;
          return (
            <span key={id} data-apart="" className="chart-apart" style={{ left: `${at}%` }} {...tip(points[index]!.label, apart)}>
              {/* Away from the end it is near, whose point has its number there; the tip has it where two would meet */}
              {apartShort && index === named && <span aria-hidden="true" className="chart-apart-name" data-side={at > 50 ? 'left' : 'right'}>{apartShort}</span>}
            </span>
          );
        })}
        {/* Stretched to its box; the text and the points are not, so they keep their size */}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {linesOf(points).map((line) => (
            <polyline key={line[0]} data-line="" points={line.map((index) => `${x(index)},${y(points[index]!.value!)}`).join(' ')} fill="none" stroke="var(--color-text)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          ))}
        </svg>
        {known.map((index, place) => {
          const { id, value, to, note, apart, label: when } = points[index]!;
          const says = [number(value!), note, apart].filter(Boolean).join(' · ');
          return (
            <Mark key={id} to={to} className={`chart-point ${index === last ? 'is-last' : ''}`} style={{ left: `${x(index)}%`, top: `${y(value!)}%` }} {...(to && { 'aria-label': `${when}: ${says}`, ...rove.item(place) })} {...tip(when, says)}>
              {(index === first || index === last) && <span aria-hidden={to ? true : undefined} className="chart-point-value figure">{number(value!)}</span>}
              {!to && <span className="sr-only">{`${when}: ${says}`}</span>}
            </Mark>
          );
        })}
      </div>
      <div aria-hidden="true" className="chart-dates">
        <span>{points[0]!.label}</span>
        <span>{points.at(-1)!.label}</span>
      </div>
    </div>
  );
}
