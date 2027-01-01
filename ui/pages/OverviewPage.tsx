/**
 * A crawl in numbers and distributions: all its sections at a glance, then one
 * subject at a time, its pages, their indexability, links, redirects and so
 * on. Every number leads to the list it was counted from. The sections are in
 * the audit's menu. The section, the audit compared with and the length of the
 * rankings are in the address.
 */

import { Link, useParams } from 'react-router-dom';
import { REPORT_SECTIONS } from '../../src/storage/audits-db/site-reports-model.js';
import type { SiteReportsDto } from '../../electron/shared/ipc-types.js';
import { getReads } from '../lib/api-client.js';
import { formatDate } from '../lib/format.js';
import { useAsync } from '../lib/hooks.js';
import { STAY } from '../lib/navigation.js';
import { overviewHref } from '../lib/site-view-links.js';
import { GLANCE, LONG_RANKING, comparedOf, countedInUrls, overviewAddress, type OverviewPart } from '../lib/site-reports.js';
import { urlsWords } from '../lib/url-counts.js';
import { useAddress } from '../lib/useAddress.js';
import { ExportCsv } from '../components/ExportCsv.js';
import { AuditScreen, Notice, ReadProblem, useAuditHead } from '../components/site-views/AuditScreen.js';
import { Glance, useGlance, type Sections } from '../components/site-views/Glance.js';
import { ReportSection } from '../components/site-views/ReportSection.js';

const SECTION = 'report-section';

export function OverviewPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useAddress();
  const { section, against, long, query } = overviewAddress(params);
  const head = useAuditHead(id);
  const all = section === GLANCE;
  const glance = useGlance(id, against, all);
  // With what it answers, so that one section is never shown under the name of another
  const asked = `${id} ${section} ${against}`;
  const one = useAsync(async () => {
    const found = all ? null : await getReads().getSiteReports(id, query);
    return { asked, reports: found && countedInUrls(found) };
  }, [asked, query.top]);
  const read = all ? glance : one;
  const answer = all ? glance.answer : one.data?.asked === asked ? one.data.reports : undefined;
  const name = all ? 'the overview' : REPORT_SECTIONS[section];

  return (
    <AuditScreen
      auditId={id}
      view="overview"
      title={all ? 'Overview' : name}
      head={head}
      action={<ExportCsv label={all ? 'Export CSV of every section' : `Export CSV of ${name}`} disabled={!answer} save={(delimiter) => getReads().exportSiteReports(id, query, delimiter)} />}
    >
      <div id={SECTION} className="min-w-0 flow-root" aria-busy={read.loading}>
        {read.error && !read.loading ? (
          <ReadProblem action={against ? 'Compare with the crawl before it' : 'Try again'} onAction={against ? () => setParams({ against: null }) : read.reload}>
            The overview could not be read: {read.error}
          </ReadProblem>
        ) : answer === undefined ? (
          <p className="late tbl p-4 text-[13px] text-[var(--color-text-secondary)]">Reading {all ? name : name.toLowerCase()}…</p>
        ) : answer === null ? (
          <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">There is no overview of this audit.</p>
        ) : (
          <Overview reports={answer} section={section} against={against} glance={glance.sections} onMore={long ? undefined : () => setParams({ top: String(LONG_RANKING) })} />
        )}
      </div>
    </AuditScreen>
  );
}

export function Overview({ reports, section, against, glance = {}, onMore }: { reports: SiteReportsDto; section: OverviewPart; /** The audit the address asks to compare with, or `none` */ against: string | null; /** At a glance: the sections that have come */ glance?: Sections; onMore?: () => void }) {
  const compared = comparedOf(reports);
  const found = reports.sections.find(({ id }) => id === section);
  return (
    <>
      <p className="-mt-3 mb-4 text-[13px] leading-6 text-[var(--color-text-secondary)]">
        {section === 'pages' && reports.urls && reports.urls.files > 0 && <>{urlsWords(reports.urls)}. </>}
        <Compared reports={reports} section={section} against={against} />
      </p>
      {reports.notice && <Notice>{reports.notice}</Notice>}
      {section === GLANCE ? (
        <Glance auditId={reports.auditId} against={against} compared={compared} sections={glance} urls={reports.urls} />
      ) : (
        <ReportSection key={section} auditId={reports.auditId} section={found ?? { id: section, title: REPORT_SECTIONS[section], figures: [], charts: [], notes: [] }} compared={compared} onMore={onMore} />
      )}
    </>
  );
}

function Compared({ reports: { auditId, domain, startedAt, previous, notCompared }, section, against }: Pick<Parameters<typeof Overview>[0], 'reports' | 'section' | 'against'>) {
  const link = 'inline-block underline underline-offset-[3px] hover:text-[var(--color-text)]';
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
