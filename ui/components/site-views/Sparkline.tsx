/**
 * Pages with an issue, audit by audit, in the space of a word. The last
 * reading is a filled dot; an interrupted audit is a hollow one beside the
 * line; an audit without a reading leaves a gap. The scale starts at 0, so a
 * flat line is a count that did not move.
 */

import { joined, spoken, type Reading } from '../../lib/issue-history.js';

const [PAD_X, PAD_Y] = [3, 3];

export function Sparkline({ readings, width = 72, height = 20 }: { readings: readonly Reading[]; width?: number; height?: number }) {
  const most = Math.max(1, ...readings.map(({ affected }) => affected ?? 0));
  const x = (index: number) => PAD_X + (readings.length < 2 ? 1 : index / (readings.length - 1)) * (width - 2 * PAD_X);
  const y = (value: number) => height - PAD_Y - (value / most) * (height - 2 * PAD_Y);
  const at = (index: number) => `${x(index).toFixed(1)},${y(readings[index]!.affected!).toFixed(1)}`;
  const last = readings.length - 1;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Pages, audit by audit: ${spoken(readings)}`} className="inline-block align-middle shrink-0">
      <line x1={PAD_X} x2={width - PAD_X} y1={height - 1} y2={height - 1} stroke="var(--color-border)" />
      {joined(readings).map((run) =>
        run.length > 1 ? (
          <polyline key={run[0]} data-run="" points={run.map(at).join(' ')} fill="none" stroke="var(--color-text-secondary)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
        ) : run[0] === last ? null : (
          <circle key={run[0]} data-run="" cx={x(run[0]!)} cy={y(readings[run[0]!]!.affected!)} r="1.5" fill="var(--color-text-secondary)" />
        )
      )}
      {readings.map(({ audit, affected }, index) =>
        affected === null || (!audit.partial && index !== last) ? null : audit.partial ? (
          <circle key={audit.auditId} data-partial="" cx={x(index)} cy={y(affected)} r="1.75" fill="none" stroke="var(--color-text-muted)" />
        ) : (
          <circle key={audit.auditId} cx={x(index)} cy={y(affected)} r="2.25" fill="var(--color-text)" />
        )
      )}
    </svg>
  );
}
