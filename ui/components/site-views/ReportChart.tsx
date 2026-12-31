/**
 * A chart of the overview. It is a table with a bar in each row, so its
 * numbers are always written, and a keyboard or a screen reader has the same
 * chart as everybody else. A row leads to the list it was counted from.
 */

import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ReportBar, ReportChart as Chart, ReportTone } from '../../../src/storage/audits-db/site-reports-model.js';
import { amount, changeOf, counted, fillsOf, isAddress, isShare, lengthOf, linkOf, shareOf } from '../../lib/site-reports.js';
import { percent } from '../../lib/folder-tree.js';
import { readableUrl } from '../../lib/url-display.js';
import { count } from '../compare/words.js';
import { UrlList, UrlText } from '../UrlText.js';
import { ChangeText, ToneShape } from './ReportFigures.js';

const COLOR: Record<ReportTone, string> = { neutral: 'var(--color-border-control)', warn: 'var(--color-warn)', fail: 'var(--color-fail)' };
const fill = (tone: ReportTone) => ({ '--bar': COLOR[tone] }) as CSSProperties;

const UNIT_HEAD: Record<Chart['unit'], string> = { pages: 'Pages', links: 'Links', files: 'Files', groups: 'Groups', crawlers: 'Crawlers', bytes: 'Size' };

export function ReportChart({ auditId, chart, compared, wide = false, onMore }: { auditId: string; chart: Chart; compared: boolean; wide?: boolean; /** Reads a longer ranking; left out when there is none longer */ onMore?: () => void }) {
  const title = `chart-${chart.id}`;
  const empty = chart.bars.every(({ value }) => value === 0);
  return (
    <section data-chart={chart.id} aria-labelledby={title} className={`min-w-0 ${wide ? 'report-wide' : ''}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 id={title} className="text-sm font-semibold">
          {chart.title}
        </h3>
        {chart.kind !== 'ranking' && <span className="figure text-xs text-[var(--color-text-muted)]">{chart.kind === 'coverage' ? `of ${counted(chart.total, chart.unit)}` : counted(chart.total, chart.unit)}</span>}
      </div>
      {chart.hint && <p className="text-[13px] leading-[18px] text-[var(--color-text-secondary)] max-w-[80ch]">{chart.hint}</p>}
      <div className="h-2" />
      {empty ? (
        <p className="tbl p-3 text-[13px] text-[var(--color-text-secondary)]">None in this audit.</p>
      ) : chart.rows?.length ? (
        <StackTable auditId={auditId} chart={chart} compared={compared} title={title} />
      ) : (
        <BarTable auditId={auditId} chart={chart} compared={compared} title={title} />
      )}
      {!empty && (chart.more ?? 0) > 0 && (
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
    </section>
  );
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

function BarTable({ auditId, chart, compared, title }: { auditId: string; chart: Chart; compared: boolean; title: string }) {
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
          const change = changeOf(bar.value, bar.previous, bar.tone, chart.unit);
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
function StackTable({ auditId, chart, compared, title }: { auditId: string; chart: Chart; compared: boolean; title: string }) {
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
              const change = compared ? changeOf(bar.value, bar.previous, bar.tone) : null;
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
