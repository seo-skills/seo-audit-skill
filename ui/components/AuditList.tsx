/**
 * Table of past audits from the database.
 */

import { Link } from 'react-router-dom';
import type { AuditSummaryDto } from '../../electron/shared/ipc-types.js';
import { formatDate, getScoreColor } from '../lib/format.js';
import { scoreChange, unlikeWhy } from '../lib/score-change.js';
import { ChangeMark } from './charts/index.js';
import { nothingAudited } from './NothingAudited.js';
import { Status, StatusShape } from './Status.js';
import { UrlWords } from './UrlText.js';
import { useAuditStore } from '../stores/audit-store.js';
import { isThisRun, runProgress } from '../lib/run-progress.js';
import './history.css';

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

  const moved = audits.filter(({ change }) => change !== null);
  const grey = [moved.some((audit) => audit.scoringModelChanged) && 'across a new scoring model', moved.some((audit) => audit.coverageDiffers) && 'between crawls that read very different numbers of pages'].filter(Boolean);
  return (
    // A ledger (DESIGN.md): ink counts, and colour on the score only when it is
    // under 80 and on a change that says better or worse. On a phone each row
    // is two lines and the numbers name themselves (history.css), so nothing
    // has to be scrolled to.
    <>
      <div className="table-sticky">
        <table className="tbl tbl-history text-sm [&_td]:align-middle">
          <thead>
            <tr>
              <th>Site</th>
              <th>When</th>
              <th className="num">Score</th>
              <th className="num">Change</th>
              <th className="num" title="Every URL of the site the audit asked for, redirects and errors included">Pages</th>
              <th className="num">
                <span className="status justify-end"><StatusShape status="fail" /><span>Fails</span></span>
              </th>
              <th className="num">
                <span className="status justify-end"><StatusShape status="warn" /><span>Warnings</span></span>
              </th>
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
              // Without a page there is no score and nothing was counted: the stored zeros say neither
              const empty = nothingAudited(audit);
              const score = running || empty ? null : audit.overallScore;
              const unfinished = running ? 'Running' : audit.status === 'interrupted' ? 'Interrupted' : null;
              const found = (count: number) => (empty || (running && count === 0) ? <Unknown words="not known" /> : count.toLocaleString('en-US'));
              return (
                <tr key={audit.auditId} className="row-link cursor-pointer hover:bg-[var(--color-bg-hover)] transition-colors">
                  <td data-cell="site" className="max-w-md">
                    <span className="flex items-center gap-3 min-w-0">
                      {/* One link, stretched over the whole row by `.row-link`, so
                          every part of the row navigates while keyboard focus stays
                          a single tab stop and cmd-click still opens a new tab. */}
                      <Link
                        to={own ? '/run' : linkTo(audit.auditId)}
                        aria-label={`Audit of ${audit.startUrl} on ${when}, ${running ? `still running${progress ? `, ${progress.sentence}` : ''}` : score === null ? 'no pages audited' : `score ${Math.round(score)}`}${unfinished && !running ? ', interrupted' : ''}`}
                        className="row-link-target truncate font-medium"
                      >
                        <UrlWords url={audit.startUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')} />
                      </Link>
                      {!audit.crawl && <OnePage />}
                      {unfinished && (
                        <span className="shrink-0 text-xs text-[var(--color-text-secondary)]">
                          <Status status={running ? 'not-measured' : 'warn'} word={unfinished} />
                        </span>
                      )}
                    </span>
                  </td>
                  <td data-cell="when" className="figure text-[13px] text-[var(--color-text-muted)] whitespace-nowrap">{when}</td>
                  <td data-cell="score" className="num figure font-medium" style={{ color: getScoreColor(score) }}>
                    {score === null ? <Unknown words="no score" /> : Math.round(score)}
                  </td>
                  <td data-cell="change" className="num figure">
                    <ScoreMoved change={audit.change ?? null} unlike={unlikeWhy(audit)} />
                  </td>
                  <td data-cell="pages" data-unit={audit.pagesAudited === 1 && !progress ? 'page' : 'pages'} className="num figure">
                    {progress?.unit === 'pages' ? progress.short : audit.pagesAudited.toLocaleString('en-US')}
                  </td>
                  <td data-cell="fails" data-unit={audit.failedCount === 1 ? 'fail' : 'fails'} className="num figure">{found(audit.failedCount)}</td>
                  <td data-cell="warnings" data-unit={audit.warningCount === 1 ? 'warning' : 'warnings'} className="num figure">{found(audit.warningCount)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[13px] text-[var(--color-text-secondary)]">
        A change is from the crawl before it, the one Compare takes. One-page audits are compared with one-page audits.
        {grey.length > 0 && ` A grey ▲ or ▼ is ${grey.join(' or ')}, so it is not the site's alone.`}
      </p>
    </>
  );
}

/** An audit of one page: its score and its change are not a site's */
export const OnePage = () => <span className="shrink-0 text-xs text-[var(--color-text-secondary)]">One page</span>;

/** A dash and why, never a zero nobody counted */
export const Unknown = ({ words }: { words: string }) => (
  <span role="img" aria-label={words} className="font-normal text-[var(--color-text-muted)]">–</span>
);

/** A change of score; one that is not the site's alone stands in grey and says why */
export function ScoreMoved({ change, unlike, unknown }: { change: number | null; unlike: string | null; /** Why there is no change */ unknown?: string }) {
  const why = change === null ? null : unlike;
  return (
    <span title={why ? `${why.charAt(0).toUpperCase()}${why.slice(1)}` : undefined}>
      <ChangeMark change={scoreChange(change, why)} unknown={unknown} />
    </span>
  );
}
