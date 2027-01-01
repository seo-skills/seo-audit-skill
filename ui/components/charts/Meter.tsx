/**
 * How much of a whole, in the space of a cell: the pages with an issue out of
 * all pages. The number is written beside it, so this is hidden from a screen
 * reader unless it is given a label. The score has a meter of its own,
 * `ScoreMeter`.
 *
 *   <Meter value={214} total={1148} tone="fail" /> 214
 */

import type { ChartTone } from './model.js';
import './charts.css';

export function Meter({ value, total, tone = 'neutral', label }: { value: number | null; total: number; tone?: ChartTone; label?: string }) {
  const share = value !== null && total > 0 ? Math.min(1, value / total) : 0;
  return (
    <span className={`chart-meter ${value === null ? 'chart-unknown' : ''}`} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {share > 0 && <span className="chart-part" data-fill={`${tone}-0`} style={{ width: `${share * 100}%` }} />}
    </span>
  );
}
