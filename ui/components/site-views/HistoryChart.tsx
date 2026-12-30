/**
 * One check over a site's audits: pages it failed on and pages it warned on,
 * on the conventions of the score trend (drawn at the width it is shown at,
 * dates on the axis, a press on an audit opens it, a dashed rule where two
 * audits do not compare). Its marks are the status shapes.
 *
 * An audit without a reading has its place and no mark. An interrupted one is
 * marked with a dashed shape and no line goes through it.
 */

import { useLayoutEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { sharesMinute } from '@core/shared/shared-minute.js';
import { apart, ceiling, joined, noReading, whyApart, type Reading } from '../../lib/issue-history.js';
import { percent } from '../../lib/folder-tree.js';
import { count } from '../compare/words.js';
import { Status } from '../Status.js';

const PADDING = { top: 20, right: 12, bottom: 40, left: 46 };
/** What a date and a page count under a point take */
const LABEL_WIDTH = 64;

type Series = 'fail' | 'warn';
const COLOR: Record<Series, string> = { fail: 'var(--color-fail)', warn: 'var(--color-warn)' };

const day = (date: string) => new Date(date).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });

const of = (number: number, thing: string) => `${count(number)} ${thing}${number === 1 ? '' : 's'}`;

/** Read aloud, and shown over the point: everything the audit says about the check */
function words(reading: Reading, readings: readonly Reading[]): string {
  const { audit, affected, fail, warn, checked, share } = reading;
  const what =
    affected === null
      ? noReading(reading).toLowerCase()
      : `${of(fail ?? 0, 'fail')}, ${of(warn ?? 0, 'warning')}, ${percent(share ?? 0)} of ${of(checked!, 'page')} checked`;
  return `${new Date(audit.startedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: sharesMinute(audit.startedAt, readings.map((one) => one.audit.startedAt)) ? 'medium' : 'short' })}: ${what}${audit.partial ? `. Interrupted after ${of(audit.pages, 'page')}` : ''}`;
}

export function HistoryChart({ readings, by, height = 240 }: { readings: readonly Reading[]; by: 'pages' | 'share'; height?: number }) {
  const [frame, setFrame] = useState<SVGSVGElement | null>(null);
  const [width, setWidth] = useState(1000);
  useLayoutEffect(() => {
    if (!frame) return;
    const fit = (measured: number) => setWidth(Math.max(240, Math.round(measured)));
    fit(frame.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => entry && fit(entry.contentRect.width));
    observer.observe(frame);
    return () => observer.disconnect();
  }, [frame]);

  const value = (reading: Reading, series: Series): number | null => {
    const pages = reading[series];
    return pages === null ? null : by === 'pages' ? pages : (pages / reading.checked!) * 100;
  };
  // A check that only ever warns has no line of zero fails under it
  const series = (['fail', 'warn'] as const).filter((one) => readings.some((reading) => reading[one]));
  const drawn: readonly Series[] = series.length > 0 ? series : ['fail'];

  const most = Math.max(0, ...drawn.flatMap((one) => readings.map((reading) => value(reading, one) ?? 0)));
  const top = by === 'share' ? Math.min(100, ceiling(most)) : ceiling(most);
  const column = (width - PADDING.left - PADDING.right) / readings.length;
  const plot = height - PADDING.top - PADDING.bottom;
  const x = (index: number) => PADDING.left + (index + 0.5) * column;
  const y = (of: number) => PADDING.top + (1 - of / top) * plot;
  const floor = PADDING.top + plot;
  const tick = (of: number) => (by === 'share' ? `${of.toLocaleString('en-US', { maximumFractionDigits: 1 })}%` : of.toLocaleString('en-US', { maximumFractionDigits: 1 }));

  // As many dates as have room, the last one always
  const every = Math.max(1, Math.ceil(LABEL_WIDTH / column));
  const labelled = (index: number) => (readings.length - 1 - index) % every === 0;
  const runs = joined(readings);

  return (
    <>
      <div className="flex flex-wrap gap-x-5 gap-y-1 mb-2">
        {drawn.map((one) => (
          <Status key={one} status={one} word={one === 'fail' ? 'Pages that fail' : 'Pages with a warning'} />
        ))}
        {readings.some(({ audit }) => audit.partial) && <Status status="not-measured" word="Interrupted audit: a part of the site" />}
      </div>
      <svg ref={setFrame} viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ height }} role="group" aria-label={`${by === 'share' ? 'Share of the pages checked' : 'Pages'} with this issue, audit by audit`}>
        {[0, top / 2, top].map((of) => (
          <g key={of}>
            <line x1={PADDING.left} x2={width - PADDING.right} y1={y(of)} y2={y(of)} stroke="var(--color-border)" />
            <text x={PADDING.left - 8} y={y(of) + 4} textAnchor="end" fontSize="11" fontFamily="var(--font-mono)" fill="var(--color-text-muted)">
              {tick(of)}
            </text>
          </g>
        ))}

        {readings.map(({ audit }, index) =>
          apart(audit) ? (
            <line key={audit.auditId} data-apart="" x1={x(index) - column / 2} x2={x(index) - column / 2} y1={PADDING.top - 8} y2={floor} stroke="var(--color-text-muted)" strokeDasharray="4 3">
              <title>{whyApart(audit)}</title>
            </line>
          ) : null
        )}

        {drawn.map((one) =>
          runs
            .filter((run) => run.length > 1)
            .map((run) => (
              <polyline
                key={`${one}-${run[0]}`}
                data-line={one}
                points={run.map((index) => `${x(index)},${y(value(readings[index]!, one)!)}`).join(' ')}
                fill="none"
                stroke={COLOR[one]}
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            ))
        )}

        {readings.map((reading, index) => (
          <Link key={reading.audit.auditId} to={`/audits/${reading.audit.auditId}`} className="history-point" aria-label={words(reading, readings)}>
            {/* The whole column is the target */}
            <rect className="history-column" x={x(index) - column / 2} y={PADDING.top - 8} width={column} height={height - PADDING.top + 8} fill="transparent" />
            <title>{words(reading, readings)}</title>
            {drawn.map((one) => {
              const of = value(reading, one);
              return of === null ? null : <Mark key={one} series={one} x={x(index)} y={y(of)} partial={reading.audit.partial} />;
            })}
            {reading.affected === null && column >= 26 && (
              <text data-gap="" x={x(index)} y={PADDING.top + plot / 2} textAnchor="middle" fontSize="11" fill="var(--color-text-muted)">
                {column >= 72 ? 'no reading' : '–'}
              </text>
            )}
            {labelled(index) && (
              <>
                <text x={x(index)} y={floor + 17} textAnchor="middle" fontSize="11" fill="var(--color-text-secondary)">
                  {day(reading.audit.startedAt)}
                </text>
                <text x={x(index)} y={floor + 32} textAnchor="middle" fontSize="10" fontFamily="var(--font-mono)" fill="var(--color-text-muted)">
                  {reading.checked === null ? '–' : `of ${count(reading.checked)}`}
                </text>
              </>
            )}
          </Link>
        ))}
      </svg>
    </>
  );
}

/** The status shapes, 9px: a filled square fails, a half-filled one warns; dashed for a part of the site */
function Mark({ series, x, y, partial }: { series: Series; x: number; y: number; partial: boolean }) {
  const [left, top] = [x - 4.5, y - 4.5];
  if (partial) return <rect data-partial={series} x={left} y={top} width="9" height="9" fill="var(--color-bg-elevated)" stroke={COLOR[series]} strokeDasharray="2 1.5" />;
  return (
    <g data-mark={series}>
      <rect x={left} y={top} width="9" height="9" fill={series === 'fail' ? COLOR.fail : 'var(--color-bg-elevated)'} stroke={COLOR[series]} />
      {series === 'warn' && <rect x={left} y={y} width="9" height="4.5" fill={COLOR.warn} />}
    </g>
  );
}
