/**
 * Table of past audits from the database.
 */

import { Link } from 'react-router-dom';
import type { AuditSummaryDto } from '../../electron/shared/ipc-types.js';
import { formatDate, getScoreColor } from '../lib/format.js';
import { nothingAudited } from './NothingAudited.js';
import { Status, StatusShape } from './Status.js';
import { ScoreMeter } from './ScoreMeter.js';
import { UrlWords } from './UrlText.js';
import { useAuditStore } from '../stores/audit-store.js';
import { isThisRun, runProgress } from '../lib/run-progress.js';

interface AuditListProps {
  audits: AuditSummaryDto[];
  loading: boolean;
  /** Where a row goes. A real link, so Cmd-click and the keyboard work. */
  linkTo: (auditId: string) => string;
}

export function AuditList({ audits, loading, linkTo }: AuditListProps) {
  const run = useAuditStore((state) => state.run);
  if (loading) {
    return (
      <div className="text-center py-8 text-sm" style={{ color: 'var(--color-text-muted)' }}>
        Loading audits...
      </div>
    );
  }

  if (audits.length === 0) {
    return (
      <div className="text-center py-8 text-sm" style={{ color: 'var(--color-text-muted)' }}>
        No audits found. Run your first audit to see history here.
      </div>
    );
  }

  return (
    // A ledger (DESIGN.md): ink counts with separators, status shapes in the
    // headers, and colour on the score only when it is under 80. The table
    // keeps its column widths, so on a narrow screen it scrolls inside this
    // box rather than widening the page.
    <div className="table-sticky">
      <table className="tbl text-sm [&_td]:align-middle">
        <thead>
          <tr>
            <th>When</th>
            <th>URL</th>
            <th className="num">Score</th>
            <th className="num" title="Every URL of the site the audit asked for, redirects and errors included">Pages</th>
            <th className="num">
              <span className="status justify-end"><StatusShape status="fail" /><span>Fails</span></span>
            </th>
            <th className="num">
              <span className="status justify-end"><StatusShape status="warn" /><span>Warnings</span></span>
            </th>
            <th className="w-10" aria-hidden="true"></th>
          </tr>
        </thead>
        <tbody>
          {audits.map((audit) => {
            const when = formatDate(audit.startedAt, audits.filter((other) => other.domain === audit.domain).map((other) => other.startedAt));
            // A crawl still being scored has no score yet; one stopped early has
            // the score of the pages it reached
            const running = audit.status === 'running';
            // The run this app started has its own screen, and a count that moves as it does
            const own = running && isThisRun(run, audit.auditId);
            const progress = own ? runProgress(run) : null;
            // Without a page there is no score: the stored one is null
            const score = nothingAudited(audit) ? null : audit.overallScore;
            const unfinished = running ? 'Running' : audit.status === 'interrupted' ? 'Interrupted' : null;
            return (
            <tr key={audit.auditId} className="row-link cursor-pointer hover:bg-[var(--color-bg-hover)] transition-colors">
              <td className="p-0 figure text-[13px] text-[var(--color-text-muted)] whitespace-nowrap">
                {/* One link, stretched over the whole row by `.row-link`, so
                    every part of the row navigates while keyboard focus stays
                    a single tab stop and cmd-click still opens a new tab. */}
                <Link
                  to={own ? '/run' : linkTo(audit.auditId)}
                  aria-label={`Audit of ${audit.startUrl} on ${when}, ${running ? `still running${progress ? `, ${progress.sentence}` : ''}` : score === null ? 'no pages audited' : `score ${Math.round(score)}`}${unfinished && !running ? ', interrupted' : ''}`}
                  className="row-link-target block px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]"
                >
                  {when}
                </Link>
              </td>
              <td className="max-w-md">
                <span className="flex items-center gap-3 min-w-0">
                  <span className="truncate"><UrlWords url={audit.startUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')} /></span>
                  {unfinished && (
                    <span className="shrink-0 text-xs text-[var(--color-text-secondary)]">
                      <Status status={running ? 'not-measured' : 'warn'} word={unfinished} />
                    </span>
                  )}
                </span>
              </td>
              <td className="num figure font-medium whitespace-nowrap">
                {running || score === null ? '–' : (
                  <span className="inline-flex items-center gap-2 justify-end">
                    <ScoreMeter value={score} score={Math.round(score)} />
                    <span className="w-6 text-right" style={{ color: getScoreColor(score) }}>{Math.round(score)}</span>
                  </span>
                )}
              </td>
              <td className="num figure text-[var(--color-text-secondary)]">{progress?.unit === 'pages' ? progress.short : audit.pagesAudited.toLocaleString()}</td>
              {/* A zero shows as a dash: absent is a result, and an empty cell
                  reads as missing data. */}
              <td className="num figure">{audit.failedCount > 0 ? audit.failedCount.toLocaleString() : '–'}</td>
              <td className="num figure">{audit.warningCount > 0 ? audit.warningCount.toLocaleString() : '–'}</td>
              <td className="text-[var(--color-text-muted)]">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
