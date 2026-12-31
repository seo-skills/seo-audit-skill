/**
 * A chart of the overview in its place: a heading with the figures that belong
 * to it, the drawing, and the same chart as a table on request. The table has
 * every number the engine gave, also the ones that are 0. Every number leads to
 * the list it was counted from.
 */

import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ReportBar, ReportChart as Chart, ReportTone } from '../../../src/storage/audits-db/site-reports-model.js';
import { UNITS, amount, changeOf, counted, fillsOf, isAddress, isShare, lengthOf, linkOf, shareOf, unlikeHint, type Compared } from '../../lib/site-reports.js';
import { apart, partsOf, sameEverywhere, sameSentence, type Placed } from '../../lib/overview-view.js';
import { percent } from '../../lib/folder-tree.js';
import { readableUrl } from '../../lib/url-display.js';
import { useEntryState } from '../../lib/useEntryState.js';
import { Bars, Distribution, Nothing, StackedRows, type BarPart } from '../charts/index.js';
import { count } from '../compare/words.js';
import { UrlList, UrlText } from '../UrlText.js';
import { ChangeText, Figure, ToneShape } from './ReportFigures.js';
import './overview.css';

const COLOR: Record<ReportTone, string> = { neutral: 'var(--color-border-control)', warn: 'var(--color-warn)', fail: 'var(--color-fail)' };
const fill = (tone: ReportTone) => ({ '--bar': COLOR[tone] }) as CSSProperties;

const UNIT_HEAD: Record<Chart['unit'], string> = { pages: 'Pages', urls: 'URLs', links: 'Links', files: 'Files', groups: 'Groups', crawlers: 'Crawlers', codes: 'Codes', bytes: 'Size' };

const SHORT_HINT = 60;

export interface Reader {
  auditId: string;
  /** There is an audit before to differ from */
  compared: Compared;
  /** Reads longer rankings; left out when there are none longer */
  onMore?: () => void;
}

export function PlacedChart({ auditId, compared, onMore, placed, wide = false, first = false, inside = false, named = true }: Reader & { placed: Placed; wide?: boolean; /** The section's first: the parts of a whole are one large bar */ first?: boolean; /** In a closed row, which is a heading itself */ inside?: boolean; /** Without its title on the screen: the row over it says it */ named?: boolean }) {
  const { id, charts, said, hints } = placed;
  const [table, setTable] = useEntryState(`table-${id}`, false);
  const title = `chart-${id}`;
  const Heading = inside ? 'h4' : 'h2';
  // Beside its chart a hint is a few words; the table has all of them
  const hint = table ? [charts[0]!.hint, ...hints].filter(Boolean).join(' ') : placed.hint && placed.hint.length <= SHORT_HINT && said.length === 0 ? placed.hint : null;
  const drawable = charts.some((chart) => chart.bars.some(({ value, previous }) => value > 0 || previous));
  const judged = charts.some((chart) => chart.bars.some(({ tone, previous }) => tone !== 'neutral' && previous !== null));
  return (
    <section data-chart={id} aria-labelledby={title} title={judged ? unlikeHint(compared) : undefined} className={`min-w-0 ${wide ? 'report-wide' : ''}`}>
      <div className="overview-head">
        <Heading id={title} className={named ? 'text-sm leading-6 font-semibold' : 'sr-only'}>
          {placed.title}
        </Heading>
        {said.map((figure) => (
          <Figure key={figure.id} auditId={auditId} figure={figure} compared={compared} />
        ))}
        {hint && <p className="overview-hint">{hint}</p>}
        {drawable && (
          <button type="button" className="overview-toggle" onClick={() => setTable(!table)}>
            Show as a {table ? 'chart' : 'table'}
            <span className="sr-only">: {placed.title}</span>
          </button>
        )}
      </div>
      {charts.length > 1
        ? charts.map((chart) => (
            <div key={chart.id} data-part-of={chart.id} className={table ? 'mt-4' : 'overview-part'}>
              <h3 id={`chart-${chart.id}`} className="text-[13px] leading-6">{chart.title}</h3>
              <Body auditId={auditId} compared={compared} chart={chart} table={table} title={`chart-${chart.id}`} whole wide height={14} />
            </div>
          ))
        : <Body auditId={auditId} compared={compared} onMore={onMore} chart={charts[0]!} table={table} title={title} whole={first && charts[0]!.kind === 'parts'} wide={wide} height={28} />}
    </section>
  );
}

function Body({ auditId, compared, onMore, chart, table, title, whole, wide, height }: Reader & { chart: Chart; table: boolean; title: string; whole: boolean; wide: boolean; height: number }) {
  const { drawn, rest } = apart(chart);
  const same = sameEverywhere(chart);
  return (
    <>
      {table ? (
        <ReportTable auditId={auditId} chart={chart} compared={compared} title={title} />
      ) : same ? (
        <Same auditId={auditId} chart={chart} />
      ) : drawn.length > 0 ? (
        <Drawing auditId={auditId} compared={compared} chart={{ ...chart, bars: drawn }} whole={whole} wide={wide} height={height} />
      ) : null}
      {!table && !same && rest.length > 0 && <Rest chart={chart} drawn={drawn.length} rest={rest.length} />}
      {(chart.more ?? 0) > 0 && (
        <p className="mt-2 text-[13px] text-[var(--color-text-secondary)]">
          <span className="figure">{count(chart.more!)}</span> more {chart.more === 1 ? 'is' : 'are'} not shown.{' '}
          {onMore && (
            <button type="button" className="min-h-6 underline underline-offset-[3px]" onClick={onMore}>
              Show more
              <span className="sr-only"> of {chart.title}</span>
            </button>
          )}
        </p>
      )}
    </>
  );
}

/** What the bars that are left out have in common */
function Rest({ chart, drawn, rest }: { chart: Chart; drawn: number; rest: number }) {
  const problems = chart.bars.some(({ tone }) => tone !== 'neutral');
  return (
    <p className="mt-2 text-[13px] leading-5 text-[var(--color-text-secondary)]">
      {drawn > 0 ? 'The other ' : 'All '}
      <span className="figure">{rest}</span>: {problems ? `no ${UNITS[chart.unit][0]}.` : `100% of the ${UNITS[chart.unit][1]}.`}
    </p>
  );
}

/** One part is all of it: a sentence says more than a full bar */
function Same({ auditId, chart }: { auditId: string; chart: Chart }) {
  const { of, says, bar } = sameSentence(chart);
  const to = bar && linkOf(auditId, bar);
  const number = bar && (
    <>
      <span className="figure">{count(chart.total)}</span> {of}
    </>
  );
  return (
    <p className="overview-same">
      {bar && <ToneShape tone={bar.tone} value={bar.value} />}
      {bar ? 'All ' : of}
      {to ? (
        <Link to={to} className="overview-link">
          {number}
        </Link>
      ) : (
        number
      )}
      : {says}.
    </p>
  );
}

const NAME = { letter: 7.2, shape: 18, least: 72, address: 250, most: 440 };
/** As wide as the longest name, within limits */
const nameWidth = (labels: readonly string[], most: number) => Math.round(Math.min(most, Math.max(NAME.least, ...labels.map((label) => label.length * NAME.letter + NAME.shape))));

const KB = 1024;
/** The parts write whole numbers: a size is in KB there, with its change as the table has it */
const inKb = (value: number) => (value > 0 ? Math.max(1, Math.round(value / KB)) : 0);

function Drawing({ auditId, chart, compared, whole, wide, height }: Reader & { chart: Chart; whole: boolean; wide: boolean; height: number }) {
  const unit = chart.unit === 'bytes' ? (['KB', 'KB'] as const) : UNITS[chart.unit];
  const parts = partsOf(auditId, chart, compared);
  // What is not there and was not there is in the table
  const some = parts.filter(({ value }, i) => value > 0 || (compared && chart.bars[i]!.previous));
  if (chart.rows?.length) {
    const rows = chart.rows.filter(({ total }) => total > 0);
    const ids = new Set(some.map(({ id }) => id));
    if (rows.length === 0) return <Nothing />;
    return (
      <StackedRows
        label={chart.title}
        unit={unit}
        parts={some}
        nameWidth={nameWidth(rows.map(({ label }) => label), NAME.address)}
        rows={rows.map((row) => ({ id: row.id, label: row.label, parts: row.bars.filter(({ id }) => ids.has(id)).map((bar) => ({ id: bar.id, value: bar.value, to: linkOf(auditId, bar) })) }))}
      />
    );
  }
  if (whole) return <Distribution label={chart.title} unit={unit} parts={some} total={chart.total} height={height} />;

  const addresses = parts.filter(({ label }) => isAddress(label)).map(({ label }) => label);
  const hosts = new Set(addresses.map((url) => new URL(url).host));
  // A problem's bar is how many pages have it, not how many are without
  const problems = chart.bars.some(({ tone }) => tone !== 'neutral');
  const kind = chart.kind === 'ranking' ? 'ranking' : chart.kind === 'coverage' && !problems ? 'coverage' : 'ranges';
  const shown = chart.kind === 'parts' ? some : parts;
  const bars = shown.map((part): BarPart => ({
    ...part,
    ...(chart.unit === 'bytes' && { value: inKb(part.value) }),
    ...(isAddress(part.label) && { name: <UrlText url={part.label} /> }),
  }));
  const most = wide ? NAME.most : NAME.address;
  const drawn = <Bars label={chart.title} kind={kind} unit={unit} parts={bars} total={chart.total} nameWidth={addresses.length > 0 ? most : nameWidth(shown.map(({ label }) => label), most)} />;
  return addresses.length > 0 ? (
    <UrlList urls={addresses} withHost={hosts.size > 1}>
      {drawn}
    </UrlList>
  ) : (
    drawn
  );
}

/** Every number of a chart, for whoever reads tables or wants the ones that are 0 */
export function ReportTable({ auditId, chart, compared, title }: { auditId: string; chart: Chart; compared: Compared; /** The id of its heading */ title: string }) {
  return chart.rows?.length ? <StackTable auditId={auditId} chart={chart} compared={compared} title={title} /> : <BarTable auditId={auditId} chart={chart} compared={compared} title={title} />;
}

/** A row's name; as a link, all of its row is the target */
function Name({ to, bar, children }: { to: string | null; bar: ReportBar; children: ReactNode }) {
  const name = (
    <>
      <ToneShape tone={bar.tone} value={bar.value} />
      {children}
    </>
  );
  return to ? (
    <Link to={to} className="row-link-target report-name">
      {name}
    </Link>
  ) : (
    <span className="report-name">{name}</span>
  );
}

function BarTable({ auditId, chart, compared, title }: { auditId: string; chart: Chart; compared: Compared; title: string }) {
  const shares = chart.kind !== 'ranking' && chart.total > 0;
  const changes = compared && chart.bars.some(({ previous }) => previous !== null);
  const addresses = chart.bars.filter(({ label }) => isAddress(label)).map(({ label }) => label);
  const hosts = new Set(addresses.map((url) => new URL(url).host));
  const table = (
    <table className="tbl report-bars" aria-labelledby={title}>
      <colgroup>
        <col />
        <col className="w-[76px]" />
        {shares && <col className="w-[54px]" />}
        {changes && <col className="w-[78px]" />}
      </colgroup>
      <thead>
        <tr>
          <th scope="col">
            <span className="sr-only">Name</span>
          </th>
          <th scope="col" className="num">
            {UNIT_HEAD[chart.unit]}
          </th>
          {shares && (
            <th scope="col" className="num">
              Share
            </th>
          )}
          {changes && (
            <th scope="col" className="num">
              Change
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {chart.bars.map((bar) => {
          const to = linkOf(auditId, bar);
          const change = changeOf(bar.value, bar.previous, bar.tone, chart.unit, compared);
          return (
            <tr key={bar.id} data-bar={bar.id} className={to ? 'row-link' : undefined}>
              <th scope="row">
                <Name to={to} bar={bar}>
                  <span className="min-w-0 flex-1">{isAddress(bar.label) ? <UrlText url={bar.label} /> : bar.label}</span>
                </Name>
                <span aria-hidden="true" className={`report-track ${isShare(chart) ? 'is-whole' : ''}`}>
                  {bar.value > 0 && <span className="report-fill" style={{ ...fill(bar.tone), width: `${lengthOf(chart, bar) * 100}%` }} />}
                </span>
              </th>
              <td className="num figure">{amount(bar.value, chart.unit)}</td>
              {shares && <td className="num figure text-[var(--color-text-secondary)]">{percent(shareOf(chart, bar))}</td>}
              {changes && <td className="num">{change ? <ChangeText change={change} /> : <Unknown />}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
  return addresses.length > 0 ? (
    <UrlList urls={addresses} withHost={hosts.size > 1}>
      {table}
    </UrlList>
  ) : (
    table
  );
}

const Unknown = () => (
  <span className="text-[var(--color-text-muted)]">
    <span aria-hidden="true">–</span>
    <span className="sr-only">not known before</span>
  </span>
);

/** The same parts for each value of a second subject: a bar as long as the row's share of the longest, its parts beside it as columns */
function StackTable({ auditId, chart, compared, title }: { auditId: string; chart: Chart; compared: Compared; title: string }) {
  const fills = fillsOf(chart.bars);
  const rows = chart.rows!;
  const longest = Math.max(...rows.map(({ total }) => total));
  const part = (bar: ReportBar) => {
    const { tone, pattern } = fills.get(bar.id) ?? { tone: bar.tone, pattern: 0 };
    return { 'data-pattern': pattern, style: fill(tone) };
  };
  return (
    // A box that scrolls has to be reachable with the keyboard
    <div className="report-scroll" role="region" aria-labelledby={title} tabIndex={0}>
      <table className="tbl report-stack" aria-labelledby={title}>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Group</span>
            </th>
            <th scope="col" className="report-stack-bar">
              <span className="sr-only">Drawn</span>
            </th>
            <th scope="col" className="num">
              {UNIT_HEAD[chart.unit]}
            </th>
            {chart.bars.map((bar) => (
              <th key={bar.id} scope="col" className="num">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="report-swatch report-fill" {...part(bar)} />
                  {bar.label}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const of = new Map(row.bars.map((bar) => [bar.id, bar]));
            return (
              <tr key={row.id} data-row={row.id}>
                <th scope="row">{row.label}</th>
                <td aria-hidden="true" className="report-stack-bar">
                  <span className="flex gap-[2px]" style={{ width: `${longest > 0 ? (row.total / longest) * 100 : 0}%` }}>
                    {row.bars
                      .filter(({ value }) => value > 0)
                      .map((bar) => {
                        const { style, ...rest } = part(bar);
                        return <span key={bar.id} className="report-fill" title={`${bar.label}: ${counted(bar.value, chart.unit)}`} {...rest} style={{ ...style, flex: `${bar.value} 1 0` }} />;
                      })}
                  </span>
                </td>
                <td className="num figure">{count(row.total)}</td>
                {chart.bars.map(({ id }) => (
                  <td key={id} className="num figure">
                    <Cell auditId={auditId} bar={of.get(id)} of={row.label} />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr data-row="all">
            <th scope="row">All</th>
            <td aria-hidden="true" className="report-stack-bar" />
            <td className="num figure">{count(chart.total)}</td>
            {chart.bars.map((bar) => {
              const change = compared ? changeOf(bar.value, bar.previous, bar.tone, 'pages', compared) : null;
              return (
                <td key={bar.id} className="num figure">
                  <Cell auditId={auditId} bar={bar} of="All" />
                  <span className="block text-xs text-[var(--color-text-secondary)]">{chart.total > 0 && percent(bar.value / chart.total)}</span>
                  {change && (
                    <span className="block text-xs">
                      <ChangeText change={change} />
                    </span>
                  )}
                </td>
              );
            })}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function Cell({ auditId, bar, of }: { auditId: string; bar: ReportBar | undefined; /** The row it is in */ of: string }) {
  if (!bar) return <span className="text-[var(--color-text-muted)]">–</span>;
  const to = linkOf(auditId, bar);
  if (!to) return <span className={bar.value === 0 ? 'text-[var(--color-text-muted)]' : undefined}>{count(bar.value)}</span>;
  return (
    <Link to={to} aria-label={`${count(bar.value)}, ${bar.label}, ${readableUrl(of)}`} className="report-cell">
      {count(bar.value)}
    </Link>
  );
}
