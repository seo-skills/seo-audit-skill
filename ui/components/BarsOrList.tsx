/**
 * Bars, or the same rows without them where every number is the same: a stack of
 * equal bars looks like a finding and says nothing the numbers do not. The two
 * have the same names, numbers, shares and links.
 */

import type { ComponentProps } from 'react';
import { Link } from 'react-router-dom';
import { Bars, number, shareText } from './charts/index.js';
import './report.css';

export const allEqual = (values: ReadonlyArray<number | null>): boolean => values.every((value) => value !== null && value === values[0]);

export function BarsOrList(props: ComponentProps<typeof Bars>) {
  const { label, kind, parts, unit, total } = props;
  // All of them with 0, or without a number, is for the chart to say
  if (parts.length === 0 || !parts[0]!.value || !allEqual(parts.map(({ value }) => value))) return <Bars {...props} />;
  const whole = kind === 'ranking' ? undefined : total;
  return (
    <ul className="even-rows" aria-label={label}>
      {parts.map(({ id, label: name, name: drawn, value, to }) => {
        const inside = (
          <>
            <span className="min-w-0 flex-1">{drawn ?? <span className="[overflow-wrap:anywhere]">{name}</span>}</span>{' '}
            <span className="figure">
              {number(value!)}
              <span className="sr-only"> {unit[value === 1 ? 0 : 1]}</span>
            </span>
            {whole !== undefined && <span className="figure even-share"> {shareText(value!, whole)}</span>}
          </>
        );
        return (
          <li key={id} data-part={id} title={name}>
            {to ? <Link to={to}>{inside}</Link> : <span>{inside}</span>}
          </li>
        );
      })}
    </ul>
  );
}
