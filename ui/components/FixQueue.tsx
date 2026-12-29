/**
 * Every fix, already in order (DESIGN.md, R2).
 *
 * One queue ranked by the score points each fix returns, failures and
 * warnings together; the status shape still says which is which. It starts at
 * 01 with no fix singled out, and the agent's one sentence introduces it. A
 * row opens in place to its evidence, with a brief to copy for a developer.
 * Pages appear only on a crawl — a single-page audit printed "/" in that
 * column on every row.
 *
 * What is shown is in the address (`fixes`, `category`, `find`, `open`,
 * `rows`), so Back from a fix's pages returns to the same queue with the same
 * row open. Under 900px each row is a block: the numbers it is ranked by on
 * the first line, the fix under them.
 */

import { SITE_WIDE_HINT, siteWideKind } from '../../src/reporters/site-wide.js';
import { UrlWords } from './UrlText.js';
import { Fragment, useEffect, useState } from 'react';
import type { AuditResult } from '../../src/types.js';
import { Link } from 'react-router-dom';
import { pageHref, pagesHref } from '../lib/page-links.js';
import { useAddress } from '../lib/useAddress.js';
import { pageLabel } from '../../src/pages/page-label.js';
import { SearchField } from './SearchField.js';
import { Agent } from './Logo.js';
import { Status } from './Status.js';
import { FixText } from './FixText.js';
import { IssueTrend, issueLinks, useIssueTrends } from './site-views/IssueTrends.js';
import { agentLine, formatPoints, matchesFind, missingPoints, type Fix } from '../lib/fixes.js';

/** Rows shown before "Show N more" */
const VISIBLE = 8;

interface FixQueueProps {
  fixes: Fix[];
  /** Missing points still include findings hidden by `[rules.override]` */
  totalMissing: number;
  /** For the agent's sentence, and the page a copied brief names */
  result: AuditResult;
  crawl: boolean;
  /** For the links from a fix to its pages; absent when the audit is not stored */
  auditId?: string;
  /** Points only count once a binding cap is lifted */
  capped: boolean;
  /** A category picked in "Where the points went" */
  category: { id: string; name: string } | null;
  onClearCategory: () => void;
  /** Fixes `[rules.override]` takes out of the queue, listed under it so that hiding them shows */
  ignored?: Fix[];
  /** The URLs the audit covered are of several hosts, so a page is named with its own */
  severalHosts?: boolean;
  /** Jump to the rule's full result in "All checks" */
  onReveal: (fix: Fix) => void;
  /** Straight from a run: the agent reacts once, then settles */
  greet?: 'alert' | 'delighted';
}

export function FixQueue({ fixes, totalMissing, result, crawl, auditId, capped, category, onClearCategory, ignored = [], severalHosts = false, onReveal, greet }: FixQueueProps) {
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
  const columns = 6 + Number(crawl) + Number(trends?.drawn ?? false);
  const narrowed = category !== null || find !== '';

  return (
    <section aria-labelledby="fix-queue" className="pt-10">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 mb-3">
        <h2 id="fix-queue" className="text-xl leading-7 font-semibold tracking-[-0.01em]">Fix queue</h2>
        <span className="figure text-xs text-[var(--color-text-muted)]">
          {fixes.length} fix{fixes.length === 1 ? '' : 'es'}, one per check · ranked by score points returned, fails and warnings together
          {capped && ' · points count once the cap is lifted'}
        </span>
      </div>
      {fixes.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-4">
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
          <SearchField value={find} onChange={(next) => setParams({ find: next })} placeholder="Find a check" label="Find a check by name, id or message" />
        </div>
      )}

      <Dock
        state={result.scoreCap ? 'alert' : fixes.length === 0 ? 'idle' : 'focused'}
        greet={greet}
        line={!result.scoreCap && rows.length < fixes.length ? narrowedLine(rows.map(({ fix }) => fix), fixes.length, totalMissing, crawl) : agentLine(fixes, result, totalMissing)}
      />

      {category && (
        <p className="mb-3 text-[13px] text-[var(--color-text-secondary)]">
          Showing {category.name} only.{' '}
          <button type="button" className="underline underline-offset-[3px]" onClick={onClearCategory}>
            Show every category
          </button>
        </p>
      )}

      {fixes.length === 0 ? null : rows.length === 0 ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
          No fix matches{find && ` “${find}”`}{narrowed || filter !== 'all' ? ' here' : ''}.{' '}
          <button
            type="button"
            className="underline underline-offset-[3px]"
            onClick={() => setParams({ fixes: null, find: null, category: null })}
          >
            Show every fix
          </button>
        </p>
      ) : (
        <div className="table-sticky">
          <table className="tbl tbl-queue">
            <thead>
              <tr>
                <th className="w-10">#</th>
                <th className="w-[110px]">Status</th>
                <th>Fix</th>
                <th>Category</th>
                {crawl && <th className="num">Pages</th>}
                {trends?.drawn && <th title="Pages with the issue, audit by audit">Trend</th>}
                <th className="num">Points</th>
                <th className="w-8" aria-hidden="true"></th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ fix, rank }) => {
                const isOpen = open === fix.ruleId;
                return (
                  <Fragment key={fix.ruleId}>
                    {/* The whole row opens the evidence; the headline button is
                        its keyboard control, and its click bubbles to here. */}
                    <tr
                      className="cursor-pointer hover:bg-[var(--color-bg-hover)]"
                      style={isOpen ? { borderBottom: 0 } : undefined}
                      onClick={() => setParams({ open: isOpen ? null : fix.ruleId })}
                    >
                      <td data-cell="rank" className="figure text-[var(--color-text-muted)]">{String(rank).padStart(2, '0')}</td>
                      <td data-cell="status"><Status status={fix.status} /></td>
                      <td data-cell="fix" className="min-w-[240px]">
                        <button
                          type="button"
                          id={`fix-${fix.ruleId}`}
                          className="text-left font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
                          aria-expanded={isOpen}
                        >
                          <FixText text={fix.headline} />
                        </button>
                        <div className="mt-0.5 text-[13px] text-[var(--color-text-muted)] [overflow-wrap:anywhere]">
                          {fix.messageFrom && 'On one page: '}
                          {fix.message}
                        </div>
                        {fix.override && fix.override !== 'normal' && (
                          <span className="figure mt-1 inline-block rounded-[4px] border border-[var(--color-border-control)] px-1.5 text-[11px] text-[var(--color-text-secondary)]">
                            {fix.override === 'high' ? 'Moved up' : 'Moved down'} by config
                          </span>
                        )}
                      </td>
                      <td data-cell="category" className="label whitespace-nowrap">{fix.categoryName}</td>
                      {crawl && (
                        <td data-cell="pages" className="num figure">
                          {fix.affectedPages.toLocaleString()} / {fix.measuredPages.toLocaleString()}
                          <span className="queue-unit"> {fix.measuredPages === 1 ? 'page' : 'pages'}</span>
                          {siteWideKind(fix) && (
                            <span className="min-[900px]:block text-xs text-[var(--color-text-muted)]" title={SITE_WIDE_HINT[siteWideKind(fix)!]}>
                              <span className="queue-unit"> · </span>
                              {{ site: 'whole site', host: 'per host', 'every-page': 'every page' }[siteWideKind(fix)!]}
                            </span>
                          )}
                          {/* The status is the worst one; it need not be on every page */}
                          {fix.split && (
                            <span className="min-[900px]:block text-xs text-[var(--color-text-muted)]">
                              <span className="queue-unit"> · </span>
                              {fix.split.failed.toLocaleString()} fail · {fix.split.warned.toLocaleString()} warn
                            </span>
                          )}
                        </td>
                      )}
                      {trends?.drawn && (
                        <td data-cell="trend">
                          <IssueTrend ruleId={fix.ruleId} name={fix.name} />
                        </td>
                      )}
                      <td data-cell="points" className="num figure" title={capped ? 'Once the cap is lifted' : undefined}>
                        {formatPoints(fix.points)}
                        <span className="queue-unit"> pts</span>
                      </td>
                      <td data-cell="chevron" className="text-[var(--color-text-muted)]" aria-hidden="true">
                        <Chevron open={isOpen} />
                      </td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={columns} className="bg-[var(--color-bg)]">
                          <Evidence fix={fix} url={result.url} auditId={crawl ? auditId : undefined} severalHosts={severalHosts} onReveal={onReveal} />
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

/** What the config hides from the queue: closed, still counted in the score */
function Ignored({ fixes, crawl, onReveal }: { fixes: Fix[]; crawl: boolean; onReveal: (fix: Fix) => void }) {
  return (
    <details id="ignored-by-config" className="mt-4 text-[13px]">
      <summary className="cursor-pointer w-fit">
        Ignored by config ({fixes.length}) <span className="figure text-xs text-[var(--color-text-muted)]">· {formatPoints(missingPoints(fixes))} points, still counted in the score</span>
      </summary>
      <ul className="mt-2 border-t border-[var(--color-border)]">
        {fixes.map((fix) => (
          <li key={fix.ruleId} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-[var(--color-border)] py-2">
            <Status status={fix.status} />
            <div className="min-w-0 flex-[1_1_280px]">
              <button type="button" className="text-left font-medium underline underline-offset-[3px]" onClick={() => onReveal(fix)}>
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
    <div className="flex items-center gap-2.5 mb-4">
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

/** A plain-text brief a developer can act on without opening the report */
function brief(fix: Fix, url: string): string {
  const page = fix.messageFrom ?? (fix.samples.length === 1 ? fix.samples[0]!.url : url);
  return [
    fix.headline,
    `What we saw: ${fix.message}`,
    `How to fix: ${fix.headline}${fix.rest ? `. ${fix.rest}` : ''}.`,
    `Check: ${fix.ruleId} (${fix.categoryName}) · ${formatPoints(fix.points)} score points`,
    `Page: ${page}${fix.affectedPages > 1 ? ` (and ${(fix.affectedPages - 1).toLocaleString()} more)` : ''}`,
  ].join('\n');
}

/** What a fix rests on: what the check saw, page by page on a crawl, why it matters, how to fix it */
function Evidence({ fix, url, auditId, severalHosts, onReveal }: { fix: Fix; url: string; auditId: string | undefined; severalHosts: boolean; onReveal: (fix: Fix) => void }) {
  const pages = auditId ? fix.samples : [];
  const more = fix.affectedPages - pages.length;
  const trends = useIssueTrends();
  return (
    <div className="grid gap-x-8 gap-y-3 min-[900px]:grid-cols-2 py-2 min-[900px]:pl-[162px]">
      <div className="min-w-0">
        <div className="label">What we saw</div>
        {pages.length > 0 ? (
          <ul className="mt-1 space-y-2">
            {pages.map((page) => (
              <li key={page.url} className="[overflow-wrap:anywhere]">
                <Link to={pageHref(auditId!, page.url, { check: fix.ruleId })} className="figure text-[13px] underline underline-offset-[3px]">
                  <UrlWords url={pageLabel(page.url, severalHosts)} />
                </Link>
                <span className="block text-[13px] text-[var(--color-text-secondary)]">{page.message}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 [overflow-wrap:anywhere]">{fix.message}</p>
        )}
        <div className="mt-2 -ml-3 flex flex-wrap gap-1">
          {auditId && (
            <Link to={pagesHref(auditId, `issue=${fix.ruleId}`)} className="btn btn-ghost">
              {more > 0 ? `All ${fix.affectedPages.toLocaleString()} pages, with what we saw on each` : 'In the page list'}
            </Link>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => onReveal(fix)}>
            Full check result
          </button>
          {issueLinks(trends, fix.ruleId).map(({ to, label }) => (
            <Link key={to} to={to} className="btn btn-ghost">
              {label}
            </Link>
          ))}
          <CopyButton text={brief(fix, url)} />
        </div>
        {trends?.drawn && (
          <p className="mt-2 min-[900px]:hidden">
            <IssueTrend ruleId={fix.ruleId} name={fix.name} width={160} />
          </p>
        )}
      </div>
      <div className="min-w-0">
        {fix.description && (
          <>
            <div className="label">Why it matters</div>
            <p className="mt-1">{fix.description.replace(/\.$/, '')}.</p>
          </>
        )}
        <div className="label mt-3">How to fix</div>
        <p className="mt-1">
          <FixText text={fix.headline} />
          {fix.rest && <>. <FixText text={fix.rest} /></>}.
        </p>
        <p className="mt-2 figure text-xs text-[var(--color-text-muted)]">
          {fix.ruleId} · {fix.categoryName} · {formatPoints(fix.points)} pts
        </p>
      </div>
    </div>
  );
}

/**
 * Copy, with its result said in place: the label swaps to "Copied" and a
 * check, softened by a short blur so the two words read as one change.
 */
function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('done');
    } catch {
      setState('failed');
    }
    window.setTimeout(() => setState('idle'), 1500);
  };
  const label = state === 'done' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy for a developer';
  return (
    <button type="button" className="btn btn-ghost" onClick={() => void copy()} aria-live="polite">
      <span key={state} className="inline-flex items-center gap-1.5 copy-swap">
        {state === 'done' && (
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
            <path d="M2.5 6.5l2.2 2.2L9.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
        {label}
      </span>
    </button>
  );
}
