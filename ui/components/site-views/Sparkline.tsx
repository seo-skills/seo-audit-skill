/**
 * Pages with an issue, audit by audit, in the space of a word. An interrupted
 * audit is a hollow dot beside the line; an audit without a reading leaves a
 * gap.
 */

import { joined, spoken, type Reading } from '../../lib/issue-history.js';
import { Spark } from '../charts/Spark.js';

export function Sparkline({ readings, width, height }: { readings: readonly Reading[]; width?: number; height?: number }) {
  return (
    <Spark
      label={`Pages, audit by audit: ${spoken(readings)}`}
      values={readings.map(({ affected }) => affected)}
      lines={joined(readings)}
      hollow={readings.flatMap(({ audit }, index) => (audit.partial ? [index] : []))}
      width={width}
      height={height}
    />
  );
}
