/** A section of the overview: at most three charts, the figures none of them has, and the rest in closed rows that say their answer */

import type { ReportChart, ReportSection as Section } from '../../../src/storage/audits-db/site-reports-model.js';
import { answerOf, isEmpty, lower, partsOf, sameEverywhere, sentenceOf, viewOf, type Placed, type Row } from '../../lib/overview-view.js';
import { UNITS, wideCharts } from '../../lib/site-reports.js';
import { ClosedRow, ClosedRows } from '../charts/index.js';
import { StatusShape } from '../Status.js';
import { PlacedChart, type Reader } from './ReportChart.js';
import { BrokenTargets, RowExtra } from './ReportExtras.js';
import { Facts } from './ReportFigures.js';

export function ReportSection({ section, ...reader }: Reader & { section: Section }) {
  const { lead, rows, same, facts } = viewOf(section);
  const { auditId, compared } = reader;
  // One bar of a whole, and charts drawn as one, have the width; the others stand in pairs
  const wide = wideCharts(lead.map(({ charts }) => charts[0]!), (i) => lead[i]!.charts.length > 1 || (i === 0 && lead[i]!.charts[0]!.kind === 'parts'));
  const nothing = same.every(({ charts }) => charts.every(isEmpty));
  if (section.figures.length + section.charts.length + section.notes.length === 0) return <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">This audit has nothing stored about this.</p>;
  return (
    <>
      {lead.length > 0 && (
        <div className="overview-charts" data-section={section.id}>
          {lead.map((placed, i) =>
            placed.id === 'broken-targets' ? (
              <section key={placed.id} data-chart={placed.id} className={`min-w-0 ${wide[i] ? 'report-wide' : ''}`}>
                <div className="overview-head">
                  <h2 className="text-sm leading-6 font-semibold">{placed.title}</h2>
                </div>
                <BrokenTargets auditId={auditId} scope="internal" wide={wide[i]!} />
              </section>
            ) : (
              <PlacedChart key={placed.id} {...reader} placed={placed} wide={wide[i]} first={i === 0} />
            )
          )}
        </div>
      )}
      <Facts auditId={auditId} figures={facts} compared={compared} />
      <Notes notes={section.notes} />
      {rows.length + same.length > 0 && (
        <section aria-labelledby="overview-more" className="mt-8">
          <h2 id="overview-more" className="mb-2 text-xl leading-7 font-semibold tracking-[-0.01em]">
            More about {lower(section.title)}
          </h2>
          <ClosedRows>
            {rows.map((row) => (
              <MoreRow key={row.id} row={row} {...reader} />
            ))}
            {same.length > 0 && (
              <ClosedRow id="more-same" title={nothing ? 'None in this audit' : 'The same everywhere'} answer={sameAnswer(same, nothing)}>
                <Inside placed={same} {...reader} />
              </ClosedRow>
            )}
          </ClosedRows>
        </section>
      )}
    </>
  );
}

/** "Protocols: HTTPS; none: types of redirect" */
function sameAnswer(same: readonly Placed[], nothing: boolean): string {
  const none = same.filter(({ charts }) => charts.every(isEmpty)).map(({ title }) => lower(title));
  const told = same.filter(({ charts }) => !charts.every(isEmpty)).map(({ title, charts }) => `${title}: ${charts.every(sameEverywhere) ? sentenceOf(charts[0]!) : 'the same'}`);
  return [...told, ...(none.length > 0 ? [`${nothing ? '' : 'none: '}${none.join(', ')}`] : [])].join('; ');
}

const smallOf = (chart: ReportChart) => (chart.kind === 'parts' || chart.kind === 'buckets') && !sameEverywhere(chart) && !isEmpty(chart);

function MoreRow({ row, ...reader }: Reader & { row: Row }) {
  const { auditId, compared } = reader;
  const chart = row.charts[0]!.charts[0]!;
  const said = row.charts.flatMap(({ said: figures }) => figures).filter(({ value, tone }) => value && tone !== 'neutral');
  const wrong = said[0]?.tone ?? chart.bars.reduce<'fail' | 'warn' | null>((worst, { tone, value }) => (value === 0 || tone === 'neutral' || worst === 'fail' ? worst : tone), null);
  return (
    <ClosedRow
      id={`more-${row.id}`}
      title={row.title}
      answer={
        <>
          {wrong && wrong !== 'neutral' && (
            <span className="report-tone mr-1.5">
              <StatusShape status={wrong} />
            </span>
          )}
          {answerOf(row)}
        </>
      }
      {...(smallOf(chart) && { small: partsOf(auditId, chart, compared), unit: UNITS[chart.unit] })}
    >
      <Inside placed={row.charts} named={row.charts.length > 1 || row.extra !== undefined || row.title !== row.charts[0]!.title} {...reader}>
        {row.extra && <RowExtra auditId={auditId} extra={row.extra} />}
      </Inside>
    </ClosedRow>
  );
}

function Inside({ placed, named = true, children, ...reader }: Reader & { placed: readonly Placed[]; named?: boolean; children?: React.ReactNode }) {
  const wide = wideCharts(placed.map(({ charts }) => charts[0]!));
  return (
    <div className="overview-charts">
      {placed.map((one, i) => (
        <PlacedChart key={one.id} {...reader} placed={one} wide={wide[i]} inside named={named} />
      ))}
      {children}
    </div>
  );
}

/** Why a part of the section is missing */
export function Notes({ notes }: { notes: readonly string[] }) {
  if (notes.length === 0) return null;
  return (
    <ul className="overview-notes" aria-label="What is missing here">
      {notes.map((note) => (
        <li key={note} className="flex items-baseline gap-2">
          <span className="report-tone">
            <StatusShape status="not-measured" />
          </span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{note}</span>
        </li>
      ))}
    </ul>
  );
}
