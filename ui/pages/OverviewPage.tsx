/**
 * A crawl in numbers and distributions, one subject at a time: its pages,
 * their indexability, links, redirects and so on. Every number leads to the
 * list it was counted from. The section, the audit compared with and the
 * length of the rankings are in the address.
 */

import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { REPORT_SECTIONS, type ReportSection, type ReportSectionId } from '../../src/storage/audits-db/site-reports-model.js';
import type { SiteReportsDto } from '../../electron/shared/ipc-types.js';
import { getReads } from '../lib/api-client.js';
import { formatDate } from '../lib/format.js';
import { useAsync } from '../lib/hooks.js';
import { STAY } from '../lib/navigation.js';
import { overviewHref } from '../lib/site-view-links.js';
import { LONG_RANKING, SECTION_IDS, overviewAddress, wideCharts } from '../lib/site-reports.js';
import { useAddress } from '../lib/useAddress.js';
import { ExportCsv } from '../components/ExportCsv.js';
import { AuditScreen, Notice, ReadProblem, useAuditHead } from '../components/site-views/AuditScreen.js';
import { ReportChart } from '../components/site-views/ReportChart.js';
import { ReportFigures } from '../components/site-views/ReportFigures.js';
import { StatusShape } from '../components/Status.js';

const SECTION = 'report-section';

export function OverviewPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useAddress();
  const { section, against, long, query } = overviewAddress(params);
  const head = useAuditHead(id);
  // With what it answers, so that one section is never shown under the name of another
  const asked = `${id} ${section} ${against}`;
  const read = useAsync(async () => ({ asked, reports: await getReads().getSiteReports(id, query) }), [asked, query.top]);
  const answer = read.data?.asked === asked ? read.data.reports : undefined;
  const top = useRef<HTMLDivElement>(null);

  return (
    <AuditScreen
      auditId={id}
      view="overview"
      title="Overview"
      head={head}
      action={<ExportCsv label={`Export CSV of ${REPORT_SECTIONS[section]}`} disabled={!answer} save={(delimiter) => getReads().exportSiteReports(id, query, delimiter)} />}
    >
      <div ref={top} className="report-layout">
        <SectionNav
          auditId={id}
          current={section}
          against={against}
          onPick={() => {
            // From far down a long section, the next one starts at its own top
            if (top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ behavior: 'instant', block: 'start' });
          }}
        />
        <div id={SECTION} className="min-w-0" aria-busy={read.loading}>
          {read.error && !read.loading ? (
            <ReadProblem action={against ? 'Compare with the crawl before it' : 'Try again'} onAction={against ? () => setParams({ against: null }) : read.reload}>
              The overview could not be read: {read.error}
            </ReadProblem>
          ) : answer === undefined ? (
            <p className="late tbl p-4 text-[13px] text-[var(--color-text-secondary)]">Reading {REPORT_SECTIONS[section].toLowerCase()}…</p>
          ) : answer === null ? (
            <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">There is no overview of this audit.</p>
          ) : (
            <Overview reports={answer} section={section} against={against} onMore={long ? undefined : () => setParams({ top: String(LONG_RANKING) })} />
          )}
        </div>
      </div>
    </AuditScreen>
  );
}

export function SectionNav({ auditId, current, against, onPick }: { auditId: string; current: ReportSectionId; against: string | null; onPick?: () => void }) {
  const nav = useRef<HTMLElement>(null);
  // On a phone they run sideways, and the one shown can be out of sight
  useEffect(() => {
    const here = nav.current?.querySelector<HTMLElement>('[aria-current]');
    if (here && current && nav.current!.scrollWidth > nav.current!.clientWidth) nav.current!.scrollLeft = here.offsetLeft - (nav.current!.clientWidth - here.offsetWidth) / 2;
  }, [current]);
  return (
    <nav ref={nav} aria-label="Sections of the overview" className="report-nav">
      {SECTION_IDS.map((id) => (
        <Link key={id} to={overviewHref(auditId, { section: id, against: against ?? undefined })} state={STAY} preventScrollReset aria-current={id === current ? 'page' : undefined} className="panel-tab" onClick={onPick}>
          {REPORT_SECTIONS[id]}
        </Link>
      ))}
    </nav>
  );
}

export function Overview({ reports, section, against, onMore }: { reports: SiteReportsDto; section: ReportSectionId; /** The audit the address asks to compare with, or `none` */ against: string | null; onMore?: () => void }) {
  const found = reports.sections.find(({ id }) => id === section);
  return (
    <>
      <h2 className="text-xl leading-7 font-semibold tracking-[-0.01em]">{found?.title ?? REPORT_SECTIONS[section]}</h2>
      <p className="mt-1 mb-4 text-[13px] text-[var(--color-text-secondary)]">
        <Compared reports={reports} section={section} against={against} />
      </p>
      {reports.notice && <Notice>{reports.notice}</Notice>}
      <SectionBody auditId={reports.auditId} section={found} compared={reports.previous !== null} onMore={onMore} />
    </>
  );
}

function Compared({ reports: { auditId, domain, startedAt, previous, notCompared }, section, against }: Pick<Parameters<typeof Overview>[0], 'reports' | 'section' | 'against'>) {
  const link = 'underline underline-offset-[3px] hover:text-[var(--color-text)]';
  const back = against && (
    <Link to={overviewHref(auditId, { section })} state={STAY} className={link}>
      Compare with the crawl before it
    </Link>
  );
  if (!previous) return <>{notCompared} {back}</>;
  return (
    <>
      Changes are since {formatDate(previous.startedAt, [startedAt])}, audit <span className="figure">{previous.auditId}</span>
      {previous.domain !== domain && <> of {previous.domain}</>}.{' '}
      {back || (
        <Link to={`/compare/${auditId}/${previous.auditId}`} className={link}>
          Compare the two audits
        </Link>
      )}
    </>
  );
}

function SectionBody({ auditId, section, compared, onMore }: { auditId: string; section: ReportSection | undefined; compared: boolean; onMore?: () => void }) {
  const { figures = [], charts = [], notes = [] } = section ?? {};
  const wide = wideCharts(charts);
  return (
    <>
      {figures.length > 0 && <ReportFigures auditId={auditId} figures={figures} compared={compared} />}
      {notes.length > 0 && (
        <ul className="mt-3 space-y-1 text-[13px] leading-[18px] text-[var(--color-text-secondary)] max-w-[80ch]" aria-label="What is missing here">
          {notes.map((note) => (
            <li key={note} className="flex items-baseline gap-2">
              <span className="report-tone">
                <StatusShape status="not-measured" />
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{note}</span>
            </li>
          ))}
        </ul>
      )}
      {charts.length > 0 && (
        <div className="report-charts">
          {charts.map((chart, i) => (
            <ReportChart key={chart.id} auditId={auditId} chart={chart} compared={compared} wide={wide[i]} onMore={onMore} />
          ))}
        </div>
      )}
      {figures.length + charts.length + notes.length === 0 && <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">This audit has nothing stored about this.</p>}
    </>
  );
}
