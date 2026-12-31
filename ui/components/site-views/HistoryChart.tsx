/**
 * One check over a site's audits: a column an audit, the pages it failed on
 * and the pages it warned on each on their own. An audit without a reading has
 * a dashed box, and an interrupted one says that it is a part of the site. A
 * press on a column opens its audit.
 */

import { useLayoutEffect, useRef } from 'react';
import type { Reading } from '../../lib/issue-history.js';
import { Columns, PAGES, type ChartUnit } from '../charts/index.js';
import { Status } from '../Status.js';
import './lists.css';

type Series = 'fail' | 'warn';
const SHARE: ChartUnit = ['% of the pages checked', '% of the pages checked'];
const TITLES: Record<Series, Record<'pages' | 'share', string>> = {
  fail: { pages: 'Pages that fail', share: 'Share of the pages checked that fail' },
  warn: { pages: 'Pages with a warning', share: 'Share of the pages checked with a warning' },
};

const day = (date: string) => new Date(date).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });

/** With one decimal, so that a page of many is not 0% */
const shareOf = (pages: number, checked: number | null): number | null => (checked ? Math.max(pages > 0 ? 0.1 : 0, Math.round((pages / checked) * 1000) / 10) : null);

export function HistoryChart({ readings, by }: { readings: readonly Reading[]; by: 'pages' | 'share' }) {
  // A check that only ever warns has no row of zero fails over it
  const series = (['fail', 'warn'] as const).filter((one) => readings.some((reading) => reading[one]));
  return (
    <>
      <div className="history-columns" data-several={series.length > 1 || undefined}>
        {(series.length > 0 ? series : (['fail'] as const)).map((one) => (
          <Drawn key={one} series={one} readings={readings} by={by} />
        ))}
      </div>
      {readings.some(({ audit }) => audit.partial) && (
        <p className="history-part mt-2">
          <Status status="not-measured" word="“part”: an interrupted audit, which read a part of the site" />
        </p>
      )}
    </>
  );
}

function Drawn({ series, readings, by }: { series: Series; readings: readonly Reading[]; by: 'pages' | 'share' }) {
  const box = useRef<HTMLDivElement>(null);
  const title = TITLES[series][by];
  // Of more audits than have room, the last ones are what is asked about
  useLayoutEffect(() => {
    const list = box.current?.querySelector('.chart-columns');
    if (list) list.scrollLeft = list.scrollWidth;
  }, [readings.length]);
  return (
    <div ref={box} data-series={series} className="min-w-0">
      <p className="mb-1">
        <Status status={series} word={title} />
      </p>
      <Columns
        label={`${title}, audit by audit`}
        unit={by === 'share' ? SHARE : PAGES}
        tone={series}
        height={120}
        columns={readings.map(({ audit, checked, ...reading }) => ({
          id: audit.auditId,
          label: `${day(audit.startedAt)}${audit.partial ? ' part' : ''}`,
          value: reading[series] === null || by === 'pages' ? reading[series] : shareOf(reading[series], checked),
          to: `/audits/${audit.auditId}`,
        }))}
      />
    </div>
  );
}
