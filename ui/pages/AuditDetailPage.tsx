/**
 * One stored audit, as the Fix Brief (DESIGN.md, "The report, top to bottom").
 *
 * It opens on the score with its course beside it, where the points went, and
 * every fix from 01 in the order that returns the most points. Then the crawl in
 * two bars, and what is asked for less often as closed rows, each with its
 * answer. An address like `#all-checks` opens its row. Run again is the only
 * orange button; Compare and the site's name are in the menu beside it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getHost, getReads, getRuns } from '../lib/api-client.js';
import { getAPI } from '../lib/ipc-client.js';
import { useAsync, usePolling, useHeld } from '../lib/hooks.js';
import { useAddress } from '../lib/useAddress.js';
import { useEntryState } from '../lib/useEntryState.js';
import { entryName, readEntry } from '../lib/entry-store.js';
import { checksOf, checkState, countChecks, issueSentence, isFilterStatus, matchesCheck, type FilterStatus } from '../lib/checks.js';
import { startFailure } from '../hooks/useAudit.js';
import { PageError, readFailure } from '../components/PageError.js';
import { ClosedRow, ClosedRows, openRow } from '../components/charts/index.js';
import { ReportHead, RowLink } from '../components/ReportHead.js';
import { CrawlBlockers } from '../components/CrawlBlockers.js';
import { CrawlInBrief } from '../components/CrawlInBrief.js';
import { coversSeveralHosts } from '../../src/pages/page-label.js';
import type { AuditDetail } from '../../src/dashboard/contract.js';
import type { AuditResult } from '../../src/types.js';
import { CategorySection } from '../components/CategorySection.js';
import { FilterTabs } from '../components/FilterTabs.js';
import { SearchField } from '../components/SearchField.js';
import { ConfirmDelete } from '../components/ConfirmDelete.js';
import { NothingAudited, nothingAudited } from '../components/NothingAudited.js';
import { RunningAudit } from '../components/RunningAudit.js';
import { formatDate } from '../lib/format.js';
import { pairUnlikeWhy } from '../lib/score-change.js';
import { SiteSection, hasSiteSection, siteAnswer } from '../components/SiteSection.js';
import { CustomChecksSection } from '../components/CustomChecksSection.js';
import { ScorePanel } from '../components/ScorePanel.js';
import { FixQueue } from '../components/FixQueue.js';
import { PointsStrip } from '../components/PointsStrip.js';
import { AdvisoryNote, DidNotRun, WaitingChecks, MeasurementGaps, NumbersNote } from '../components/ReportNotes.js';
import { useAuditMenu } from '../components/shell/AuditShell.js';
import { IssueTrends, useIssueHistory } from '../components/site-views/IssueTrends.js';
import { Menu } from '../components/Menu.js';
import { Status } from '../components/Status.js';
import { CATEGORY_NAMES, missingPoints, rankedFixes } from '../lib/fixes.js';
import { completionLabel, crawlMore, reasonInfo, renderHint, RUN_AGAIN, RUN_AGAIN_HINT, rerunHref, runSummary } from '../lib/audit-state.js';
import { issueHref } from '../lib/site-view-links.js';
import { nameOfFinding } from '../lib/fixes.js';

const EXPORT_FORMATS = [
  { format: 'html', label: 'HTML report', hint: '.html' },
  { format: 'markdown', label: 'Markdown', hint: '.md' },
  { format: 'json-full', label: 'JSON, every finding', hint: '.json' },
  { format: 'json', label: 'JSON summary, one entry per check', hint: '.json' },
  { format: 'llm', label: 'LLM text', hint: '.txt' },
] as const;

/** How often an audit that is still running is read again */
const RUNNING_REFRESH_MS = 3000;

const NO_SECTIONS: Record<string, boolean> = {};

/** `audit.noPages` says there is no score; until this page has words for that, the sections below read a 0 */
const resultOf = ({ result }: AuditDetail): AuditResult => ({ ...result, overallScore: result.overallScore ?? 0 });

/** The report. An issue was once `?issue=` on this address; it leads to the issue's own. */
export function AuditDetailPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const issue = params.get('issue');
  if (!issue) return <Report />;
  const rest = new URLSearchParams(params);
  rest.delete('issue');
  return <Navigate to={{ pathname: issueHref(id, issue), search: rest.toString() }} replace />;
}

function Report() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const fromRun = Boolean((location.state as { fromRun?: boolean } | null)?.fromRun);
  const reads = getReads();
  // What the report shows is in the address, so a view can be shared and Back finds it as it was left
  const [params, setParams] = useAddress();
  const asked = params.get('checks');
  const filter: FilterStatus = isFilterStatus(asked) ? asked : 'all';
  const gapReason = params.get('reason');
  const find = params.get('find') ?? '';
  const stripCategory = params.get('category');
  /** Categories opened or closed by hand; the others are open while a filter is on */
  const [sections, setSections] = useEntryState<Record<string, boolean>>('sections', NO_SECTIONS);
  const actions = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyFormat, setBusyFormat] = useState<string | null>(null);

  const detail = useAsync(() => reads.getAuditDetail(id), [id]);
  const status = detail.data?.audit.status;
  useAuditMenu({ auditId: id, domain: detail.data?.audit.domain, current: 'report', crawl: detail.data?.audit.crawl });
  const running = status === 'running';
  usePolling(detail.reload, RUNNING_REFRESH_MS, running);

  // Null for a site's first audit of its kind: it has nothing to compare with, which
  // is not an error. One that is still running is not compared: its few pages
  // read as a site that got worse.
  const comparison = useAsync(
    () => (status === undefined || running ? Promise.resolve(undefined) : reads.compare(id)),
    [id, status]
  );
  // The same two, page by page: slower on a large site, where the report does not wait for it long
  const against = comparison.data?.previous.auditId;
  const changes = useAsync(() => (against ? reads.compareChanges(id, against) : Promise.resolve(null)), [id, against]);
  // Every check over the site's audits, in one read. Asked for beside the report, not after it.
  const history = useIssueHistory(id, !running);
  // Drawn once, with what the audit before it says
  const reading = comparison.error
    ? false
    : comparison.loading || comparison.data === undefined || (against !== undefined && !changes.error && changes.data?.previousAuditId !== against);
  const held = useHeld(detail.data ? id : '', !running && (reading || history.loading));
  const allFixes = useMemo(
    () => (detail.data ? rankedFixes(resultOf(detail.data), detail.data.ruleMetadata, { includeIgnored: true }) : []),
    [detail.data]
  );
  const fixes = useMemo(() => allFixes.filter((fix) => fix.override !== 'ignore'), [allFixes]);
  const ignored = useMemo(() => allFixes.filter((fix) => fix.override === 'ignore'), [allFixes]);

  // History keeps `state` across a reload, so the arrival reaction would
  // replay; drop the flag once the reaction has had time to play.
  useEffect(() => {
    // Wait for both reads: the reaction is chosen from them.
    if (!fromRun || detail.loading || comparison.loading) return;
    const timer = window.setTimeout(
      () => navigate(`${location.pathname}${location.search}${location.hash}`, { replace: true, state: null }),
      1200
    );
    return () => window.clearTimeout(timer);
  }, [fromRun, detail.loading, comparison.loading, navigate, location.pathname, location.search, location.hash]);

  /** The check the address names. It opens "All checks" and its category, and the row goes there. */
  const named = location.hash.startsWith('#rule-') ? decodeURIComponent(location.hash.slice('#rule-'.length)) : null;
  const place = useMemo(() => {
    const category = named === null ? undefined : detail.data?.result.categoryResults.find((c) => c.results.some((r) => r.ruleId === named));
    return category ? { category: category.categoryId, rule: category.results.find((r) => r.ruleId === named)! } : null;
  }, [detail.data, named]);
  const reveal = useCallback(
    (ruleId: string) => void navigate({ search: location.search, hash: `rule-${ruleId}` }, { replace: true, preventScrollReset: true, state: location.state }),
    [navigate, location.search, location.state]
  );
  // Coming back to a place that was left opens nothing again: the place is what was left
  const [left] = useState(() => (readEntry(entryName(location.key, location.pathname)).scroll === undefined ? null : location.key));
  useEffect(() => {
    if (!place || location.key === left) return;
    setSections((open) => (open[place.category] ? open : { ...open, [place.category]: true }));
    // A filter that hides the check would make the jump find nothing
    const search = new URLSearchParams(location.search);
    const state = search.get('checks');
    if (state !== null && state !== checkState(place.rule)) search.delete('checks');
    if (search.get('reason') !== null) search.delete('reason');
    if (!matchesCheck(place.rule, { find: search.get('find') ?? '', reason: null }, detail.data?.ruleMetadata[place.rule.ruleId]?.name, nameOfFinding(place.rule, detail.data?.ruleMetadata[place.rule.ruleId]))) search.delete('find');
    if (search.toString() !== new URLSearchParams(location.search).toString()) void navigate({ search: search.toString(), hash: location.hash }, { replace: true, preventScrollReset: true, state: location.state });
  }, [place, left, location, navigate, setSections, detail.data]);

  const handleExport = useCallback(
    async (format: (typeof EXPORT_FORMATS)[number]['format']) => {
      setActionError(null);
      if (getHost() === 'electron') {
        // The desktop app has no download; it asks where to save instead, and
        // that can fail — no permission, no disk, cancelled dialog. Failing
        // silently leaves the user believing they have a file they do not.
        setBusyFormat(format);
        try {
          await getAPI()?.exportAudit(id, format);
        } catch (cause) {
          setActionError(cause instanceof Error ? cause.message : 'The export failed.');
        } finally {
          setBusyFormat(null);
        }
        return;
      }
      // A download the browser starts gives no completion event, so there is
      // nothing honest to report as success. What it can do is stop looking
      // inert: the button says it is working for long enough to be seen, which
      // is the whole complaint — clicking Markdown looked like nothing
      // happened, because on a fast download nothing visible does.
      setBusyFormat(format);
      window.location.href = reads.exportUrl(id, format);
      window.setTimeout(() => setBusyFormat(null), 1200);
    },
    [id, reads]
  );

  const handleResume = useCallback(async () => {
    setBusy(true);
    setActionError(null);
    try {
      await getRuns().resume(id);
      void navigate('/run');
    } catch (cause) {
      const { message, hint } = startFailure(cause);
      setActionError([message, hint].filter(Boolean).join(' '));
    } finally {
      setBusy(false);
    }
  }, [id, navigate]);

  const handleDelete = useCallback(async () => {
    setBusy(true);
    setActionError(null);
    try {
      await reads.deleteAudit(id);
      void navigate('/', { replace: true });
    } catch (cause) {
      // The audit is still there. Say so, rather than resetting the button and
      // leaving the user to guess whether it worked.
      setActionError(cause instanceof Error ? cause.message : 'The audit could not be deleted.');
      setConfirmingDelete(false);
    } finally {
      setBusy(false);
    }
  }, [id, navigate, reads]);

  const reason = readFailure(detail);
  // A re-read that failed leaves what was read before on the screen
  const failure = reason === 'read-failed' && detail.data ? null : reason;
  if (failure) {
    return (
      <PageError
        kind={failure}
        {...(failure === 'read-failed' && {
          title: 'Could not load this audit',
          message: `The audit is still stored; reading it failed (${detail.error}). Retrying often works. If it does not, another process may be holding the database.`,
        })}
        onRetry={failure === 'not-found' ? undefined : detail.reload}
      />
    );
  }
  if (!detail.loading && !detail.data) return <PageError kind="not-found" />;
  if (!detail.data || held) return <ReportSkeleton />;

  const { audit, ruleMetadata } = detail.data;
  const result = resultOf(detail.data);
  const askDelete = () => setConfirmingDelete(true);
  const keep = () => {
    setConfirmingDelete(false);
    actions.current?.querySelector<HTMLElement>('[aria-label="More actions"]')?.focus();
  };
  const more = (
    <div ref={actions}>
      <Menu
        label="More actions"
        className="btn btn-icon"
        button={<span aria-hidden="true">⋯</span>}
        items={[
          ...(getHost() === 'web'
            ? [{ label: 'Copy link', onSelect: () => void navigator.clipboard?.writeText(window.location.href).catch(() => {}) }]
            : []),
          { label: 'Delete audit…', danger: true, onSelect: askDelete },
        ]}
      />
    </div>
  );
  const alerts = (
    <>
      {confirmingDelete && <ConfirmDelete busy={busy} onDelete={() => void handleDelete()} onKeep={keep} />}
      {actionError && (
        <div role="alert" className="tbl px-3 py-2 mb-3 text-[13px]" style={{ borderColor: 'var(--color-fail)', color: 'var(--color-fail)' }}>
          {actionError}
        </div>
      )}
    </>
  );
  if (running) {
    return (
      <RunningAudit audit={audit} more={more}>
        {alerts}
      </RunningAudit>
    );
  }

  const exports = (
    <Menu
      label="Export"
      button={
        <>
          {busyFormat ? 'Preparing…' : 'Export'}
          <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
            <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </>
      }
      items={EXPORT_FORMATS.map(({ format, label, hint: ext }) => ({
        label,
        hint: ext,
        disabled: busyFormat !== null,
        onSelect: () => void handleExport(format),
      }))}
    />
  );
  const resume = detail.data.resume && (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
      <button type="button" onClick={() => void handleResume()} disabled={busy} className="btn">
        {busy ? 'Starting…' : 'Resume'}
      </button>
      <span className="min-w-0 text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
        Goes on from the {detail.data.resume.pages.toLocaleString()} {detail.data.resume.pages === 1 ? 'page' : 'pages'} already
        fetched, with the settings it started with. In a terminal: <code className="figure text-xs">{detail.data.resume.command}</code>
      </span>
    </div>
  );
  if (nothingAudited(audit)) {
    return (
      <NothingAudited detail={detail.data} resume={resume} actions={<>{exports}{more}</>}>
        {alerts}
      </NothingAudited>
    );
  }

  const checks = result.categoryResults.map((category) => ({ category, checks: checksOf(category) }));
  const found = checks.map((entry) => ({
    ...entry,
    checks: entry.checks.filter((check) => matchesCheck(check, { find, reason: gapReason }, ruleMetadata[check.ruleId]?.name, nameOfFinding(check, ruleMetadata[check.ruleId]))),
  }));
  // Of what was searched for, so a tab's number is the number of checks under it
  const foundChecks = found.flatMap((entry) => entry.checks);
  const counts = countChecks(foundChecks);
  const issues = issueSentence(foundChecks, result.crawledPages, find !== '' || gapReason !== null);
  const allChecks = countChecks(checks.flatMap((entry) => entry.checks));
  const filtering = filter !== 'all' || find !== '' || gapReason !== null;
  const isOpen = (categoryId: string) => sections[categoryId] ?? (filtering || place?.category === categoryId);
  const someClosed = found.some((entry) => entry.checks.length > 0 && !isOpen(entry.category.categoryId));
  /** Another selection of checks opens its categories again */
  const show = (next: Parameters<typeof setParams>[0]) => {
    setParams(next);
    setSections(NO_SECTIONS);
  };
  const showChecks = (next: Parameters<typeof setParams>[0]) => {
    show({ reason: null, find: null, ...next });
    openRow('all-checks');
  };

  const missing = missingPoints(allFixes);
  // How it was started: a crawl cut short after one page is still one
  const { crawl } = audit;
  const severalHosts = coversSeveralHosts(result);
  // A stored audit keeps its run options on the audit row, not on the result;
  // reading only `result.run` lost them, so "Run again" dropped the render.
  const measured = result.run ? result : { ...result, ...(audit.run && { run: audit.run }) };
  const rendered = Boolean(measured.run?.measureCwv);
  const completion = runSummary(result, audit.status);
  const further = crawlMore(audit.startUrl, measured, audit.auditId);
  const hintText = renderHint(measured, true);
  const hint = hintText ? { text: hintText, href: rerunHref(audit.startUrl, measured, true, audit.auditId) } : null;
  const picked = stripCategory ? { id: stripCategory, name: CATEGORY_NAMES[stripCategory] ?? stripCategory } : null;
  // Nothing is said of a comparison that could not be read, or with an audit that has no page
  const before = comparison.loading || comparison.error || (comparison.data && nothingAudited(comparison.data.previous)) ? undefined : (comparison.data ?? null);
  const ended = (
    <>
      {completion}
      {further && (
        <>
          {' '}
          <Link to={further.href} className="report-hit report-link">
            {further.text}
          </Link>
        </>
      )}
      {hasSiteSection(result) && (
        <>
          {further ? ' · ' : ' '}
          <RowLink to="site">Details</RowLink>
        </>
      )}
    </>
  );
  // A crawl that ran to its end says so under "The crawl"; any other way of ending, one page of many too, is said at the top
  const endedAbove = audit.status !== 'completed' || ((!crawl || result.crawledPages === 1) && completion !== 'Completed.');
  // A run that just finished gets one reaction: delighted when the score went
  // up, alert when it found failures. Decided once the comparison has loaded.
  // Where the two are not alike, as across a new scoring model, a higher score
  // need not be the site's doing, so it does not delight.
  const greet = !fromRun || comparison.loading
    ? undefined
    : comparison.data && (comparison.data.scoreDelta ?? 0) > 0 && pairUnlikeWhy(comparison.data) === null
      ? 'delighted'
      : fixes.some((fix) => fix.status === 'fail')
        ? 'alert'
        : undefined;

  return (
    <IssueTrends auditId={audit.auditId} crawl={crawl} history={history.data}>
    <div className="audit-page">
      <ReportHead
        title={`${audit.domain} · ${result.overallScore}`}
        facts={
          <>
            {audit.startUrl} · {formatDate(audit.startedAt, [comparison.data?.previous.startedAt])} · {result.crawledPages.toLocaleString()} page{result.crawledPages === 1 ? '' : 's'}
            {' · '}
            {rendered ? 'rendered in a browser' : 'not rendered'} · engine {audit.engineVersion ?? 'unknown'} ·{' '}
            {allChecks.all.toLocaleString()} {allChecks.all === 1 ? 'check' : 'checks'}
            {audit.run?.config && ` · settings from ${audit.run.config.file ?? 'the settings files'}`}
          </>
        }
        actions={
          <>
            {exports}
            {more}
            <Link to={rerunHref(audit.startUrl, measured, false, audit.auditId)} className="btn btn-primary" title={RUN_AGAIN_HINT}>
              {RUN_AGAIN}
            </Link>
          </>
        }
      >
        {audit.status !== 'completed' && (
          <p className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px] max-w-[72ch]">
            <Status status="warn" word={completionLabel(result, audit.status)} />
            <span className="text-[var(--color-text-secondary)]">{result.warnings?.[0]}</span>
          </p>
        )}
        {endedAbove && <p className="mt-2 text-[13px] text-[var(--color-text-secondary)] max-w-[90ch]">{ended}</p>}
        {resume}
      </ReportHead>

      <div className="pt-4 empty:hidden">{alerts}</div>

      <ScorePanel
        result={result}
        auditId={audit.auditId}
        missing={missing}
        crawl={crawl}
        comparison={before}
        changes={changes.data?.previousAuditId === against ? changes.data : null}
        history={history.data}
        fixes={fixes}
        arriving={fromRun}
      />

      {detail.data.categoryWeights && (
        <PointsStrip
          categories={result.categoryResults}
          weights={detail.data.categoryWeights}
          fixes={allFixes}
          active={stripCategory}
          onPick={(categoryId) => {
            setParams({ category: categoryId });
            const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
            // The strip stays in view when the queue is too
            if (categoryId) document.getElementById('fix-queue')?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
          }}
        />
      )}

      <CrawlBlockers result={result} auditId={audit.auditId} />

      <FixQueue
        fixes={fixes}
        totalMissing={missing}
        result={measured}
        crawl={crawl}
        auditId={audit.auditId}
        capped={Boolean(result.scoreCap)}
        category={picked}
        ignored={ignored}
        onClearCategory={() => setParams({ category: null })}
        onReveal={(fix) => reveal(fix.ruleId)}
        greet={greet}
      />

      {crawl && <CrawlInBrief auditId={audit.auditId}>{endedAbove ? undefined : ended}</CrawlInBrief>}

      <section aria-labelledby="the-rest" className="pt-8">
      <h2 id="the-rest" className="sr-only">Behind the report</h2>
      <ClosedRows>
        <MeasurementGaps result={result} hint={hint} onShow={(reason) => showChecks({ checks: 'notmeasured', reason })} />
        <DidNotRun result={result} names={ruleMetadata} />
        <WaitingChecks result={result} names={ruleMetadata} resumable={Boolean(detail.data.resume)} />
        <AdvisoryNote result={result} names={ruleMetadata} onShow={() => showChecks({ checks: 'advisory' })} onReveal={reveal} />
        {hasSiteSection(result) && (
          <ClosedRow id="site" title="Site" answer={siteAnswer(result)}>
            <SiteSection result={result} auditId={crawl ? audit.auditId : undefined} bare />
          </ClosedRow>
        )}
        <CustomChecksSection result={result} />
        <ClosedRow id="all-checks" title="All checks" answer={checksAnswer(allChecks)} opens={place ? [`rule-${place.rule.ruleId}`] : []}>
        {/* Pinned under the app bar while the reader is in the list: with a
            category open, the filters used to scroll away with the heading. */}
        <div className="md:sticky top-[var(--header-height)] z-10 py-3 mb-3 flex flex-wrap items-center gap-3 bg-[var(--color-bg)] border-b border-[var(--color-border)]">
          <div className="mr-auto w-64 max-w-full [&_input]:w-full">
            <SearchField value={find} onChange={(next) => show({ find: next })} placeholder="Find a check" label="Find a check by name, id or message" />
          </div>
          <FilterTabs active={filter} counts={counts} onChange={(next) => show({ checks: next === 'all' ? null : next, reason: null })} />
          <button
            type="button"
            className="btn"
            onClick={() => setSections(Object.fromEntries(result.categoryResults.map(({ categoryId }) => [categoryId, someClosed])))}
          >
            {someClosed ? 'Expand all' : 'Collapse all'}
          </button>
        </div>
        {gapReason && (
          <p className="mb-3 text-[13px] text-[var(--color-text-secondary)]">
            Only checks not measured because: {reasonInfo(gapReason).label}.{' '}
            <button type="button" className="underline underline-offset-[3px]" onClick={() => show({ reason: null })}>
              Every reason
            </button>
          </p>
        )}
        {issues && <p className="mb-3 text-[13px] text-[var(--color-text-secondary)]">{issues}</p>}
        {counts[filter] === 0 ? (
          <NoMatchingChecks filter={filter} find={find} onClear={() => show({ checks: null, reason: null, find: null })} />
        ) : (
          <div className="space-y-1">
            {found.map((entry) => (
              <CategorySection
                key={entry.category.categoryId}
                category={entry.category}
                checks={filter === 'all' ? entry.checks : entry.checks.filter((check) => checkState(check) === filter)}
                expanded={isOpen(entry.category.categoryId)}
                onToggle={() => setSections((open) => ({ ...open, [entry.category.categoryId]: !isOpen(entry.category.categoryId) }))}
                ruleMetadata={ruleMetadata}
                multiPage={crawl}
                severalHosts={severalHosts}
                auditId={crawl ? audit.auditId : undefined}
                issueHref={(ruleId) => issueHref(audit.auditId, ruleId)}
              />
            ))}
          </div>
        )}
        </ClosedRow>
        <NumbersNote result={measured} missing={missing} fixCount={fixes.length} engineVersion={audit.engineVersion} />
      </ClosedRows>
      </section>
    </div>
    </IssueTrends>
  );
}

/** "418 checks: 14 fail, 27 warn, 300 pass" */
function checksAnswer(counts: ReturnType<typeof countChecks>): string {
  const parts = [counts.fail > 0 && `${counts.fail} fail`, counts.warn > 0 && `${counts.warn} warn`, `${counts.pass} pass`].filter(Boolean).join(', ');
  return `${counts.all.toLocaleString('en-US')} ${counts.all === 1 ? 'check' : 'checks'}: ${parts}`;
}

/**
 * The report's shape while it loads: the score band and the first queue rows,
 * so the page does not jump when the audit arrives. Shown only after 200ms —
 * a local read is usually faster, and a skeleton that flashes is worse than
 * none.
 */
function ReportSkeleton() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setVisible(true), 200);
    return () => window.clearTimeout(id);
  }, []);
  if (!visible) return <div className="min-h-[60vh]" aria-busy="true" />;
  const bar = 'block bg-[var(--color-bg-hover)] rounded-[2px]';
  return (
    <div className="audit-page" aria-busy="true" aria-label="Loading the audit">
      <div className="pb-4 flex flex-wrap justify-between gap-4 border-b border-[var(--color-border)]">
        <div className="min-w-0 space-y-2">
          <span className={`${bar} w-24 h-6`} /><span className={`${bar} w-96 max-w-full h-3`} />
        </div>
        <div className="flex gap-2">
          <span className={`${bar} w-24 h-8`} /><span className={`${bar} w-24 h-8`} />
        </div>
      </div>
      <div className="grid gap-x-12 gap-y-5 py-5 min-[1100px]:grid-cols-[5fr_6fr] border-b border-[var(--color-border)]">
        <div className="min-w-0 space-y-4">
          <span className={`${bar} w-48 h-14`} /><span className={`${bar} w-[560px] max-w-full h-2`} /><span className={`${bar} w-80 max-w-full h-4`} />
        </div>
        <span className={`${bar} w-full h-[148px]`} />
      </div>
      <div className="pt-7 space-y-3">
        <span className={`${bar} w-64 h-6`} /><span className={`${bar} w-full h-[84px]`} />
      </div>
      <div className="pt-10 space-y-2">
        {[0, 1, 2, 3].map((i) => <span key={i} className={`${bar} w-full h-12`} />)}
      </div>
    </div>
  );
}

/** The filter matched nothing — which is often the best news the page can give */
function NoMatchingChecks({
  filter,
  find,
  onClear,
}: {
  filter: FilterStatus;
  find: string;
  onClear: () => void;
}) {
  // "No failures" is good news and should read like it. "No passing checks" is
  // not, so the same empty state should not congratulate the reader for it.
  const good = !find && (filter === 'fail' || filter === 'warn');
  const label = { all: 'checks', fail: 'fails', warn: 'warnings', pass: 'passing checks', advisory: 'advisory checks', notmeasured: 'unmeasured checks' }[filter];

  return (
    <div className="tbl p-10 text-center">
      <p className="text-base font-semibold mb-1">
        No {label}{find && ` with “${find}”`}
      </p>
      <p className="text-sm mb-4" style={{ color: 'var(--color-text-secondary)' }}>
        {good
          ? 'Nothing in this audit needs attention at that level.'
          : 'Nothing in this audit matched that filter.'}
      </p>
      <button
        type="button"
        onClick={onClear}
        className="btn"
      >
        Show all checks
      </button>
    </div>
  );
}
