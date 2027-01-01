/**
 * What the crawl found, in two bars: how its addresses answered, and how many
 * pages can be in search results. Every part opens its pages; the Overview has
 * the rest. Under them, how the run ended and the way to crawl more.
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { SiteReportsDto } from '../../electron/shared/ipc-types.js';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { changeOf, comparedOf, countedInUrls, linkOf, unlikeHint } from '../lib/site-reports.js';
import { rowUnit, urlsWords } from '../lib/url-counts.js';
import { overviewHref } from '../lib/site-view-links.js';
import { Distribution, type ChartPart } from './charts/index.js';
import './report.css';

/** The whole of a chart that is also cut by depth, as parts of one bar */
function partsOf(reports: SiteReportsDto, id: string): { total: number; parts: ChartPart[] } | null {
  const chart = reports.sections.flatMap(({ charts }) => charts).find((one) => one.id === id);
  if (!chart) return null;
  const parts = chart.bars.map((bar): ChartPart => ({
    id: bar.id,
    label: bar.label,
    value: bar.value,
    tone: bar.tone,
    to: linkOf(reports.auditId, bar),
    ...(reports.previous && { change: changeOf(bar.value, bar.previous, bar.tone, 'pages', comparedOf(reports)) }),
  }));
  // A class that never was there says nothing
  return { total: chart.total, parts: parts.filter((part, index) => part.value !== 0 || (chart.bars[index]!.previous ?? 0) > 0) };
}

export function CrawlInBrief({ auditId, children }: { auditId: string; /** How the run ended */ children?: ReactNode }) {
  const read = useAsync(() => getReads().getSiteReports(auditId, { sections: ['pages', 'indexability'] }), [auditId]);
  const reports = read.data && countedInUrls(read.data);
  const status = reports && partsOf(reports, 'status-by-depth');
  const found = reports && partsOf(reports, 'by-depth');
  const unit = rowUnit(reports?.urls);
  return (
    <section aria-labelledby="the-crawl" className="pt-8" aria-busy={read.loading}>
      <div className="flex flex-wrap items-baseline gap-x-3 mb-3">
        <h2 id="the-crawl" className="text-xl leading-7 font-semibold tracking-[-0.01em]">The crawl</h2>
        <Link to={overviewHref(auditId)} className="report-hit report-link text-sm">
          Open the overview
        </Link>
      </div>
      {(status || found) && (
        <div className="grid gap-x-12 gap-y-5 min-[1100px]:grid-cols-2" title={read.data ? unlikeHint(comparedOf(read.data)) : undefined}>
          {status && (
            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-semibold">
                Status of {urlsWords(reports?.urls ?? { total: status.total, files: 0 })}
              </h3>
              <Distribution label={`${unit[1] === 'URLs' ? 'URLs' : 'Pages'} by status`} height={24} unit={unit} total={status.total} parts={status.parts} />
            </div>
          )}
          {found && (
            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-semibold">Can be in search results</h3>
              <Distribution label="Pages by whether they can be indexed" height={24} unit={unit} total={found.total} parts={found.parts} />
            </div>
          )}
        </div>
      )}
      {read.data?.notice && !status && !found && <p className="text-[13px] text-[var(--color-text-secondary)]">{read.data.notice}</p>}
      {children && <p className="mt-3 text-[13px] text-[var(--color-text-secondary)] max-w-[90ch]">{children}</p>}
    </section>
  );
}
