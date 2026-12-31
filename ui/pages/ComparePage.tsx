/**
 * What changed between two audits.
 *
 * Per rule, not per score: a site where one thing broke and another was fixed
 * has an unchanged score and two things worth knowing about. And per page: which
 * pages changed, how, and what became of each issue on them.
 */

import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync, type AsyncState } from '../lib/hooks.js';
import { STAY, jumpTo } from '../lib/navigation.js';
import { rerunHref } from '../lib/audit-state.js';
import { AuditBar } from '../components/site-views/AuditNav.js';
import { nothingAudited } from '../components/NothingAudited.js';
import { PageError, readFailure } from '../components/PageError.js';
import { ScoringModelNote } from '../components/ScoringModelNote.js';
import { formatDate, getScoreColor } from '../lib/format.js';
import { Status } from '../components/Status.js';
import { AuditPickers, PickEarlier } from '../components/compare/AuditPickers.js';
import { CHANGED_PAGES, ChangedPages } from '../components/compare/ChangedPages.js';
import { IssueChanges } from '../components/compare/IssueChanges.js';
import { PanelHost } from '../components/page-panel/PagePanel.js';
import { SiteFiles } from '../components/compare/SiteFiles.js';
import { SITE_FINDINGS, SiteFindings } from '../components/compare/SiteFindings.js';
import { Section, count } from '../components/compare/words.js';
import type { AuditSummaryDto, CrawlChanges, RuleChange, StoredComparison } from '../../electron/shared/ipc-types.js';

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
        <div className="max-w-[var(--content-max-width)] mx-auto p-6 text-sm" style={{ color: 'var(--color-text-muted)' }}>
          Comparing…
        </div>
      );
    }
    // The read answered, and with no comparison: that is an answer, not a
    // read still on its way. With no audit named to compare against, the site
    // has no earlier audit of the same kind.
    if (against === undefined) return <NothingToCompare auditId={auditId} />;
    return <PageError kind="not-found" title="These two cannot be compared" message="Choose a stored audit of the same domain to compare against." links={back} />;
  }

  const { current, previous, scoreDelta, categoryDeltas, engineChanged, scoringModelChanged, comparable, notices, rules } = comparison.data;
  // The scoring model has a note of its own, which says what it means
  const runDifferences = comparison.data.runDifferences.filter((difference) => !scoringModelChanged || difference.option !== 'scoring model');
  const moved = categoryDeltas.filter((delta) => delta.delta !== 0);
  const fixed = rules.improved.filter((change) => change.fixed !== false);
  const empty = [previous, current].filter(nothingAudited);
  const unseen = rules.improved.filter((change) => change.fixed === false);

  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6 pb-10">
      <AuditBar auditId={current.auditId} domain={current.domain} current={null} crawl={current.pagesAudited !== 1}>
        <RunAgain auditId={current.auditId} startUrl={current.startUrl} />
      </AuditBar>

      <header className="pt-1">
        <h1 data-title={`Compare ${current.domain}`} className="text-xl leading-7 font-semibold">Compare two audits of {current.domain}</h1>
        <div className="mt-3">
          <AuditPickers current={current} previous={previous} />
        </div>
        <div className="flex items-baseline gap-3 mt-4 figure">
          <Score audit={previous} />
          <span className="text-[var(--color-text-muted)]">→</span>
          <Score audit={current} />
          {/* Across a change of scoring model the deltas are partly the model's,
              so they lose the colour that reads as better or worse */}
          {empty.length === 0 && scoreDelta !== null && <Delta value={scoreDelta} muted={scoringModelChanged || !comparable} />}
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
            <ScoringModelNote comparison={comparison.data} />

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
                  <span className="text-[var(--color-text-secondary)]">These audits covered different amounts of the site</span>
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
                      {notice.material && <Status status="warn" word="Not like for like" />} {notice.message}
                      {notice.instead && (
                        <>
                          {' '}
                          <Link to={`/compare/${notice.instead.current}/${notice.instead.previous}`} className="underline underline-offset-[3px]">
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

      {/* What got worse first, then the pages it is on */}
      {empty.length === 0 && (
        <PageChanges
          auditId={current.auditId}
          previousAuditId={previous.auditId}
          pageLimits={runDifferences.find(({ option }) => option === 'page limit')}
        >
          <Section title="Checks that changed" note="Each check by its worst result on the site. A check that still fails somewhere is not listed, however many pages moved: those are counted above.">
            <div className="space-y-6">
              <RuleChangeList title="Regressed" tone="fail" changes={rules.regressed} />
              <RuleChangeList title="Improved" tone="pass" changes={fixed} earlier />
              <RuleChangeList
                title="Not seen this time, not fixed"
                tone="muted"
                changes={unseen}
                earlier
                note="The pages that had these are gone, were not crawled or were not measured this time."
              />
              <RuleChangeList title="New in this audit" tone="muted" changes={rules.added} />
              <RuleChangeList title="No longer measured" tone="muted" changes={rules.removed} note="Neither fixed nor worse." />
              {rules.regressed.length === 0 && rules.improved.length === 0 && rules.added.length === 0 && rules.removed.length === 0 && (
                <p className="text-[13px] text-[var(--color-text-muted)]">No rule changed status between these two audits.</p>
              )}
            </div>
          </Section>

          {moved.length > 0 && (
            <Section title="Categories that moved">
              <table className="tbl text-[13px] max-w-[640px]" aria-label="Categories that moved">
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col" className="num">Before</th>
                    <th scope="col" className="num">After</th>
                    <th scope="col" className="num">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {moved
                    .slice()
                    .sort((a, b) => a.delta - b.delta)
                    .map((delta) => (
                      <tr key={delta.categoryId}>
                        <td>{delta.categoryName}</td>
                        <td className="num figure">{delta.previousScore}</td>
                        <td className="num figure">{delta.currentScore}</td>
                        <td className="num figure">
                          <Delta value={delta.delta} muted={scoringModelChanged || !comparable} />
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </Section>
          )}
        </PageChanges>
      )}
    </div>
  );
}

/**
 * The page-level half, read by itself: it is the larger read, and the scores
 * need not wait for it. `children` is what the first read already has, shown
 * between the issues and the pages they are on.
 */
function PageChanges({ auditId, previousAuditId, pageLimits, children }: { auditId: string; previousAuditId: string; pageLimits?: PageLimits; children: ReactNode }) {
  const changes = useAsync(() => getReads().compareChanges(auditId, previousAuditId), [auditId, previousAuditId]);
  if (changes.data) {
    return (
      <PageChangesView changes={changes.data} pageLimits={pageLimits}>
        {children}
      </PageChangesView>
    );
  }
  return (
    <>
      {changes.error ? (
        <p role="alert" className="mt-10 text-[13px]" style={{ color: 'var(--color-fail)' }}>
          The page changes could not be read: {changes.error}{' '}
          <button type="button" className="underline underline-offset-[3px]" onClick={changes.reload}>
            Try again
          </button>
        </p>
      ) : (
        <p className="mt-10 text-[13px] text-[var(--color-text-muted)]">Comparing the pages…</p>
      )}
      {children}
    </>
  );
}

type PageLimits = { previous: string; current: string };

export function PageChangesView({ changes, pageLimits, children }: { changes: CrawlChanges; pageLimits?: PageLimits; children?: ReactNode }) {
  return (
    <>
      <ChangeCounts changes={changes} />
      <SiteFindings changes={changes} />
      <IssueChanges changes={changes} />
      {children}
      <ChangedPages changes={changes} pageLimits={pageLimits} />
      {changes.pageFacts && <SiteFiles site={changes.site} />}
    </>
  );
}

/** What there is to read below, in one line; each number leads to its pages */
function ChangeCounts({ changes: { pages, siteFindings } }: { changes: CrawlChanges }) {
  const { kinds } = pages;
  const lines = [
    { kind: 'issues-appeared', words: ['page with an issue that appeared', 'pages with an issue that appeared'] },
    { kind: 'issues-resolved', words: ['page with an issue resolved', 'pages with an issue resolved'] },
    { kind: 'gone', words: ['URL that is no longer a page', 'URLs that are no longer pages'] },
    { kind: 'new', words: ['new URL', 'new URLs'] },
    { kind: 'not-seen', words: ['URL not crawled this time', 'URLs not crawled this time'] },
  ] as const;
  const shown = lines.filter(({ kind }) => kinds[kind] > 0);
  const site = (['appeared', 'resolved'] as const).map((fate) => ({ fate, n: siteFindings.filter(({ change }) => change === fate).length })).filter(({ n }) => n > 0);
  if (shown.length + site.length === 0) return null;
  return (
    <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-1 text-[13px]" aria-label="What changed, in numbers">
      {site.map(({ fate, n }) => (
        <li key={fate}>
          <button type="button" onClick={() => jumpTo(SITE_FINDINGS)} className="underline-offset-[3px] hover:underline">
            <span className="figure font-medium">{count(n)}</span>{' '}
            <span className="text-[var(--color-text-secondary)]">{`${n === 1 ? 'site finding' : 'site findings'} ${fate === 'appeared' ? 'that appeared' : 'resolved'}`}</span>
          </button>
        </li>
      ))}
      {shown.map(({ kind, words }) => (
        <li key={kind}>
          <Link to={{ search: `?kind=${kind}` }} state={STAY} onClick={(event) => !event.metaKey && !event.ctrlKey && !event.shiftKey && jumpTo(CHANGED_PAGES)} className="underline-offset-[3px] hover:underline">
            <span className="figure font-medium">{count(kinds[kind])}</span>{' '}
            <span className="text-[var(--color-text-secondary)]">{words[kinds[kind] === 1 ? 0 : 1]}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Runs the later audit again with its own settings, which are on the audit and not in the comparison */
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
    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void go()}>
      Run again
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

const Score = ({ audit }: { audit: AuditSummaryDto }) =>
  nothingAudited(audit) ? (
    <span className="text-3xl font-medium text-[var(--color-text-muted)]" aria-label="no score">–</span>
  ) : (
    <span className="text-3xl font-medium" style={{ color: getScoreColor(audit.overallScore) }}>
      {audit.overallScore}
    </span>
  );

/** A score change; `muted` drops the better/worse colour when the change is not the site's alone */
export function Delta({ value, muted = false }: { value: number; muted?: boolean }) {
  if (value === 0) return <span style={{ color: 'var(--color-text-muted)' }}>no change</span>;
  const up = value > 0;
  return (
    <span style={{ color: muted ? 'var(--color-text-muted)' : up ? 'var(--color-pass)' : 'var(--color-fail)' }}>
      {up ? '▲' : '▼'} {Math.abs(value)}
    </span>
  );
}

function RuleChangeList({
  title,
  tone,
  changes,
  note,
  earlier = false,
}: {
  title: string;
  tone: 'pass' | 'fail' | 'muted';
  changes: RuleChange[];
  note?: string;
  /** The messages are what the earlier audit found, so they are said to be */
  earlier?: boolean;
}) {
  if (changes.length === 0) return null;

  const color = tone === 'pass' ? 'var(--color-pass)' : tone === 'fail' ? 'var(--color-fail)' : 'var(--color-text)';

  return (
    <div>
      <h3 className="text-sm font-semibold" style={{ color }}>
        {title} ({changes.length})
      </h3>
      {note && <p className="text-[13px] text-[var(--color-text-secondary)]">{note}</p>}
      <ul className="tbl mt-2 text-[13px]">
        {changes.map((change) => (
          <li key={change.ruleId} className="px-3 py-2 border-b border-[var(--color-border)] last:border-b-0">
            <div className="flex items-baseline gap-x-3 gap-y-1 flex-wrap">
              <span className="font-medium">{change.ruleName}</span>
              <code className="text-xs text-[var(--color-text-muted)]">{change.ruleId}</code>
              <span className="text-xs text-[var(--color-text-muted)]">
                {change.from ?? '—'} → {change.to ?? '—'}
                {change.totalPages > 1 && change.affectedPages > 0 && ` · ${change.affectedPages} of ${change.totalPages} pages`}
              </span>
            </div>
            {(change.whyNotMeasured ?? change.message) && (
              <p className="mt-0.5 text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
                {earlier && !change.whyNotMeasured && <span className="text-[var(--color-text-muted)]">Before: </span>}
                {change.whyNotMeasured ?? change.message}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
