/**
 * One stored audit, as the Fix Brief (DESIGN.md).
 *
 * It opens on the score: the number, the meter, the next grade and what the
 * score did not count, with what changed since the last run beside it. Then
 * every fix from 01 in the order that returns the most points, with no fix
 * singled out above the rest; where those points went, what could not be
 * measured, and every check. The action bar keeps one orange button, Run
 * again; export and delete sit in menus.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { getHost, getReads, getRuns } from '../lib/api-client.js';
import { getAPI } from '../lib/ipc-client.js';
import { useAsync, usePolling } from '../lib/hooks.js';
import { useAddress } from '../lib/useAddress.js';
import { useEntryState } from '../lib/useEntryState.js';
import { entryName, readEntry } from '../lib/entry-store.js';
import { jumpTo } from '../lib/navigation.js';
import { checksOf, checkState, countChecks, isFilterStatus, matchesCheck, type FilterStatus } from '../lib/checks.js';
import { startFailure } from '../hooks/useAudit.js';
import { PageError, readFailure } from '../components/PageError.js';
import { coversSeveralHosts } from '../../src/pages/page-label.js';
import type { AuditDetail } from '../../src/dashboard/contract.js';
import type { AuditResult } from '../../src/types.js';
import { CategorySection } from '../components/CategorySection.js';
import { advisoryReadings } from '../../src/scoring/rule-tally.js';
import { FilterTabs } from '../components/FilterTabs.js';
import { SearchField } from '../components/SearchField.js';
import { ConfirmDelete } from '../components/ConfirmDelete.js';
import { NothingAudited, nothingAudited } from '../components/NothingAudited.js';
import { RunningAudit } from '../components/RunningAudit.js';
import { formatDate } from '../lib/format.js';
import { SiteSection } from '../components/SiteSection.js';
import { CustomChecksSection } from '../components/CustomChecksSection.js';
import { ScoringModelNews } from '../components/ScoringModelNews.js';
import { SectionLinks } from '../components/SectionLinks.js';
import { ScorePanel } from '../components/ScorePanel.js';
import { FixQueue } from '../components/FixQueue.js';
import { PointsStrip } from '../components/PointsStrip.js';
import { MeasurementGaps, NumbersNote } from '../components/ReportNotes.js';
import { AuditBar } from '../components/site-views/AuditNav.js';
import { IssueTrends, useIssueHistory } from '../components/site-views/IssueTrends.js';
import { Menu } from '../components/Menu.js';
import { Status } from '../components/Status.js';
import { CATEGORY_NAMES, missingPoints, rankedFixes } from '../lib/fixes.js';
import { advisoryCount, completionLabel, coverageText, notMeasuredByReason, reasonInfo, renderHint, rerunHref, runSummary } from '../lib/audit-state.js';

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

export function AuditDetailPage() {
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
  const running = status === 'running';
  usePolling(detail.reload, RUNNING_REFRESH_MS, running);

  // Null for the first audit of a site: it has nothing to compare with, which
  // is not an error. One that is still running is not compared: its few pages
  // read as a site that got worse.
  const comparison = useAsync(
    () => (status === undefined || running ? Promise.resolve(undefined) : reads.compare(id)),
    [id, status]
  );
  // Every check over the site's audits, in one read. Asked for beside the report, not after it.
  const history = useIssueHistory(id, !running);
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

  // Opening the category and jumping to the check are one action in two
  // renders: the element does not exist until React has opened the category.
  const [pendingReveal, setPendingReveal] = useState<string | null>(null);
  /** The check the address already names, so that naming it is not taken for a request to go there */
  const revealed = useRef<string | null>(null);

  const reveal = useCallback(
    (ruleId: string) => {
      const category = detail.data?.result.categoryResults.find((c) => c.results.some((r) => r.ruleId === ruleId));
      const rule = category?.results.find((r) => r.ruleId === ruleId);
      if (!category || !rule) return;
      // A filter that hides the check would make the jump find nothing
      const name = detail.data?.ruleMetadata[ruleId]?.name;
      setParams({ checks: null, reason: null, ...(!matchesCheck(rule, { find, reason: null }, name) && { find: null }) });
      setSections((open) => ({ ...open, [category.categoryId]: true }));
      setPendingReveal(ruleId);
    },
    [detail.data, find, setParams, setSections]
  );

  useLayoutEffect(() => {
    if (pendingReveal === null) return;
    if (!jumpTo(`rule-${pendingReveal}`, { block: 'center' })) return;
    setPendingReveal(null);
    // The address names what is on screen, so it can be shared or reloaded.
    // Through the router: replacing the address behind its back lost the step
    // Back needs, and in the desktop app the whole route is in the hash.
    revealed.current = `#rule-${pendingReveal}`;
    void navigate({ search: location.search, hash: `rule-${pendingReveal}` }, { replace: true, state: location.state });
  });

  // A check the list does not draw is not waited for, or it would take the
  // screen whenever it did come up
  useEffect(() => {
    if (pendingReveal === null) return;
    const timer = window.setTimeout(() => setPendingReveal(null), 1000);
    return () => window.clearTimeout(timer);
  }, [pendingReveal]);

  // A link straight to a check has to open the category that holds it. Coming
  // back to a place that was left does not: the place is what was left.
  const [comingBack] = useState(() => readEntry(entryName(location.key, location.pathname)).scroll !== undefined);
  useEffect(() => {
    if (!detail.data || !location.hash.startsWith('#rule-') || revealed.current === location.hash) return;
    const first = revealed.current === null;
    revealed.current = location.hash;
    if (!(first && comingBack)) reveal(decodeURIComponent(location.hash.slice('#rule-'.length)));
  }, [detail.data, location.hash, comingBack, reveal]);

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
  if (!detail.data) return <ReportSkeleton />;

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
    checks: entry.checks.filter((check) => matchesCheck(check, { find, reason: gapReason }, ruleMetadata[check.ruleId]?.name)),
  }));
  // Of what was searched for, so a tab's number is the number of checks under it
  const counts = countChecks(found.flatMap((entry) => entry.checks));
  const allChecks = countChecks(checks.flatMap((entry) => entry.checks));
  const filtering = filter !== 'all' || find !== '' || gapReason !== null;
  const isOpen = (categoryId: string) => sections[categoryId] ?? filtering;
  const someClosed = found.some((entry) => entry.checks.length > 0 && !isOpen(entry.category.categoryId));
  /** Another selection of checks opens its categories again */
  const show = (next: Parameters<typeof setParams>[0]) => {
    setParams(next);
    setSections(NO_SECTIONS);
  };
  const showChecks = (next: Parameters<typeof setParams>[0]) => {
    show({ reason: null, find: null, ...next });
    jumpTo('all-checks');
  };

  // One per check, not one per page
  const advisory = advisoryCount(result);
  const notMeasuredRules = notMeasuredByReason(result).reduce((sum, group) => sum + group.ruleIds.length, 0);
  const scoredRules = allChecks.fail + allChecks.warn + allChecks.pass;
  const pageResults = result.categoryResults.reduce(
    (sum, category) => ({
      pass: sum.pass + category.passCount,
      warn: sum.warn + category.warnCount,
      fail: sum.fail + category.failCount,
      notMeasured: sum.notMeasured + (category.notMeasuredCount ?? 0),
    }),
    { pass: 0, warn: 0, fail: 0, notMeasured: 0 }
  );
  const advisoryResults = result.categoryResults.reduce((sum, category) => sum + advisoryReadings(category), 0);
  const onPages = {
    all: pageResults.fail + pageResults.warn + pageResults.pass + advisoryResults + pageResults.notMeasured,
    fail: pageResults.fail,
    warn: pageResults.warn,
    pass: pageResults.pass,
    advisory: advisoryResults,
    notmeasured: pageResults.notMeasured,
  };
  const missing = missingPoints(allFixes);
  const crawl = result.crawledPages > 1;
  const severalHosts = coversSeveralHosts(result);
  // A stored audit keeps its run options on the audit row, not on the result;
  // reading only `result.run` lost them, so "Run again" dropped the render.
  const measured = result.run ? result : { ...result, ...(audit.run && { run: audit.run }) };
  const rendered = Boolean(measured.run?.measureCwv);
  const coverage = coverageText(result);
  const hintText = renderHint(measured, true);
  const hint = hintText ? { text: hintText, href: rerunHref(audit.startUrl, measured, true, audit.auditId) } : null;
  const picked = stripCategory ? { id: stripCategory, name: CATEGORY_NAMES[stripCategory] ?? stripCategory } : null;
  // A run that just finished gets one reaction: delighted when the score went
  // up, alert when it found failures. Decided once the comparison has loaded.
  // Across a new scoring model a higher score may be the model's doing, so it
  // does not delight.
  const greet = !fromRun || comparison.loading
    ? undefined
    : (comparison.data?.scoreDelta ?? 0) > 0 && !comparison.data?.scoringModelChanged
      ? 'delighted'
      : fixes.some((fix) => fix.status === 'fail')
        ? 'alert'
        : undefined;

  return (
    <IssueTrends auditId={audit.auditId} crawl={crawl} history={history.data}>
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6">
      <AuditBar auditId={audit.auditId} domain={audit.domain} current="report" crawl={crawl}>
        {comparison.data === null && !comparison.loading && !comparison.error ? (
          <span className="px-3 text-[13px] text-[var(--color-text-muted)]">First audit of this site</span>
        ) : (
          <Link to={`/compare/${audit.auditId}`} className="btn btn-ghost">
            Compare with previous
          </Link>
        )}
        {exports}
        {more}
        <Link to={rerunHref(audit.startUrl, measured, false, audit.auditId)} className="btn btn-primary">
          Run again
        </Link>
      </AuditBar>

      {alerts}

      <header className="pt-1 pb-5 border-b border-[var(--color-border)]">
        <h1 data-title={`${audit.domain} · ${result.overallScore}`} className="text-xl leading-7 font-semibold [overflow-wrap:anywhere]">
          {audit.domain}
        </h1>
        <p className="mt-1 figure text-xs text-[var(--color-text-muted)] [overflow-wrap:anywhere]">
          {audit.startUrl} · {formatDate(audit.startedAt, [comparison.data?.previous.startedAt])} · {result.crawledPages.toLocaleString()} page{result.crawledPages === 1 ? '' : 's'}
          {' · '}
          {rendered ? 'rendered in a browser' : 'not rendered'} · engine {audit.engineVersion ?? 'unknown'} ·{' '}
          {allChecks.all.toLocaleString()} checks
          {audit.run?.config && ` · settings from ${audit.run.config.file ?? 'the settings files'}`}
        </p>
        {audit.status !== 'completed' && (
          <p className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px] max-w-[72ch]">
            <Status status="warn" word={completionLabel(result, audit.status)} />
            <span className="text-[var(--color-text-secondary)]">{result.warnings?.[0]}</span>
          </p>
        )}
        {resume}
        <SectionLinks />
      </header>

      <ScoringModelNews comparison={comparison.data} auditId={audit.auditId} />

      <ScorePanel
        result={result}
        auditId={audit.auditId}
        missing={missing}
        scored={scoredRules}
        notMeasured={notMeasuredRules}
        advisory={advisory}
        comparison={comparison.data && !nothingAudited(comparison.data.previous) ? comparison.data : null}
        completion={runSummary(result, audit.status)}
        coverageBelow={coverage !== null}
        onReveal={reveal}
        onShowAdvisory={() => showChecks({ checks: 'advisory' })}
        hint={hint}
        fixes={fixes}
        arriving={fromRun}
      />

      <FixQueue
        fixes={fixes}
        totalMissing={missing}
        result={result}
        crawl={crawl}
        auditId={audit.auditId}
        capped={Boolean(result.scoreCap)}
        category={picked}
        ignored={ignored}
        onClearCategory={() => setParams({ category: null })}
        severalHosts={severalHosts}
        onReveal={(fix) => reveal(fix.ruleId)}
        greet={greet}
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
            if (categoryId) document.getElementById('fix-queue')?.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
          }}
        />
      )}

      <MeasurementGaps
        result={result}
        advisory={advisory}
        onShow={(what) => showChecks({ checks: what.state, reason: 'reason' in what ? what.reason : null })}
      />

      <div className="pt-10 empty:hidden">
        <SiteSection result={result} auditId={crawl ? audit.auditId : undefined} />
      </div>

      <section aria-labelledby="all-checks" className="pt-10">
        {/* Pinned under the app bar while the reader is in the list: with a
            category open, the filters used to scroll away with the heading. */}
        <div className="md:sticky top-[var(--header-height)] z-10 -mx-4 md:-mx-6 px-4 md:px-6 py-3 mb-3 flex flex-wrap items-center gap-3 bg-[var(--color-bg)] border-b border-[var(--color-border)]">
          <h2 id="all-checks" className="text-xl leading-7 font-semibold tracking-[-0.01em] mr-auto">All checks</h2>
          <div className="w-52 [&_input]:w-full">
            <SearchField value={find} onChange={(next) => show({ find: next })} placeholder="Find a check" label="Find a check by name, id or message" />
          </div>
          <FilterTabs active={filter} counts={counts} onPages={crawl && find === '' && gapReason === null ? onPages : undefined} onChange={(next) => show({ checks: next === 'all' ? null : next, reason: null })} />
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
        {crawl && (
          <p className="mb-3 figure text-xs text-[var(--color-text-muted)]">
            Counted once per check; the small numbers count it on each page. Page by page, over {result.crawledPages.toLocaleString()} pages: {pageResults.fail.toLocaleString()} fails ·{' '}
            {pageResults.warn.toLocaleString()} warnings · {pageResults.pass.toLocaleString()} passes · {pageResults.notMeasured.toLocaleString()} not measured
          </p>
        )}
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
              />
            ))}
          </div>
        )}
      </section>

      <CustomChecksSection result={result} />

      <NumbersNote result={measured} missing={missing} fixCount={fixes.length} engineVersion={audit.engineVersion} />
    </div>
    </IssueTrends>
  );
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
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6" aria-busy="true" aria-label="Loading the audit">
      <div className="py-4 flex justify-end gap-2">
        <span className={`${bar} w-24 h-8`} /><span className={`${bar} w-24 h-8`} />
      </div>
      <div className="pb-5 border-b border-[var(--color-border)] space-y-2">
        <span className={`${bar} w-48 h-6`} /><span className={`${bar} w-96 max-w-full h-3`} />
      </div>
      <div className="grid lg:grid-cols-[8fr_4fr] border-b border-[var(--color-border)]">
        <div className="min-w-0 py-7 lg:pr-12 space-y-4">
          <span className={`${bar} w-16 h-3`} /><span className={`${bar} w-48 h-14`} /><span className={`${bar} w-[560px] max-w-full h-2`} /><span className={`${bar} w-80 max-w-full h-4`} />
        </div>
        <div className="min-w-0 py-7 lg:pl-8 space-y-2">
          {[0, 1, 2, 3].map((i) => <span key={i} className={`${bar} w-full h-4`} />)}
        </div>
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
