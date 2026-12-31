/** Numbers of the overview that stand beside a chart, or under the charts when none has them. One the audit does not hold is named, never 0. */

import { Link } from 'react-router-dom';
import type { ReportFigure } from '../../../src/storage/audits-db/site-reports-model.js';
import { changeOf, linkOf, type Change, type Compared } from '../../lib/site-reports.js';
import { alone, named } from '../../lib/overview-view.js';
import { count } from '../compare/words.js';
import { StatusShape } from '../Status.js';
import './overview.css';

export function ChangeText({ change }: { change: Change }) {
  return (
    <span className="figure whitespace-nowrap" style={{ color: change.color }} title={change.why}>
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

/** "■ 12 broken external links ▲3" */
export function Figure({ auditId, figure, compared, explained = false }: { auditId: string; figure: ReportFigure; /** There is an audit before to differ from */ compared: Compared; /** Nothing else on the screen says what it means */ explained?: boolean }) {
  const { id, label, value, previous, tone, hint } = figure;
  if (value === null) return null;
  const to = linkOf(auditId, figure);
  const change = compared ? changeOf(value, previous, tone, figure.unit, compared) : null;
  const says = (
    <>
      <span className="figure font-medium">{count(value)}</span> <span>{named(value, label)}</span>
    </>
  );
  return (
    <span data-figure={id} className="overview-figure">
      <ToneShape tone={tone} value={value} />
      {to ? (
        <Link to={to} className="overview-link">
          {says}
        </Link>
      ) : (
        <span>{says}</span>
      )}{' '}
      {change && change.short !== '0' && (
        <span className="text-xs">
          <ChangeText change={change} />
        </span>
      )}{' '}
      {hint && explained && <span className="overview-figure-hint">{hint}</span>}
    </span>
  );
}

/** The figures no chart has. Those of 0, and those nobody counted, are a line each. */
export function Facts({ auditId, figures, compared }: { auditId: string; figures: readonly ReportFigure[]; compared: Compared }) {
  const none = figures.filter(({ value, previous }) => value === 0 && !(compared && previous));
  const unknown = figures.filter(({ value }) => value === null);
  const some = figures.filter((figure) => !none.includes(figure) && !unknown.includes(figure));
  if (figures.length === 0) return null;
  return (
    <ul className="overview-facts" aria-label="Also counted">
      {some.map((figure) => (
        <li key={figure.id}>
          <Figure auditId={auditId} figure={figure} compared={compared} explained />
        </li>
      ))}
      {none.length > 0 && (
        <li>
          None in this audit: <Names figures={none} />.
        </li>
      )}
      {unknown.length > 0 && (
        <li>
          <span className="report-tone">
            <StatusShape status="not-measured" />
          </span>{' '}
          Not in this audit: <Names figures={unknown} />.
        </li>
      )}
    </ul>
  );
}

const Names = ({ figures }: { figures: readonly ReportFigure[] }) =>
  figures.map(({ id, label }, i) => (
    <span key={id} data-figure={id}>
      {i > 0 && ', '}
      {alone(label)}
    </span>
  ));
