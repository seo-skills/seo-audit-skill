/**
 * What changed between two audits.
 *
 * Per rule, not per score: a site where one thing broke and another was fixed
 * has an unchanged score and two things worth knowing about. And per page: which
 * pages changed, how, and what became of each issue on them.
 */

import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync, type AsyncState, useHeld } from '../lib/hooks.js';
import { RUN_AGAIN, RUN_AGAIN_HINT, rerunHref } from '../lib/audit-state.js';
import { formatDate, getScoreColor } from '../lib/format.js';
import { MODEL_CHANGED, NOTHING_FIXED, pairUnlikeWhy } from '../lib/score-change.js';
import { noLongerChecked, ownIssues } from '../../src/storage/audits-db/crawl-diff-model.js';
import { settingsLead } from '../../src/storage/audits-db/run-profile.js';
import { nothingAudited } from '../components/NothingAudited.js';
import { PageError, readFailure } from '../components/PageError.js';
import { ScoringModelNote } from '../components/ScoringModelNote.js';
import { Status } from '../components/Status.js';
import { ClosedRow, ClosedRows, openRow } from '../components/charts/index.js';
import { AuditPickers, PickEarlier } from '../components/compare/AuditPickers.js';
import { CategoryPoints } from '../components/compare/CategoryPoints.js';
import { ChangedPages, LIST_PARAMS } from '../components/compare/ChangedPages.js';
import { CheckChanges, checksAnswer } from '../components/compare/CheckChanges.js';
import { IssueChanges } from '../components/compare/IssueChanges.js';
import { MEASURED, Measured, MeasuredNote, measuredAnswer, measuredOf, measuredPart, measuredRules, onlyMeasured, onlyMeasurementMoved, ONLY_MEASURED } from '../components/compare/Measured.js';
import { PagesBar } from '../components/compare/PagesBar.js';
import { RobotsChanges, SitemapChanges, robotsAnswer, sitemapAnswer } from '../components/compare/SiteFiles.js';
import { SITE_FINDINGS, SiteFindings, siteFindingsAnswer } from '../components/compare/SiteFindings.js';
import { CHANGED_PAGES, ToPages } from '../components/compare/ToPages.js';
import { count } from '../components/compare/words.js';
import { PanelHost } from '../components/page-panel/PagePanel.js';
import { AuditHead } from '../components/shell/AuditHead.js';
import { useAuditMenu } from '../components/shell/AuditShell.js';
import '../components/compare/compare.css';
import type { AuditSummaryDto, CrawlChanges, StoredComparison } from '../../electron/shared/ipc-types.js';

export function ComparePage() {
  const { id = '', against } = useParams();
  const reads = getReads();
  const comparison = useAsync(() => reads.compare(id, against), [id, against]);
  const other = against ?? comparison.data?.previous.auditId;
  const view = <ComparisonView comparison={comparison} auditId={id} against={against} />;
  // Not over an answer that there is nothing to compare
  if (comparison.error || (!comparison.data && !comparison.loading)) return view;
  return (
    <PanelHost auditId={id} against={other} back="Changed pages" sectionFirst="changes">
      {view}
    </PanelHost>
  );
}

/**
 * What the page draws for each state of the read. `against` is the audit the
 * address names to compare with, when it names one.
 */
export function ComparisonView({
  comparison,
  auditId,
  against,
}: {
  comparison: AsyncState<StoredComparison | null>;
  /** The later audit, for the way back when there is no comparison to read it from */
  auditId?: string;
  against?: string;
}) {
  const back = auditId ? [{ to: `/audits/${auditId}`, label: 'Back to the audit' }] : [];
  const failure = readFailure(comparison);
  if (failure && comparison.error?.includes('previous')) return <NothingToCompare auditId={auditId} />;
  if (failure === 'read-failed') {
    return (
      <PageError
        kind="read-failed"
        title="Could not compare these audits"
        message={`Both audits are still stored; reading them failed (${comparison.error}). Retrying often works.`}
        onRetry={comparison.reload}
        links={back}
      />
    );
  }
  if (failure) {
    return (
      <PageError
        kind={failure}
        {...(failure === 'not-found' && { title: 'There is no such audit to compare', message: comparison.error ?? undefined })}
        onRetry={failure === 'server-gone' ? comparison.reload : undefined}
      />
    );
  }
  if (!comparison.data) {
    if (comparison.loading) {
      return (
        <Comparing />
      );
    }
    // The read answered, and with no comparison: that is an answer, not a
    // read still on its way. With no audit named to compare against, the site
    // has no earlier audit of the same kind.
    if (against === undefined) return <NothingToCompare auditId={auditId} />;
    return <PageError kind="not-found" title="These two cannot be compared" message="Choose a stored audit of the same domain to compare against." links={back} />;
  }

  return <Comparison comparison={comparison.data} />;
}

const Comparing = () => (
  <div className="audit-page text-sm" style={{ color: 'var(--color-text-muted)' }}>
    Comparing…
  </div>
);

/** Why the numbers of a pair are not a site getting better or worse; null for a pair that compares */
function unlike({ comparable, scoringModelChanged, notices, runDifferences }: StoredComparison): string | null {
  const said = new Set(notices.map(({ code }) => code));
  if (said.has('different-kind')) return 'one of the two is an audit of one page and the other a crawl';
  if (said.has('different-site')) return 'the two are of different sites';
  if (said.has('different-pages')) return 'the two are of different pages';
  if (scoringModelChanged) return MODEL_CHANGED;
  if (runDifferences.some(({ material }) => material)) return 'the two were not measured the same way';
  return comparable ? null : 'one of the two covers part of the site';
}

const PAIR = { crawls: 'two crawls', pages: 'two audits of one page', mixed: 'one page and a crawl' } as const;

/** Reads what changed page by page, and draws the two audits once it is there */
function Comparison({ comparison }: { comparison: StoredComparison }) {
  const { current, previous } = comparison;
  const nothing = [previous, current].some(nothingAudited);
  const changes = useAsync(
    () => (nothing ? Promise.resolve(null) : getReads().compareChanges(current.auditId, previous.auditId)),
    [current.auditId, previous.auditId, nothing]
  );
  useAuditMenu({ auditId: current.auditId, domain: current.domain, current: 'compare', crawl: current.crawl });
  const held = useHeld(`${current.auditId} ${previous.auditId}`, changes.loading);
  return held ? <Comparing /> : <Compared comparison={comparison} changes={changes} />;
}

export function Compared({ comparison, changes }: { comparison: StoredComparison; changes: Pick<AsyncState<CrawlChanges | null>, 'data' | 'error' | 'reload'> }) {
  const { current, previous, scoreDelta, engineChanged, scoringModelChanged, rules } = comparison;
  // What the measurement changed has its own sentence, with a link to the pages, and the rest of it in a closed row
  const notices = comparison.notices.filter(({ code }) => code !== 'measurement-changed');
  // The scoring model has a note of its own, which says what it means
  const runDifferences = comparison.runDifferences.filter((difference) => !scoringModelChanged || difference.option !== 'scoring model');
  const empty = [previous, current].filter(nothingAudited);
  const why = unlike(comparison);
  // How much was read moves a score, and not what became of an issue on the pages of both
  const pair = PAIR[current.crawl !== previous.crawl ? 'mixed' : current.crawl ? 'crawls' : 'pages'];
  const measured = measuredRules(changes.data?.issues ?? []);
  // Nor is a score the site's when only the measurement moved it
  const scoreWhy = why ?? pairUnlikeWhy(comparison) ?? (changes.data && onlyMeasurementMoved(changes.data) ? ONLY_MEASURED : null);
  // The categories have their own reason, each for itself
  const deltaWhy = scoreWhy ?? (comparison.gainNotFixed ? NOTHING_FIXED : null);

  return (
    <div className="audit-page">
      <AuditHead
        title="Compare"
        domain={current.domain}
        facts={`${pair}, ${count(previous.pagesAudited)} and ${count(current.pagesAudited)} ${current.pagesAudited === 1 ? 'page' : 'pages'}, ${comparison.runDifferences.length === 0 ? 'same settings' : 'not the same settings'}`}
        action={<RunAgain auditId={current.auditId} startUrl={current.startUrl} />}
      />

      <header className="border-t border-[var(--color-border)] pt-4">
        <AuditPickers current={current} previous={previous} />
        <div className="flex flex-wrap items-center gap-x-10 gap-y-3 mt-4">
          <div className="flex items-baseline gap-3 compare-scores">
            <Score audit={previous} earlier />
            <span className="text-base font-normal tracking-normal text-[var(--color-text-muted)]">→</span>
            <Score audit={current} />
            {/* Across a change of scoring model, or between two kinds of audit, the change is not the
                site's, so it loses the colour that reads as better or worse */}
            {empty.length === 0 && scoreDelta !== null && (
              <span className="compare-delta"><Delta value={scoreDelta} muted={deltaWhy !== null} why={deltaWhy} /></span>
            )}
          </div>
          {changes.data && <ChangeCounts changes={changes.data} more={current.pagesAudited - previous.pagesAudited} muted={why !== null} />}
        </div>
        {empty.length > 0 && (
          <p className="mt-2 text-[13px] text-[var(--color-text-secondary)] max-w-[70ch]">
            {empty.length === 2
              ? `The audits of ${formatDate(previous.startedAt, [current.startedAt])} and ${formatDate(current.startedAt, [previous.startedAt])} both ended before their first page, so neither has a score, and there is nothing to compare. Choose others above.`
              : `The audit of ${formatDate(empty[0]!.startedAt, [previous.startedAt, current.startedAt])} ended before its first page, so it has no score, and there is nothing to compare it with. Choose another above.`}
          </p>
        )}

        {empty.length === 0 && (
          <>
            {why !== null && (
              <p className="mt-3 text-[13px] text-[var(--color-text-secondary)] max-w-[70ch]">
                No number here is green or red as better or worse, because {why}.
              </p>
            )}
            {changes.data && <MeasuredNote changes={changes.data} />}
            <ScoringModelNote comparison={comparison} />

            {/* A model change names the engines too, so this note would repeat it */}
            {engineChanged && !scoringModelChanged && (
              <div role="note" className="mt-4 text-[13px]">
                <Status status="warn" word="Different engine versions" />
                <p className="mt-1 text-[var(--color-text-secondary)] max-w-[70ch]">
                  These audits ran on different engine versions ({previous.engineVersion} → {current.engineVersion}). Some of what changed may
                  be rule updates rather than the site.
                </p>
              </div>
            )}

            {runDifferences.length > 0 && (
              <div role="note" className="mt-4 text-[13px]">
                {runDifferences.some((difference) => difference.material) ? (
                  <Status status="warn" word="Not measured the same way" />
                ) : (
                  <span className="text-[var(--color-text-secondary)]">{settingsLead(previous.pagesAudited, current.pagesAudited)}</span>
                )}
                <ul className="mt-1 text-[var(--color-text-secondary)]">
                  {runDifferences.map((difference) => (
                    <li key={difference.option}>
                      {difference.option}: <span className="figure">{settingValue(difference.previous)} → {settingValue(difference.current)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {notices.length > 0 && (
              <div role="note" className="mt-4 text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">
                <ul className="space-y-1">
                  {notices.map((notice) => (
                    <li key={notice.message}>
                      {notice.material && <Status status="warn" word="Not like for like" />}{' '}
                      {/* The commands are told to name it; here it is picked */}
                      {notice.code === 'passed-over' ? notice.message.replace(/ Name it to compare/, ' Choose it under Before to compare') : notice.message}
                      {notice.instead && (
                        <>
                          {' '}
                          <Link to={`/compare/${notice.instead.current}/${notice.instead.previous}`} className="compare-link">
                            Compare those two
                          </Link>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </header>

      {empty.length === 0 && (
        <>
          {changes.data ? (
            <IssueChanges changes={changes.data} muted={why !== null} />
          ) : changes.error ? (
            <p role="alert" className="mt-10 text-[13px]" style={{ color: 'var(--color-fail)' }}>
              The page changes could not be read: {changes.error}{' '}
              <button type="button" className="compare-link" onClick={changes.reload}>
                Try again
              </button>
            </p>
          ) : (
            <p className="mt-10 text-[13px] text-[var(--color-text-muted)]">Comparing the pages…</p>
          )}
          <div className="compare-columns">
            <CategoryPoints comparison={comparison} muted={scoreWhy !== null} />
            {changes.data && <PagesBar changes={changes.data} earlier={previous.startedAt} audited={current.pagesAudited} />}
          </div>
          <div className="mt-10">
            <ClosedRows>
              <ClosedRow id="checks-that-changed" title="Checks that changed" answer={checksAnswer(rules, measured)}>
                <CheckChanges rules={rules} measured={measured} muted={why !== null} />
              </ClosedRow>
              {changes.data && <PageRows changes={changes.data} pageLimits={runDifferences.find(({ option }) => option === 'page limit')} />}
            </ClosedRows>
          </div>
        </>
      )}
    </div>
  );
}

/** The rows that are drawn from the page-level read, the larger one: the scores do not wait for it */
function PageRows({ changes, pageLimits }: { changes: CrawlChanges; pageLimits?: { previous: string; current: string } }) {
  const [params] = useSearchParams();
  // An address that filters the list is a link to it, from here or from another screen. One that opens a page has the
  // list open behind the panel, which goes through it, and the panel keeps the focus.
  const filters = LIST_PARAMS.map((name) => params.get(name) ?? '').join('|');
  const paged = params.has('page');
  useEffect(() => {
    const row = document.getElementById(CHANGED_PAGES) as HTMLDetailsElement | null;
    if (!row || row.open) return;
    if (paged) row.open = true;
    else if (/[^|]/.test(filters)) openRow(CHANGED_PAGES);
  }, [filters, paged]);
  const { pages, site, siteFindings, pageFacts } = changes;
  return (
    <>
      <ClosedRow id={CHANGED_PAGES} title="Pages that changed" answer={`${count(pages.changed)} ${pages.changed === 1 ? 'URL' : 'URLs'}`}>
        <ChangedPages changes={changes} pageLimits={pageLimits} />
      </ClosedRow>
      {changes.sameHtml.pages + changes.sameHtml.unknown > 0 && (
        <ClosedRow id={MEASURED} title="Measured differently" answer={measuredAnswer(changes)}>
          <Measured changes={changes} />
        </ClosedRow>
      )}
      {siteFindings.length > 0 && (
        <ClosedRow id={SITE_FINDINGS} title="Site findings" answer={siteFindingsAnswer(changes)}>
          <SiteFindings changes={changes} />
        </ClosedRow>
      )}
      {pageFacts && (
        <>
          <ClosedRow id="robots-txt" title="robots.txt" answer={robotsAnswer(site)}>
            <RobotsChanges site={site} />
          </ClosedRow>
          <ClosedRow id="sitemaps" title="Sitemaps" answer={sitemapAnswer(site)}>
            <SitemapChanges site={site} />
          </ClosedRow>
        </>
      )}
    </>
  );
}

/** What there is to read below, in one line; a number of pages leads to them */
export function ChangeCounts({ changes: { issues, pages, siteFindings }, more, muted }: { changes: CrawlChanges; /** Pages the later audit has more than the earlier one, by the numbers above */ more: number; muted: boolean }) {
  const own = ownIssues(issues);
  const lost = noLongerChecked(issues);
  const site = (['appeared', 'resolved'] as const).map((fate) => ({ fate, n: siteFindings.filter(({ change }) => change === fate).length })).filter(({ n }) => n > 0);
  const issueLine = (of: 'resolved' | 'appeared', words: string, color: string) => {
    const by = measuredOf(own, of);
    const [n, on] = [by.all, pages.kinds[`issues-${of}`]];
    return (
      <li>
        <span className="figure font-medium" style={n > 0 && !muted && !onlyMeasured(by) ? { color } : undefined}>{count(n)}</span> {n === 1 && of === 'resolved' ? 'page issue resolved' : words}
        {on > 0 && (
          <>
            {' '}on <ToPages search={`?kind=issues-${of}`}>{count(on)} {on === 1 ? 'page' : 'pages'}</ToPages>
          </>
        )}
        {measuredPart(by) && `, ${measuredPart(by)}`}
      </li>
    );
  };
  return (
    <ul className="compare-line" aria-label="What changed, in numbers">
      {issueLine('resolved', 'page issues resolved', 'var(--color-pass)')}
      {lost > 0 && <li><span className="figure font-medium">{count(lost)}</span> no longer checked, not fixed</li>}
      {issueLine('appeared', 'new', 'var(--color-fail)')}
      <li>{more === 0 ? 'as many pages as before' : <><span className="figure font-medium">{count(Math.abs(more))}</span> {more > 0 ? 'more' : 'fewer'} {Math.abs(more) === 1 ? 'page' : 'pages'}</>}</li>
      {pages.kinds.gone > 0 && (
        <li>
          <ToPages search="?kind=gone">{count(pages.kinds.gone)} {pages.kinds.gone === 1 ? 'URL that is no longer a page' : 'URLs that are no longer pages'}</ToPages>
        </li>
      )}
      {site.map(({ fate, n }) => (
        <li key={fate}>
          <button type="button" className="compare-link" onClick={() => openRow(SITE_FINDINGS)}>
            {count(n)} {n === 1 ? 'site finding' : 'site findings'} {fate === 'appeared' ? 'that appeared' : 'resolved'}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Opens the form with the later audit's own settings, which are on the audit and not in the comparison */
function RunAgain({ auditId, startUrl }: { auditId: string; startUrl?: string }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const detail = await getReads().getAuditDetail(auditId);
      if (detail) {
        const { audit, result } = detail;
        return void navigate(rerunHref(audit.startUrl, result.run ? result : { ...result, ...(audit.run && { run: audit.run }) }, false, audit.auditId));
      }
    } catch {
      // The form opens with the address alone; the reader sees what it is set to
    }
    void navigate(startUrl ? `/run?url=${encodeURIComponent(startUrl)}` : '/run');
  };
  return (
    <button type="button" className="btn btn-primary" title={RUN_AGAIN_HINT} disabled={busy} onClick={() => void go()}>
      {RUN_AGAIN}
    </button>
  );
}

/**
 * A site's first crawl, or first audit of one page, has nothing to compare against. That is not a
 * failure: no alert interrupts a screen reader, and the heading, which the
 * focus goes to, says what this screen is.
 */
function NothingToCompare({ auditId }: { auditId?: string }) {
  return (
    <section aria-labelledby="nothing-to-compare" className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6 py-16 text-center">
      <h1 id="nothing-to-compare" className="text-xl leading-7 font-semibold tracking-[-0.01em]">Nothing to compare yet</h1>
      <p className="mt-2 mx-auto max-w-[56ch] text-sm text-[var(--color-text-secondary)]">
        No audit of the same kind was stored before this one: a crawl is compared with a crawl, and
        one page with one page. Run it again after a change, and what changed is here.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        {auditId && <RunAgain auditId={auditId} />}
        {auditId && <PickEarlier auditId={auditId} />}
        {auditId && (
          <Link to={`/audits/${auditId}`} className="btn">
            Back to the audit
          </Link>
        )}
        <Link to="/" className="btn">
          Back to history
        </Link>
      </div>
    </section>
  );
}

/** A setting that is on or off, in the run form's words rather than JavaScript's */
const settingValue = (value: string): string => (value === 'true' ? 'on' : value === 'false' ? 'off' : value);

const Score = ({ audit, earlier = false }: { audit: AuditSummaryDto; /** The one the other is held against, so not the one to read first */ earlier?: boolean }) =>
  nothingAudited(audit) ? (
    <span className="text-[var(--color-text-muted)]" aria-label="no score">–</span>
  ) : (
    <span style={{ color: earlier ? 'var(--color-text-secondary)' : getScoreColor(audit.overallScore) }}>{audit.overallScore}</span>
  );

/** A score change; `muted` drops the better/worse colour when the change is not the site's alone */
export function Delta({ value, muted = false, why = null }: { value: number; muted?: boolean; /** Why it is muted */ why?: string | null }) {
  if (value === 0) return <span style={{ color: 'var(--color-text-muted)' }}>no change</span>;
  const up = value > 0;
  return (
    <span style={{ color: muted ? 'var(--color-text-muted)' : up ? 'var(--color-pass)' : 'var(--color-fail)' }} title={why ? `${why.charAt(0).toUpperCase()}${why.slice(1)}` : undefined}>
      {up ? '▲' : '▼'} {Math.abs(value)}
      {why && <span className="sr-only">, but {why}</span>}
    </span>
  );
}
