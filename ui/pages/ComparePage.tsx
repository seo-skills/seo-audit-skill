/**
 * What changed between two audits.
 *
 * Per rule, not per score: a site where one thing broke and another was fixed
 * has an unchanged score and two things worth knowing about. And per page: which
 * pages changed, how, and what became of each issue on them.
 */

import { Link, useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync, type AsyncState } from '../lib/hooks.js';
import { PageError } from '../components/PageError.js';
import { ScoringModelNote } from '../components/ScoringModelNote.js';
import { getScoreColor } from '../lib/format.js';
import { Status } from '../components/Status.js';
import { AuditPickers } from '../components/compare/AuditPickers.js';
import { ChangedPages } from '../components/compare/ChangedPages.js';
import { IssueChanges } from '../components/compare/IssueChanges.js';
import { SiteFiles } from '../components/compare/SiteFiles.js';
import { Section } from '../components/compare/words.js';
import type { CrawlChanges, RuleChange, StoredComparison } from '../../electron/shared/ipc-types.js';

export function ComparePage() {
  const { id = '', against } = useParams();
  const reads = getReads();
  const comparison = useAsync(() => reads.compare(id, against), [id, against]);
  return <ComparisonView comparison={comparison} against={against} />;
}

/**
 * What the page draws for each state of the read. `against` is the audit the
 * address names to compare with, when it names one.
 */
export function ComparisonView({
  comparison,
  against,
}: {
  comparison: AsyncState<StoredComparison | null>;
  against?: string;
}) {
  if (comparison.serverGone) return <PageError kind="server-gone" onRetry={comparison.reload} />;
  if (comparison.stale) return <PageError kind="stale-session" />;
  if (comparison.error) {
    if (comparison.error.includes('previous')) return <NothingToCompare />;
    return <PageError kind="not-found" message={comparison.error} />;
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
    // has no earlier audit.
    if (against === undefined) return <NothingToCompare />;
    return <PageError kind="not-found" message="Choose a stored audit of the same domain to compare against." />;
  }

  const { current, previous, scoreDelta, categoryDeltas, engineChanged, scoringModelChanged, comparable, notices, rules } = comparison.data;
  // The scoring model has a note of its own, which says what it means
  const runDifferences = comparison.data.runDifferences.filter((difference) => !scoringModelChanged || difference.option !== 'scoring model');
  const moved = categoryDeltas.filter((delta) => delta.delta !== 0);
  const fixed = rules.improved.filter((change) => change.fixed !== false);
  const unseen = rules.improved.filter((change) => change.fixed === false);

  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6 py-4">
      <nav className="text-[13px] text-[var(--color-text-muted)]">
        <Link to={`/audits/${current.auditId}`} className="hover:text-[var(--color-text)]">
          ← back to the audit
        </Link>
      </nav>

      <header className="mt-4">
        <h1 className="text-xl leading-7 font-semibold">{current.domain}</h1>
        <div className="mt-3">
          <AuditPickers current={current} previous={previous} />
        </div>
        <div className="flex items-baseline gap-3 mt-4 figure">
          <span className="text-3xl font-medium" style={{ color: getScoreColor(previous.overallScore) }}>
            {previous.overallScore}
          </span>
          <span className="text-[var(--color-text-muted)]">→</span>
          <span className="text-3xl font-medium" style={{ color: getScoreColor(current.overallScore) }}>
            {current.overallScore}
          </span>
          {/* Across a change of scoring model the deltas are partly the model's,
              so they lose the colour that reads as better or worse */}
          <Delta value={scoreDelta} muted={scoringModelChanged || !comparable} />
        </div>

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
                </li>
              ))}
            </ul>
          </div>
        )}
      </header>

      <PageChanges auditId={current.auditId} previousAuditId={previous.auditId} />

      {moved.length > 0 && (
        <Section title="Categories that moved">
          <table className="tbl text-[13px] max-w-[640px]">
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
    </div>
  );
}

/** The page-level half, read by itself: it is the larger read, and the scores need not wait for it */
function PageChanges({ auditId, previousAuditId }: { auditId: string; previousAuditId: string }) {
  const changes = useAsync(() => getReads().compareChanges(auditId, previousAuditId), [auditId, previousAuditId]);
  if (changes.error) {
    return (
      <p role="alert" className="mt-10 text-[13px]" style={{ color: 'var(--color-fail)' }}>
        The page changes could not be read: {changes.error}{' '}
        <button type="button" className="underline underline-offset-[3px]" onClick={changes.reload}>
          Try again
        </button>
      </p>
    );
  }
  if (!changes.data) return <p className="mt-10 text-[13px] text-[var(--color-text-muted)]">Comparing the pages…</p>;
  return <PageChangesView changes={changes.data} />;
}

export function PageChangesView({ changes }: { changes: CrawlChanges }) {
  return (
    <>
      <ChangedPages changes={changes} />
      <IssueChanges changes={changes} />
      {changes.pageFacts && <SiteFiles site={changes.site} />}
    </>
  );
}

/**
 * The first audit of a site has nothing to compare against. That is not a
 * failure, so it does not get a failure's heading.
 */
function NothingToCompare() {
  return (
    <PageError
      kind="not-found"
      title="Nothing to compare yet"
      message="No audit of this site was stored before this one. Run it again after a change, then compare the new audit with it."
    />
  );
}

/** A setting that is on or off, in the run form's words rather than JavaScript's */
const settingValue = (value: string): string => (value === 'true' ? 'on' : value === 'false' ? 'off' : value);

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
