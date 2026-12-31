/** The numbers a section of the overview opens with, on one surface split by hairlines. A number the audit does not hold is a dash, never 0. */

import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import type { ReportFigure } from '../../../src/storage/audits-db/site-reports-model.js';
import { changeOf, linkOf, type Change } from '../../lib/site-reports.js';
import { count } from '../compare/words.js';
import { StatusShape } from '../Status.js';

export function ChangeText({ change }: { change: Change }) {
  return (
    <span className="figure whitespace-nowrap" style={{ color: change.color }}>
      <span aria-hidden="true">{change.short}</span>
      <span className="sr-only">{change.words}</span>
    </span>
  );
}

/** The shape beside the name of what a check calls wrong; nothing is wrong where there is none */
export function ToneShape({ tone, value }: Pick<ReportFigure, 'tone' | 'value'>) {
  if (tone === 'neutral' || !value) return null;
  return (
    <span className="report-tone">
      <StatusShape status={tone} />
      <span className="sr-only">{tone === 'fail' ? 'Fails: ' : 'Warning: '}</span>
    </span>
  );
}

export function ReportFigures({ auditId, figures, compared }: { auditId: string; figures: readonly ReportFigure[]; /** There is an audit before to differ from */ compared: boolean }) {
  // Up to five in a row, and two rows as even as they get: no hole beside one left over
  const columns = figures.length <= 5 ? figures.length : Math.min(5, Math.ceil(figures.length / 2));
  return (
    <ul className="report-figures" aria-label="In numbers" style={{ '--columns': columns } as CSSProperties}>
      {figures.map((figure) => {
        const { id, label, value, previous, tone, hint } = figure;
        const to = linkOf(auditId, figure);
        const change = compared ? changeOf(value, previous, tone) : null;
        return (
          <li key={id} data-figure={id} className={to ? 'row-link' : undefined}>
            <span className="flex items-baseline gap-1.5 text-[13px] leading-[18px] text-[var(--color-text-secondary)]">
              <ToneShape tone={tone} value={value} />
              {to ? (
                <Link to={to} className="row-link-target min-w-0">
                  {label}
                </Link>
              ) : (
                <span className="min-w-0">{label}</span>
              )}
            </span>
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className="report-number figure">
                {value === null ? <span aria-hidden="true">–</span> : count(value)}
              </span>
              <span className="text-xs text-[var(--color-text-muted)]">
                {value === null ? 'Not in this audit' : change ? change.short === '0' ? change.words : <ChangeText change={change} /> : compared ? 'not known before' : null}
              </span>
            </span>
            {hint && <span className="text-xs leading-4 text-[var(--color-text-muted)]">{hint}</span>}
          </li>
        );
      })}
    </ul>
  );
}
