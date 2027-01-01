/**
 * The overview at a glance: a row for each section with what it counted, one
 * bar of all of it, and the worst number a check found in it. The sections are
 * read one after another and each row is filled as its answer comes, so a large
 * crawl shows its first rows at once.
 */

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SiteReportsDto } from '../../../electron/shared/ipc-types.js';
import { REPORT_SECTIONS, type ReportSection, type ReportSectionId, type SiteReportQuery } from '../../../src/storage/audits-db/site-reports-model.js';
import { getReads } from '../../lib/api-client.js';
import { glanceOf, isEmpty, named, partsOf, viewOf } from '../../lib/overview-view.js';
import { SECTION_IDS, UNITS, changeOf, countedInUrls, linkOf, type Compared } from '../../lib/site-reports.js';
import { urlsWords, type UrlCounts } from '../../lib/url-counts.js';
import { overviewHref } from '../../lib/site-view-links.js';
import { Distribution } from '../charts/index.js';
import { count } from '../compare/words.js';
import { PlacedChart } from './ReportChart.js';
import { ChangeText, ToneShape } from './ReportFigures.js';
import './overview.css';

/** A section that came: its numbers, or null when it could not be read */
export type Sections = Partial<Record<ReportSectionId, ReportSection | null>>;

export interface GlanceState {
  /** The answer without its sections; null when there is no overview, undefined while the first is read */
  answer: SiteReportsDto | null | undefined;
  sections: Sections;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

const STARTED = { answer: undefined, sections: {}, error: null, loading: true };

/** Reads every section, one at a time; nothing while `on` is false */
export function useGlance(auditId: string, against: string | null, on: boolean): GlanceState {
  const [state, setState] = useState<Omit<GlanceState, 'reload'> & { asked: string }>({ ...STARTED, asked: '' });
  const [turn, setTurn] = useState(0);
  const asked = `${auditId} ${against} ${turn}`;
  useEffect(() => {
    if (!on) return;
    let left = false;
    setState({ ...STARTED, asked });
    void (async () => {
      for (const id of SECTION_IDS) {
        const query: SiteReportQuery = { sections: [id], ...(against && { against: against === 'none' ? null : against }) };
        try {
          const found = await getReads().getSiteReports(auditId, query);
          const answer = found && countedInUrls(found);
          if (left) return;
          if (!answer) return setState({ ...STARTED, asked, answer: null, loading: false });
          setState((old) => ({ ...old, answer: old.answer ?? answer, sections: { ...old.sections, [id]: answer.sections.find((one) => one.id === id) ?? null } }));
        } catch (cause) {
          if (left) return;
          // The first says that nothing can be read; a later one is missing from its own row
          if (id === SECTION_IDS[0]) return setState({ ...STARTED, asked, error: cause instanceof Error && cause.message ? cause.message : 'Something went wrong.', loading: false });
          setState((old) => ({ ...old, sections: { ...old.sections, [id]: null } }));
        }
      }
      if (!left) setState((old) => ({ ...old, loading: false }));
    })();
    return () => {
      left = true;
    };
  }, [auditId, against, asked, on]);
  const reload = useCallback(() => setTurn((old) => old + 1), []);
  // Never the rows of one audit under the name of another
  return state.asked === asked ? { ...state, reload } : { ...STARTED, reload };
}

export function Glance({ auditId, against, compared, sections, urls }: { auditId: string; /** What the crawl asked for */ urls?: UrlCounts | null; /** Kept by the links to the sections */ against: string | null; compared: Compared; sections: Sections }) {
  const depth = sections.pages && [...viewOf(sections.pages).lead, ...viewOf(sections.pages).same].find(({ id }) => id === 'status-by-depth');
  return (
    <>
      <ul className="glance" aria-label="Sections at a glance">
        {SECTION_IDS.map((id) => (
          <GlanceRow key={id} id={id} auditId={auditId} against={against} compared={compared} section={sections[id]} urls={urls} />
        ))}
      </ul>
      {depth && (
        <div className="mt-8">
          <PlacedChart auditId={auditId} compared={compared} placed={depth} wide />
        </div>
      )}
    </>
  );
}

function GlanceRow({ id, auditId, against, compared, section, urls }: { id: ReportSectionId; urls?: UrlCounts | null; auditId: string; against: string | null; compared: Compared; section: ReportSection | null | undefined }) {
  const glance = section && glanceOf(section);
  const title = section?.title ?? REPORT_SECTIONS[id];
  const subject = id === 'pages' && urls && glance?.subject ? urlsWords(urls) : glance?.subject;
  return (
    <li data-section={id} className="glance-row" aria-busy={section === undefined}>
      <div className="glance-name">
        <Link to={overviewHref(auditId, { section: id, against: against ?? undefined })} className="overview-name">
          {title}
        </Link>
        <span className="block text-xs leading-4 text-[var(--color-text-secondary)]">{section === undefined ? 'Reading…' : (subject ?? 'Not in this audit')}</span>
      </div>
      <div className="glance-bar">
        {!glance ? (
          <span aria-hidden="true" className={section === null ? 'chart-unknown block h-5' : 'block h-5'} />
        ) : glance.chart === null ? (
          <span aria-hidden="true" className="chart-unknown block h-5" />
        ) : isEmpty(glance.chart) || glance.chart.total === 0 ? (
          <span aria-hidden="true" className="glance-none" />
        ) : (
          <Distribution label={glance.chart.title} unit={UNITS[glance.chart.unit]} parts={partsOf(auditId, glance.chart, false)} total={glance.chart.total} keyed={false} height={20} />
        )}
      </div>
      <div className="glance-worst">{section === null ? <span className="text-[var(--color-text-muted)]">Could not be read</span> : glance && <Worst auditId={auditId} compared={compared} glance={glance} />}</div>
    </li>
  );
}

const OTHERWISE = { nothing: 'Nothing wrong', partly: 'Nothing wrong in what was measured', unknown: 'Not in this audit' } as const;

function Worst({ auditId, compared, glance: { worst, otherwise } }: { auditId: string; compared: Compared; glance: ReturnType<typeof glanceOf> }) {
  if (!worst) return <span className="text-[var(--color-text-muted)]">{OTHERWISE[otherwise]}</span>;
  const to = linkOf(auditId, worst);
  const change = compared ? changeOf(worst.value, worst.previous, worst.tone, worst.unit, compared) : null;
  const says = (
    <>
      <span className="figure font-medium">{count(worst.value!)}</span> {named(worst.value!, worst.label)}
    </>
  );
  return (
    <>
      <ToneShape tone={worst.tone} value={worst.value} />
      {to ? (
        <Link to={to} className="overview-link min-w-0">
          {says}
        </Link>
      ) : (
        <span className="min-w-0">{says}</span>
      )}
      {change && (
        <span className="glance-change">
          <ChangeText change={change} />
        </span>
      )}
    </>
  );
}
