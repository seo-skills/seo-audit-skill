/**
 * The parts of one whole in one bar, what is wrong at its right end, and under
 * it the key with every number. The key is what the keyboard and a screen
 * reader use; the bar is the same links for the mouse.
 *
 *   <Distribution label="Pages by status" unit={PAGES} parts={parts} />
 *   <Distribution label="Pages by status" unit={PAGES} parts={parts} keyed={false} height={12} />
 */

import { amount, number, partFills, shareText, tip, toneWord, wrongLast, type ChartPart, type ChartUnit } from './model.js';
import { Nothing, NotMeasured } from './NotMeasured.js';
import { ChangeMark, Dash, Mark } from './parts.js';
import './charts.css';

export function Distribution({
  label,
  parts,
  unit,
  total,
  height = 20,
  keyed = true,
}: {
  /** What the whole is, for a screen reader */
  label: string;
  parts: readonly ChartPart[];
  unit: ChartUnit;
  /** The whole, when the parts do not add up to it; without it, it is their sum */
  total?: number;
  height?: number;
  /** Without its key the bar has no links: whoever draws it writes the numbers beside it */
  keyed?: boolean;
}) {
  const inOrder = wrongLast(parts);
  const known = inOrder.filter((part): part is ChartPart & { value: number } => part.value !== null);
  if (parts.length > 0 && known.length === 0) return <NotMeasured>Not in this audit.</NotMeasured>;
  const sum = known.reduce((all, { value }) => all + value, 0);
  if (sum === 0 && known.length === parts.length) return <Nothing />;
  // With a part that is not known, neither is the whole
  const whole = total ?? (known.length === parts.length ? sum : null);
  const fills = partFills(inOrder);
  const says = (value: number) => `${amount(value, unit)}${whole ? ` · ${shareText(value, whole)}` : ''}`;
  const bar = (
    <div className="chart-bar" style={{ height }} {...(keyed ? { 'aria-hidden': true } : { role: 'img', 'aria-label': `${label}: ${inOrder.map((part) => `${toneWord(part.tone)}${part.label} ${part.value === null ? 'not known' : amount(part.value, unit)}`).join(', ')}` })}>
      {known.filter(({ value }) => value > 0).map((part) => (
        <Mark key={part.id} to={keyed ? part.to : null} tabIndex={keyed && part.to ? -1 : undefined} className="chart-part" data-fill={fills.get(part.id)} style={{ flex: `${part.value} 1 0` }} {...tip(part.label, says(part.value))} />
      ))}
    </div>
  );
  if (!keyed) return bar;
  return (
    <div>
      {bar}
      <ul className="chart-key" aria-label={label}>
        {inOrder.map((part) => (
          <li key={part.id} data-part={part.id}>
            <Mark to={part.to} className="chart-key-part">
              <span aria-hidden="true" className="chart-swatch" data-fill={part.value === null ? 'unknown' : fills.get(part.id)} />
              <span className="chart-key-name">
                <span className="sr-only">{toneWord(part.tone)}</span>
                {part.label}
              </span>{' '}
              {part.value === null ? <Dash words="not in this audit" /> : <span className="figure font-medium">{number(part.value)}</span>}{' '}
              {part.value !== null && whole ? <span className="figure text-[var(--color-text-muted)]">{shareText(part.value, whole)}</span> : null}{' '}
              {part.change !== undefined && part.value !== null && (
                <span className="figure text-xs">
                  <ChangeMark change={part.change} />
                </span>
              )}
            </Mark>
          </li>
        ))}
      </ul>
    </div>
  );
}
