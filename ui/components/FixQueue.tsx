/**
 * Every fix, already in order (DESIGN.md, R2).
 *
 * One queue ranked by the score points each fix returns, failures and warnings
 * together; the status shape still says which is which. It starts at 01 with no
 * fix singled out, and the agent's one sentence introduces it. A row is two
 * lines, what to do and what was seen, with its numbers at the right. It opens
 * in place to how to fix it and where it is; the rest is on the issue's own
 * screen. Pages appear only on a crawl: a single-page audit printed "/" in that
 * column on every row.
 *
 * What is shown is in the address (`fixes`, `category`, `find`, `open`,
 * `rows`), so Back from an issue returns to the same queue with the same row
 * open. Under 900px each row is a block: the fix with its points, and its pages
 * under them.
 */

import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SITE_WIDE_HINT, siteWideKind } from '../../src/reporters/site-wide.js';
import type { AuditResult } from '../../src/types.js';
import { useAddress } from '../lib/useAddress.js';
import { SearchField } from './SearchField.js';
import { Agent } from './Logo.js';
import { Status, StatusShape } from './Status.js';
import { FixText } from './FixText.js';
import { IssueWhere } from './IssueWhere.js';
import { Meter } from './charts/index.js';
import { IssueTrend, useIssueTrends } from './site-views/IssueTrends.js';
import { agentLine, formatPoints, matchesFind, missingPoints, type Fix } from '../lib/fixes.js';
import { issueHref } from '../lib/site-view-links.js';
import './report.css';

/** Rows shown before "Show N more" */
const VISIBLE = 8;

interface FixQueueProps {
  fixes: Fix[];
  /** Missing points still include findings hidden by `[rules.override]` */
  totalMissing: number;
  /** For the agent's sentence */
  result: AuditResult;
  crawl: boolean;
  auditId: string;
  /** Points only count once a binding cap is lifted */
  capped: boolean;
  /** A category picked in "Where the points went" */
  category: { id: string; name: string } | null;
  onClearCategory: () => void;
  /** Fixes `[rules.override]` takes out of the queue, listed under it so that hiding them shows */
  ignored?: Fix[];
  /** Jump to the rule's full result in "All checks" */
  onReveal: (fix: Fix) => void;
  /** Straight from a run: the agent reacts once, then settles */
  greet?: 'alert' | 'delighted';
}

export function FixQueue({ fixes, totalMissing, result, crawl, auditId, capped, category, onClearCategory, ignored = [], onReveal, greet }: FixQueueProps) {
  const [params, setParams] = useAddress();
  const status = params.get('fixes');
  const filter = status === 'fail' || status === 'warn' ? status : 'all';
  const find = params.get('find') ?? '';
  const open = params.get('open');
  const showAll = params.get('rows') === 'all';

  // Counted within the category and the search, so the numbers are of the list under them
  const inView = fixes
    .map((fix, index) => ({ fix, rank: index + 1 }))
    .filter(({ fix }) => (category === null || fix.categoryId === category.id) && matchesFind(find, fix.name, fix.headline, fix.rest, fix.message, fix.ruleId, fix.categoryName));
  const rows = inView.filter(({ fix }) => filter === 'all' || fix.status === filter);
  const shown = showAll ? rows : rows.slice(0, VISIBLE);
  // The row that was left open stays on the screen it is come back to
  const openRow = rows.find(({ fix }) => fix.ruleId === open);
  if (openRow && !shown.includes(openRow)) shown.push(openRow);
  const fails = inView.filter(({ fix }) => fix.status === 'fail').length;
  const warns = inView.length - fails;
  const trends = useIssueTrends();
  const columns = 4 + Number(crawl) + Number(trends?.drawn ?? false);
  const narrowed = category !== null || find !== '';

  return (
    <section aria-labelledby="fix-queue-title" className="pt-7">
      <div className="queue-head flex flex-wrap items-center gap-x-3 gap-y-2 mb-2">
        <h2 id="fix-queue-title" className="text-xl leading-7 font-semibold tracking-[-0.01em]">Fix queue</h2>
        <span className="mr-auto text-sm text-[var(--color-text-secondary)]">
          {fixes.length === 0 ? 'no fixes' : `${fixes.length} fix${fixes.length === 1 ? '' : 'es'}, most points first`}
          {capped && '. Points count once the cap is lifted'}
        </span>
        {fixes.length > 0 && (
          <>
            <SearchField value={find} onChange={(next) => setParams({ find: next })} placeholder="Find a check" label="Find a check by name, id or message" />
            <div className="segmented" role="group" aria-label="Filter fixes">
              {([
                ['all', `All ${inView.length}`],
                ['fail', `Fails ${fails}`],
                ['warn', `Warnings ${warns}`],
              ] as const).map(([key, text]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  className={`segment ${filter === key ? 'segment-active' : ''}`}
                  onClick={() => setParams({ fixes: key === 'all' ? null : key })}
                >
                  {text}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* The skip link comes here, after the filters: the next Tab is the first fix */}
      <div id="fix-queue" className="queue-start">
        <Dock
          state={result.scoreCap ? 'alert' : fixes.length === 0 ? 'idle' : 'focused'}
          greet={greet}
          line={!result.scoreCap && rows.length < fixes.length ? narrowedLine(rows.map(({ fix }) => fix), fixes.length, totalMissing, crawl) : agentLine(fixes, result, totalMissing)}
        />
      </div>

      {category && (
        <p className="mb-3 text-[13px] text-[var(--color-text-secondary)]">
          Showing {category.name} only.{' '}
          <button type="button" className="report-hit report-link" onClick={onClearCategory}>
            Show every category
          </button>
        </p>
      )}

      {fixes.length === 0 ? null : rows.length === 0 ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
          No fix matches{find && ` “${find}”`}{narrowed || filter !== 'all' ? ' here' : ''}.{' '}
          <button type="button" className="report-hit report-link" onClick={() => setParams({ fixes: null, find: null, category: null })}>
            Show every fix
          </button>
        </p>
      ) : (
        <div className="table-sticky">
          <table className="tbl queue">
            <colgroup>
              <col style={{ width: 48 }} />
              <col />
              {crawl && <col className="queue-col-pages" />}
              {trends?.drawn && <col className="queue-col-trend" />}
              <col style={{ width: 76 }} />
              <col style={{ width: 34 }} />
            </colgroup>
            <thead>
              <tr>
                <th>#</th>
                <th>Fix</th>
                {crawl && <th title="Pages with it, of the pages it was measured on">Pages</th>}
                {trends?.drawn && <th title="Pages with the issue, audit by audit">Trend</th>}
                <th className="num">Points</th>
                <th aria-hidden="true"></th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ fix, rank }) => {
                const isOpen = open === fix.ruleId;
                const wide = siteWideKind(fix);
                return (
                  <Fragment key={fix.ruleId}>
                    {/* The whole row opens it; the headline button is its keyboard control, and its click bubbles to here */}
                    <tr
                      className="cursor-pointer hover:bg-[var(--color-bg-hover)]"
                      style={isOpen ? { borderBottom: 0 } : undefined}
                      onClick={() => setParams({ open: isOpen ? null : fix.ruleId })}
                    >
                      <td data-cell="rank" className="figure text-[var(--color-text-muted)]">{String(rank).padStart(2, '0')}</td>
                      <td data-cell="fix">
                        <div className="flex gap-2.5">
                          <span className="queue-shape"><StatusShape status={fix.status} /></span>
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              id={`fix-${fix.ruleId}`}
                              className="queue-title focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
                              aria-expanded={isOpen}
                            >
                              <span className="sr-only">{fix.status === 'fail' ? 'Fails: ' : 'Warning: '}</span>
                              <FixText text={fix.headline} />
                            </button>
                            {fix.override && fix.override !== 'normal' && (
                              <span className="figure ml-2 inline-block rounded-[4px] border border-[var(--color-border-control)] px-1.5 text-[11px] leading-4 text-[var(--color-text-secondary)]">
                                {fix.override === 'high' ? 'Moved up' : 'Moved down'} by config
                              </span>
                            )}
                            <div className="queue-saw">
                              {fix.categoryName} · {fix.messageFrom && 'On one page: '}
                              {fix.message}
                            </div>
                          </div>
                        </div>
                      </td>
                      {crawl && (
                        <td data-cell="pages">
                          <span className="queue-pages">
                            <Meter value={fix.affectedPages} total={fix.measuredPages} tone={fix.status} />
                            <span className="figure" title={`${fix.affectedPages.toLocaleString('en-US')} of ${fix.measuredPages.toLocaleString('en-US')} pages it was measured on`}>
                              {fix.affectedPages.toLocaleString('en-US')}
                              <span className="sr-only"> of {fix.measuredPages.toLocaleString('en-US')} pages</span>
                            </span>
                          </span>
                          {/* The status is the worst one; it need not be on every page */}
                          {(wide || fix.split) && (
                            <span className="queue-note" title={wide ? SITE_WIDE_HINT[wide] : undefined}>
                              {[wide && { site: 'whole site', host: 'per host', 'every-page': 'every page' }[wide], fix.split && `${fix.split.failed.toLocaleString('en-US')} fail · ${fix.split.warned.toLocaleString('en-US')} warn`].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </td>
                      )}
                      {trends?.drawn && (
                        <td data-cell="trend">
                          <IssueTrend ruleId={fix.ruleId} name={fix.headline} />
                        </td>
                      )}
                      <td data-cell="points" className="num figure font-medium" title={capped ? 'Once the cap is lifted' : undefined}>
                        {formatPoints(fix.points)}
                        <span className="sr-only"> points</span>
                      </td>
                      <td data-cell="chevron" className="text-[var(--color-text-muted)]" aria-hidden="true">
                        <Chevron open={isOpen} />
                      </td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={columns} className="bg-[var(--color-bg)]">
                          <Opened fix={fix} auditId={auditId} crawl={crawl} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          {rows.length > VISIBLE && (
            <div className="flex justify-center border border-t-0 border-[var(--color-border)] bg-[var(--color-bg-elevated)] p-2">
              <button type="button" className="btn btn-ghost" onClick={() => setParams({ rows: showAll ? null : 'all' })}>
                {showAll ? 'Show fewer' : `Show ${rows.length - VISIBLE} more`}
              </button>
            </div>
          )}
        </div>
      )}
      {ignored.length > 0 && <Ignored fixes={ignored} crawl={crawl} onReveal={onReveal} />}
    </section>
  );
}

/** An open row: all of what was seen, how to fix it, where it is, and the way to the rest */
function Opened({ fix, auditId, crawl }: { fix: Fix; auditId: string; crawl: boolean }) {
  const trends = useIssueTrends();
  const pages = `${fix.affectedPages.toLocaleString('en-US')} ${fix.affectedPages === 1 ? 'page' : 'pages'}`;
  return (
    <div className={`grid gap-x-10 gap-y-4 py-2 min-[900px]:pl-14 ${crawl ? 'min-[900px]:grid-cols-2' : ''}`}>
      <div className="min-w-0 max-w-[72ch]">
        <div className="label">How to fix</div>
        <p className="mt-1">
          <FixText text={fix.headline} />
          {fix.rest && <>. <FixText text={fix.rest} /></>}.
        </p>
        <div className="label mt-3">What we saw</div>
        <p className="mt-1 text-[13px] text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
          {fix.messageFrom && 'On one page: '}
          {fix.message}
        </p>
        <Link to={issueHref(auditId, fix.ruleId)} className="btn mt-3">
          {crawl ? (fix.affectedPages === 1 ? 'Open the issue and its page' : `Open the issue: all ${pages}`) : 'Open the issue'}
        </Link>
        {/* Its column is not there under 900px */}
        {trends?.drawn && (
          <p className="mt-2 min-[900px]:hidden">
            <IssueTrend ruleId={fix.ruleId} name={fix.headline} width={160} />
          </p>
        )}
      </div>
      {crawl && (
        <div className="min-w-0">
          <div className="label mb-1">Where it is</div>
          <IssueWhere auditId={auditId} ruleId={fix.ruleId} total={fix.affectedPages} tone={fix.status} most={4} nameWidth={140} />
        </div>
      )}
    </div>
  );
}

/** What the config hides from the queue: closed, still counted in the score */
function Ignored({ fixes, crawl, onReveal }: { fixes: Fix[]; crawl: boolean; onReveal: (fix: Fix) => void }) {
  return (
    <details id="ignored-by-config" className="mt-4 text-[13px]">
      <summary className="cursor-pointer w-fit min-h-6">
        Ignored by config ({fixes.length}) <span className="figure text-xs text-[var(--color-text-muted)]">· {formatPoints(missingPoints(fixes))} points, still counted in the score</span>
      </summary>
      <ul className="mt-2 border-t border-[var(--color-border)]">
        {fixes.map((fix) => (
          <li key={fix.ruleId} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-[var(--color-border)] py-2">
            <Status status={fix.status} />
            <div className="min-w-0 flex-[1_1_280px]">
              <button type="button" className="min-h-6 text-left font-medium report-link" onClick={() => onReveal(fix)}>
                {fix.name}
              </button>
              <div className="text-[var(--color-text-muted)] [overflow-wrap:anywhere]">{fix.message}</div>
            </div>
            <span className="figure text-xs text-[var(--color-text-muted)]">
              {crawl && `${fix.affectedPages.toLocaleString()} / ${fix.measuredPages.toLocaleString()} pages · `}
              {formatPoints(fix.points)} pts
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The agent speaks of the list under it: a queue narrowed to two rows has no "first five" */
export function narrowedLine(shown: readonly Fix[], all: number, totalMissing: number, crawl: boolean): string {
  const of = `${shown.length} of ${all} fixes shown.`;
  if (shown.length === 0) return of;
  return `${of} ${shown.length === 1 ? 'It returns' : 'They return'} ${missingPoints(shown).toFixed(1)} of the ${totalMissing.toFixed(1)} points ${crawl ? 'this site' : 'this page'} is missing.`;
}

function Dock({ state, line, greet }: { state: 'focused' | 'idle' | 'alert'; line: string; greet?: 'alert' | 'delighted' }) {
  // One reaction when a run hands over to its report, then the resting state:
  // the agent moves when something real happens, and only once.
  const [shown, setShown] = useState<typeof state | 'delighted'>(greet ?? state);
  useEffect(() => {
    if (!greet) return setShown(state);
    setShown(greet);
    const id = window.setTimeout(() => setShown(state), 900);
    return () => window.clearTimeout(id);
  }, [greet, state]);
  return (
    <div className="flex items-center gap-2.5 pb-3">
      <Agent state={shown} size={28} label={`SEOmator agent, ${state}`} />
      <span className="agent-say">{line}</span>
    </div>
  );
}

/** A chevron that points right when closed and down when open */
function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 10 10"
      width="10"
      height="10"
      aria-hidden="true"
      className="inline-block"
      style={{ transform: open ? 'rotate(90deg)' : undefined, transition: 'transform 160ms cubic-bezier(0.23, 1, 0.32, 1)' }}
    >
      <path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}
