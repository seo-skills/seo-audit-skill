/**
 * A trend in the space of a word. The last value is a filled dot, a hollow one
 * is a reading that counts for less, and a null leaves a gap. The scale starts
 * at `low`, so a flat line is a number that did not move.
 *
 *   <Spark label="Score, crawl by crawl: 74, 76, 82" values={[74, 76, 82]} low={60} width={150} height={28} />
 */

const [PAD_X, PAD_Y] = [3, 3];

export function Spark({ label, values, lines, hollow = [], low = 0, width = 72, height = 20 }: {
  /** Says every value */
  label: string;
  values: ReadonlyArray<number | null>;
  /** The values a line joins, as indexes; without it, all that stand beside each other */
  lines?: readonly number[][];
  /** Indexes drawn as a hollow dot */
  hollow?: readonly number[];
  low?: number;
  width?: number;
  height?: number;
}) {
  const span = Math.max(1, ...values.map((value) => (value ?? low) - low));
  const x = (index: number) => PAD_X + (values.length < 2 ? 1 : index / (values.length - 1)) * (width - 2 * PAD_X);
  const y = (value: number) => height - PAD_Y - (Math.max(0, value - low) / span) * (height - 2 * PAD_Y);
  const at = (index: number) => `${x(index).toFixed(1)},${y(values[index]!).toFixed(1)}`;
  const last = values.length - 1;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="inline-block align-middle shrink-0">
      <line x1={PAD_X} x2={width - PAD_X} y1={height - 1} y2={height - 1} stroke="var(--color-border)" />
      {(lines ?? beside(values)).map((run) =>
        run.length > 1 ? (
          <polyline key={run[0]} data-run="" points={run.map(at).join(' ')} fill="none" stroke="var(--color-text-secondary)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
        ) : run[0] === last ? null : (
          <circle key={run[0]} data-run="" cx={x(run[0]!)} cy={y(values[run[0]!]!)} r="1.5" fill="var(--color-text-secondary)" />
        )
      )}
      {values.map((value, index) =>
        value === null || (index !== last && !hollow.includes(index)) ? null : hollow.includes(index) ? (
          <circle key={index} data-partial="" cx={x(index)} cy={y(value)} r="1.75" fill="none" stroke="var(--color-text-muted)" />
        ) : (
          <circle key={index} cx={x(index)} cy={y(value)} r="2.25" fill="var(--color-text)" />
        )
      )}
    </svg>
  );
}

/** The runs of values with no gap in them */
function beside(values: ReadonlyArray<number | null>): number[][] {
  const runs: number[][] = [[]];
  values.forEach((value, index) => (value === null ? runs.push([]) : runs.at(-1)!.push(index)));
  return runs.filter((run) => run.length > 0);
}
