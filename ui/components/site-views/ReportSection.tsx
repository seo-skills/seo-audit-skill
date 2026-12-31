/** A section of the overview: at most three charts, the figures none of them has, and the rest in closed rows that say their answer */

import type { ReportChart, ReportSection as Section } from '../../../src/storage/audits-db/site-reports-model.js';
import { isEmpty, partsOf, sameEverywhere, sentenceOf, viewOf, lower, type Placed, type Row } from '../../lib/overview-view.js';
import { UNITS, wideCharts } from '../../lib/site-reports.js';
import { ClosedRow, ClosedRows } from '../charts/index.js';
import { StatusShape } from '../Status.js';
import { PlacedChart, type Reader } from './ReportChart.js';
import { BrokenTargets, RowExtra } from './ReportExtras.js';
import { Facts } from './ReportFigures.js';

export function ReportSection({ section, ...reader }: Reader & { section: Section }) {
  const { lead, none, rows, same, facts } = viewOf(section);
  const { auditId, compared } = reader;
  const wide = wideCharts(lead.map(({ charts }) => charts[0]!)).map((needs, i) => needs || i === 0 || lead[i]!.charts.length > 1);
  // One that would stand beside nothing takes the width
  const layout = wide.map((one, i) => one || ((i === 0 || wide[i - 1]!) && (i === wide.length - 1 || wide[i + 1]!)));
  if (section.figures.length + section.charts.length + section.notes.length === 0) return <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">This audit has nothing stored about this.</p>;
  return (
    <>
      {lead.length > 0 && (
        <div className="overview-charts" data-section={section.id}>
          {lead.map((placed, i) =>
            placed.id === 'broken-targets' ? (
              <section key={placed.id} data-chart={placed.id} className={`min-w-0 ${layout[i] ? 'report-wide' : ''}`}>
                <div className="overview-head">
                  <h2 className="text-sm leading-6 font-semibold">{placed.title}</h2>
                </div>
                <BrokenTargets auditId={auditId} scope="internal" />
              </section>
            ) : (
              <PlacedChart key={placed.id} {...reader} placed={placed} wide={layout[i]} first={i === 0} />
            )
          )}
        </div>
      )}
      {none.length > 0 && <p className="overview-none">None in this audit: {none.map((title) => lower(title)).join('; ')}.</p>}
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
              <ClosedRow id="more-same" title={same.every(({ charts }) => charts.every(isEmpty)) ? 'Nothing to tell' : 'The same everywhere'} answer={sameAnswer(same)}>
                <Inside placed={same} {...reader} />
              </ClosedRow>
            )}
          </ClosedRows>
        </section>
      )}
    </>
  );
}

/** "Protocols: HTTPS. None: loops, types of redirect" */
function sameAnswer(same: readonly Placed[]): string {
  const all = same.map(({ title, charts }) => ({ title, chart: charts[0]!, empty: charts.every(isEmpty) }));
  const none = all.filter(({ empty }) => empty).map(({ title }) => lower(title));
  const told = all.filter(({ empty }) => !empty).map(({ title, chart }) => `${title}: ${sameEverywhere(chart) ? sentenceOf(chart) : 'the same'}`);
  return [told.join('; '), none.length > 0 && `None: ${none.join('; ')}`].filter(Boolean).join('. ');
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
          {sentenceOf(chart)}
          {row.charts.flatMap(({ said: figures }) => figures).filter(({ value }) => value).filter(({ value }) => value !== chart.total).map(({ id, label, value }) => <span key={id}>; {value!.toLocaleString('en-US')} {lower(label)}</span>)}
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
