/**
 * The score, as the first thing on the report (DESIGN.md, R3).
 *
 * At the left a plain number with its grade, how it moved since the audit
 * before, the meter, and the next grade in the fix queue's terms. A binding cap
 * stands in place of the next grade, with what lifts it, because nothing in the
 * queue moves the score until it is gone. Under it, what changed page by page,
 * each number the length of the list it opens in Compare. At the right the
 * score crawl by crawl, once there are two to join.
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AuditResult } from '../../src/types.js';
import type { CrawlChanges, StoredComparison } from '../../src/dashboard/contract.js';
import type { RuleHistoryDto } from '../../electron/shared/ipc-types.js';
import { sharesMinute } from '@core/shared/shared-minute.js';
import { getScoreColor, getScoreLabel } from '../lib/format.js';
import { apart, passedOver, whyApart } from '../lib/issue-history.js';
import { NOTHING_FIXED, pairUnlikeWhy } from '../lib/score-change.js';
import { compareHref, reportHref } from '../lib/site-view-links.js';
import { ScoreMoved } from './AuditList.js';
import { ONLY_MEASURED, measuredOf, measuredRules, onlyMeasured, onlyMeasurementMoved } from './compare/Measured.js';
import { ScoreMeter } from './ScoreMeter.js';
import { Status } from './Status.js';
import { FixText } from './FixText.js';
import { RowLink } from './ReportHead.js';
import { PAGES, TrendLine, amount, type TrendPoint } from './charts/index.js';
import { PARTIAL_SCORE, checksNotRun } from '../../src/reporters/interrupted.js';
import { capHeadline, nextGradeLine, type Fix } from '../lib/fixes.js';
import { CHANGE_KINDS, noLongerChecked, ownIssues } from '../../src/storage/audits-db/crawl-diff-model.js';
import { rowUnit } from '../lib/url-counts.js';
import { describeScoringModelChange } from '../../src/storage/audits-db/scoring-model.js';
import './report.css';

interface ScorePanelProps {
  result: AuditResult;
  auditId: string;
  missing: number;
  crawl: boolean;
  /** Undefined while it is read; null when there is no audit of its kind before it */
  comparison: StoredComparison | null | undefined;
  /** The same two audits, page by page */
  changes: CrawlChanges | null;
  /** The site's audits of this kind, up to this one */
  history: RuleHistoryDto | null;
  /** The fix queue, in order: the next grade is said in its terms */
  fixes: Fix[];
  /** Straight from a run: the meter fills once */
  arriving?: boolean;
}

/** "14:41" on the same day, with its seconds in the same minute, "Nov 17" otherwise */
function when(iso: string, reference: string): string {
  const date = new Date(iso);
  const sameDay = new Date(reference).toDateString() === date.toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', ...(sharesMinute(iso, [reference]) && { second: '2-digit' }) })
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * The score of each audit of the site, this one last. An interrupted one has the
 * score of a part of the site, so only this audit's own is a point, joined to none.
 * One that a later audit passed over is no point either: Compare holds nothing
 * against it, and the line would fall or rise by how much was read.
 */
export function scorePoints(history: Pick<RuleHistoryDto, 'audits'> | null, auditId: string): TrendPoint[] {
  const left = passedOver(history?.audits ?? []);
  const audits = (history?.audits ?? []).filter((audit) => (!audit.partial || audit.auditId === auditId) && !left.has(audit.auditId));
  const last = audits.at(-1)?.startedAt ?? '';
  return audits.map((audit) => ({
    id: audit.auditId,
    label: audit.auditId === auditId ? new Date(audit.startedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : when(audit.startedAt, last),
    value: audit.score,
    to: reportHref(audit.auditId),
    note: amount(audit.pages, PAGES),
    ...(audit.partial ? { apart: 'interrupted, so it read a part of the site' } : apart(audit) && { apart: whyApart(audit), apartShort: apartName(audit) }),
  }));
}

/** What a break in the line is called on the chart; its tip says all of it */
const apartName = ({ since }: RuleHistoryDto['audits'][number]): string => (since?.scoringModelChanged && since.scoringVersions.current !== null ? `model ${since.scoringVersions.current}` : 'other settings');

/** Which crawls the line leaves out for reading far less, or null */
export function leftOutNote(history: Pick<RuleHistoryDto, 'audits'> | null): string | null {
  const left = passedOver(history?.audits ?? []);
  const audits = (history?.audits ?? []).filter(({ auditId }) => left.has(auditId));
  if (audits.length === 0) return null;
  const last = history!.audits.at(-1)!.startedAt;
  const named = audits.slice(0, 2).map((audit) => `${when(audit.startedAt, last)} (${amount(audit.pages, PAGES)})`);
  const more = audits.length - named.length;
  return `Without ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}: read too little of the site`;
}

export function ScorePanel({ result, auditId, missing, crawl, comparison, changes, history, fixes, arriving }: ScorePanelProps) {
  const { interrupted, scoreCap: cap } = result;
  const binding = cap?.caps[0];
  // The bar shows the exact score; under a cap it shows the score that holds
  const exact = cap ? result.overallScore : 100 - missing;
  const points = scorePoints(history, auditId);
  const drawn = points.filter(({ value }) => value !== null).length > 1;
  const leftOut = leftOutNote(history);
  const trend = `Score, last ${points.length} ${crawl ? 'crawls' : 'audits of one page'}`;

  return (
    <section aria-label="Score" className={`grid gap-x-12 gap-y-5 pt-5 ${drawn ? 'min-[1100px]:grid-cols-[5fr_6fr]' : ''}`}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className="flex items-baseline gap-1">
            <span className="figure text-[56px] leading-[56px] font-medium tracking-[-0.03em]" style={{ color: getScoreColor(result.overallScore) }}>
              {result.overallScore}
            </span>
            <span className="figure text-lg text-[var(--color-text-muted)]">/100</span>
          </span>
          <span className="text-xl leading-7 font-semibold">{getScoreLabel(result.overallScore)}</span>
          {comparison && <Moved comparison={comparison} changes={changes} />}
          {interrupted && <Status status="warn" word="Interrupted" />}
        </div>
        <div className="mt-3 max-w-[560px]">
          <ScoreMeter value={exact} score={result.overallScore} size="lg" animate={arriving} />
        </div>
        {!cap && <p className="mt-2 text-sm text-[var(--color-text-secondary)] max-w-[60ch]">{nextGradeLine(exact, fixes)}</p>}
        {cap && binding && (
          <div className="mt-3 max-w-[60ch]">
            <div className="flex flex-wrap items-center gap-3">
              <Status status="fail" word="Holds the score" />
              <span className="label">
                Capped at {binding.ceiling} · <span className="figure">{cap.uncappedScore}</span> without it
              </span>
            </div>
            <p className="mt-1 text-base leading-6 font-semibold">
              <FixText text={capHeadline(binding)} />
            </p>
            <p className="mt-1 text-[13px] text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">{binding.reason}</p>
          </div>
        )}
        {interrupted && (
          <p className="mt-2 text-[13px] text-[var(--color-text-secondary)] max-w-[60ch]">
            {interrupted.skippedRules.length > 0 ? (
              <>
                <RowLink to="did-not-run">{sentence(checksNotRun(interrupted))}</RowLink> {PARTIAL_SCORE}
              </>
            ) : (
              PARTIAL_SCORE
            )}
          </p>
        )}
        {comparison === null && <p className="mt-3 text-[13px] text-[var(--color-text-muted)]">{crawl ? 'First crawl of this site' : 'First one-page audit of this site'}</p>}
        {comparison && <Since comparison={comparison} changes={changes} auditId={auditId} crawl={crawl} />}
      </div>
      {drawn && (
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-baseline gap-x-4">
            <span className="label">{trend}</span>
            {leftOut && <span className="text-xs text-[var(--color-text-muted)]">{leftOut}</span>}
          </div>
          <TrendLine label={trend} points={points} height={148} />
        </div>
      )}
    </section>
  );
}

/** Green and red are for two audits that measure the same; across scoring models, settings or crawls of very different size, or where only the measurement moved, the change is not the site's alone */
function Moved({ comparison, changes }: { comparison: StoredComparison; changes: CrawlChanges | null }) {
  if (comparison.scoreDelta === null) return null;
  // A lone 0 beside the grade reads as one more number
  if (comparison.scoreDelta === 0) return <span className="sr-only" data-moved="">no change in score</span>;
  return (
    <span className="figure text-base" data-moved="">
      <ScoreMoved change={comparison.scoreDelta} unlike={pairUnlikeWhy(comparison) ?? (changes && onlyMeasurementMoved(changes) ? ONLY_MEASURED : null) ?? (comparison.gainNotFixed ? NOTHING_FIXED : null)} />
    </span>
  );
}

/** Its full stop is within it: a link that takes two lines would leave one after it alone on the next */
const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;

/** What of a line only the measurement did. The number before it can be of pages, so a part says of how many it is. */
function measuredNote(by: { all: number; measured: number }, what: 'issues' | 'checks'): { all: boolean; words: string } | null {
  if (by.measured === 0) return null;
  return onlyMeasured(by) ? { all: true, words: 'only measured differently' } : { all: false, words: `${by.measured.toLocaleString('en-US')} of ${by.all.toLocaleString('en-US')} ${what} only measured differently` };
}

/** Each number is the length of the list its link opens */
function Since({ comparison, changes, auditId, crawl }: { comparison: StoredComparison; changes: CrawlChanges | null; auditId: string; crawl: boolean }) {
  const { previous, current, scoreDelta, scoringModelChanged, scoringVersions } = comparison;
  const kinds = changes?.pages.kinds;
  // On pages whose HTML is the same nothing was fixed or broken
  const measured = (of: 'resolved' | 'appeared') => measuredNote(measuredOf(ownIssues(changes?.issues ?? []), of), 'issues');
  // The list compares every URL of a crawl, and its files are none of the pages the heading counts
  const [one, many] = rowUnit(changes && { total: changes.pages.after, files: changes.pages.after - current.pagesAudited });
  const better = comparison.rules.improved.filter((rule) => rule.fixed !== false);
  const worse = comparison.rules.regressed;
  const differently = measuredRules(changes?.issues ?? []);
  const among = (rules: typeof worse) => measuredNote({ all: rules.length, measured: rules.filter(({ ruleId }) => differently.has(ruleId)).length }, 'checks');
  const lost = noLongerChecked(changes?.issues ?? []);
  const gone = lost > 0 ? [{ to: '', n: lost, one: 'issue no longer checked, not fixed', many: 'issues no longer checked, not fixed', mark: '', color: 'inherit', measured: null }] : [];
  // As on Compare: between two that do not measure the same, neither number is good or bad news of the site
  const unlike = pairUnlikeWhy(comparison) !== null;
  const lines = crawl
    ? kinds && [
        { to: '?kind=issues-resolved', n: kinds['issues-resolved'], one: 'page with an issue resolved', many: 'pages with an issue resolved', mark: '▼', color: 'var(--color-pass)', measured: measured('resolved') },
        { to: '?kind=issues-appeared', n: kinds['issues-appeared'], one: 'with a new issue', many: 'with a new issue', mark: '▲', color: 'var(--color-fail)', measured: measured('appeared') },
        ...gone,
        ...(kinds.new > 0 ? [{ to: '?kind=new', n: kinds.new, one: `new ${one}`, many: `new ${many}`, mark: '', color: 'inherit', measured: null }] : []),
      ]
    : // On one page the checks say it: a list of one page would be 1 for any number of them
      [
        { to: '', n: better.length, one: 'check got better', many: 'checks got better', mark: '▼', color: 'var(--color-pass)', measured: among(better) },
        { to: '', n: worse.length, one: 'check got worse', many: 'checks got worse', mark: '▲', color: 'var(--color-fail)', measured: among(worse) },
        ...gone,
      ];
  // A row of zeros is one thing to say
  const still = crawl && lines?.every(({ n }) => n === 0) ? (kinds && CHANGE_KINDS.every(({ kind }) => kinds[kind] === 0) ? 'No page changed' : 'No page has a new or a resolved issue') : null;
  return (
    <div className="mt-3">
      <div className="label">
        Since {when(previous.startedAt, current.startedAt)}
        {scoreDelta === null && ' · no score to compare'}
        {/* The compare page says what a scoring model is and why this matters */}
        {scoringModelChanged && (
          <>
            {' · '}
            <Link to={compareHref(auditId)} className="report-link">
              scoring model {describeScoringModelChange(scoringVersions)}
            </Link>
          </>
        )}
      </div>
      <p className="flex flex-wrap gap-x-5 text-[13px] text-[var(--color-text-secondary)]">
        {still && <Line to={compareHref(auditId)}>{still}</Line>}
        {(still ? [] : (lines ?? [])).map(({ to, n, one, many, mark, color, measured }) => (
          <Line key={one} to={n > 0 ? `${compareHref(auditId)}${to}` : null}>
            <span className="figure font-medium" style={n > 0 && !unlike && !measured?.all ? { color } : undefined}>
              {n > 0 && <span aria-hidden="true">{mark}</span>}
              {n.toLocaleString('en-US')}
            </span>{' '}
            {n === 1 ? one : many}
            {measured && `, ${measured.words}`}
          </Line>
        ))}
        {!lines && <Line to={compareHref(auditId)}>What changed</Line>}
      </p>
    </div>
  );
}

const Line = ({ to, children }: { to: string | null; children: ReactNode }) =>
  to ? (
    <Link to={to} className="report-hit report-link">
      <span>{children}</span>
    </Link>
  ) : (
    <span className="report-hit">
      <span>{children}</span>
    </span>
  );
