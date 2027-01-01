/**
 * The quiet rows at the end of the report: what the audit could not measure,
 * what never ran, what is reported and not scored, and where its numbers come
 * from. Each says plainly what counts for nothing, so a score is never read as
 * more complete than it was. Closed, each still gives its answer.
 */

import { Link } from 'react-router-dom';
import type { AuditResult, NotMeasuredReason } from '../../src/types.js';
import { advisoryCount, notMeasuredByReason, reasonInfo } from '../lib/audit-state.js';
import { formatRuleIdAsName } from '../lib/format.js';
import { checkState, checksOf } from '../lib/checks.js';
import { WAITING_NOTE, WAITING_TITLE, waitingNote, waitingPages } from '../../src/reporters/interrupted.js';
import { ClosedRow } from './charts/index.js';
import { named } from './ProjectSettings.js';
import { StatusShape } from './Status.js';
import { nameOfFinding } from '../lib/fixes.js';

type Names = Record<string, { name: string; fix?: string } | undefined>;

const times = (count: number, one: string, many: string) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

export function MeasurementGaps({ result, hint, onShow }: { result: AuditResult; /** A link back to the run form when checks need a render */ hint: { text: string; href: string } | null; /** Lists the checks a row counts, in All checks */ onShow: (reason: NotMeasuredReason) => void }) {
  const groups = notMeasuredByReason(result);
  const total = groups.reduce((sum, group) => sum + group.ruleIds.length, 0);
  if (total === 0) return null;
  return (
    <ClosedRow id="gaps" title="Not measured" answer={`${times(total, 'check counts', 'checks count')} for nothing: ${groups.map(({ ruleIds, label }) => `${ruleIds.length} ${ruleIds.length === 1 ? label : label.replace(/^needs /, 'need ')}`).join(', ')}`}>
      {hint && (
        <p className="mb-3 text-[13px]">
          <Link to={hint.href} className="report-hit report-link">
            {hint.text}
          </Link>
        </p>
      )}
      <div className="relative overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Reason</th>
              <th className="hidden md:table-cell">What would measure it</th>
              <th className="num">Checks</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(({ reason, label, ruleIds }) => (
              <tr key={reason}>
                <td>
                  <span className="status">
                    <StatusShape status="not-measured" />
                    <span className="text-[var(--color-text)]">{label.charAt(0).toUpperCase() + label.slice(1)}</span>
                  </span>
                </td>
                <td className="hidden md:table-cell text-[13px] text-[var(--color-text-secondary)]">{reasonInfo(reason).action ?? '–'}</td>
                <td className="num figure">
                  <button type="button" className="min-w-6 min-h-6 text-right report-link" aria-label={`Show the ${ruleIds.length} checks: ${label}`} onClick={() => onShow(reason)}>
                    {ruleIds.length}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ClosedRow>
  );
}

/** An older audit did not record which checks it was asked for: what is listed is then today's checks without a result, and no count of its own */
const countKnown = ({ interrupted }: AuditResult): boolean => interrupted?.rulesAsked !== null && !interrupted?.skippedRulesNote;

/** Nothing for a run that reached its end */
export function DidNotRun({ result, names }: { result: AuditResult; names: Names }) {
  const skipped = result.interrupted?.skippedRules ?? [];
  if (skipped.length === 0) return null;
  return (
    <ClosedRow id="did-not-run" title="Did not run" answer={`The crawl was interrupted before ${countKnown(result) ? times(skipped.length, 'check', 'checks') : 'the checks that need the whole site'}`}>
      <DidNotRunList result={result} names={names} />
    </ClosedRow>
  );
}

/** The checks that answered for a part of an interrupted crawl's pages; nothing when there are none */
export function WaitingChecks({ result, names, resumable = false }: { result: AuditResult; names: Names; /** The report has a Resume button */ resumable?: boolean }) {
  const waiting = result.interrupted?.waitingRules ?? [];
  if (waiting.length === 0) return null;
  return (
    <ClosedRow id="waiting" title={WAITING_TITLE} answer={`${times(waiting.length, 'check has', 'checks have')} no answer for some pages yet`}>
      <WaitingList result={result} names={names} resumable={resumable} />
    </ClosedRow>
  );
}

/** Each of them, with the pages it has no answer for */
export function WaitingList({ result, names, resumable = false }: { result: AuditResult; names: Names; resumable?: boolean }) {
  return (
    <>
      <p className="mb-3 text-[13px] text-[var(--color-text-secondary)] max-w-[72ch]">{resumable ? waitingNote('press Resume at the top of this report') : WAITING_NOTE}</p>
      <ul className="text-[13px]">
        {(result.interrupted?.waitingRules ?? []).map(({ ruleId }) => (
          <li key={ruleId} className="py-0.5" title={ruleId}>{`${names[ruleId]?.name ?? ruleId}: ${waitingPages(result, ruleId)}`}</li>
        ))}
      </ul>
    </>
  );
}

/** The checks an interrupted crawl never got to, by name */
export function DidNotRunList({ result, names }: { result: AuditResult; names: Names }) {
  const skipped = result.interrupted?.skippedRules ?? [];
  return (
    <>
      <p className="mb-3 text-[13px] text-[var(--color-text-secondary)] max-w-[72ch]">
        {countKnown(result)
          ? `The crawl was interrupted before ${skipped.length === 1 ? 'this check, which needs' : `these ${skipped.length} checks, which need`} the whole site.`
          : `The crawl was interrupted before the checks that need the whole site. ${result.interrupted?.skippedRulesNote ?? ''}`}
      </p>
      <ul className="sm:columns-2 lg:columns-3 gap-x-8 text-[13px]">
        {skipped.map((ruleId) => (
          <li key={ruleId} className="py-0.5 break-inside-avoid" title={ruleId}>{names[ruleId]?.name ?? ruleId}</li>
        ))}
      </ul>
    </>
  );
}

export function AdvisoryNote({ result, names, onShow, onReveal }: { result: AuditResult; names: Names; /** Lists them in All checks */ onShow: () => void; onReveal: (ruleId: string) => void }) {
  const count = advisoryCount(result);
  if (count === 0) return null;
  const checks = result.categoryResults.flatMap(checksOf).filter((check) => checkState(check) === 'advisory');
  return (
    <ClosedRow id="advisory" title="Advisory" answer={`${times(count, 'check is', 'checks are')} reported and not scored`}>
      <p className="mb-2 text-[13px] text-[var(--color-text-secondary)] max-w-[72ch]">
        New checks earn a place in the score before they count; notes never do.{' '}
        <button type="button" className="report-hit report-link" onClick={onShow}>
          List them with what they found
        </button>
      </p>
      <ul className="sm:columns-2 lg:columns-3 gap-x-8 text-[13px]">
        {checks.map(({ ruleId, status, ...rest }) => (
          <li key={ruleId} className="break-inside-avoid">
            <button type="button" className="report-hit text-left hover:underline underline-offset-[3px]" title={`${names[ruleId]?.name ?? ''} ${ruleId}`.trim()} onClick={() => onReveal(ruleId)}>
              <span className="queue-shape self-start mt-[7px]"><StatusShape status={status === 'fail' || status === 'warn' ? status : 'pass'} /></span>
              <span className="sr-only">{status === 'fail' ? 'Fails: ' : status === 'warn' ? 'Warning: ' : ''}</span>
              {nameOfFinding({ ruleId, status, ...rest }, { name: names[ruleId]?.name ?? formatRuleIdAsName(ruleId), fix: names[ruleId]?.fix ?? '' })}
            </button>
          </li>
        ))}
      </ul>
    </ClosedRow>
  );
}

export function NumbersNote({ result, missing, fixCount, engineVersion }: { result: AuditResult; missing: number; fixCount: number; engineVersion: string | null | undefined }) {
  const exact = 100 - missing;
  const { run, scoreCap } = result;
  const config = run?.config;
  const settings = Object.keys(config?.settings ?? {});
  const answer = scoreCap ? `Held at ${result.overallScore} by a cap; ${exact.toFixed(1)} + ${missing.toFixed(1)} = 100 without it` : `Exact score ${exact.toFixed(1)}; ${exact.toFixed(1)} + ${missing.toFixed(1)} = 100`;
  return (
    <ClosedRow id="numbers" title="Where the numbers come from" answer={answer}>
      <ul className="list-disc pl-5 space-y-1.5 text-[13px] text-[var(--color-text-secondary)] max-w-[72ch]">
        <li>
          <b className="font-medium text-[var(--color-text)]">Score.</b> A weighted average of the categories that ran
          (core 11, performance 10 … legal 1). Each check counts pass 100, warning 50, fail 0, times its own weight.
        </li>
        <li>
          <b className="font-medium text-[var(--color-text)]">Points.</b> What passing one check would add to the score,
          from the same weights. The {fixCount} fixes add up to the {missing.toFixed(1)} missing points
          {!scoreCap && ` (the score is ${exact.toFixed(2)} before rounding)`}.
        </li>
        <li>
          <b className="font-medium text-[var(--color-text)]">Caps.</b>{' '}
          {scoreCap
            ? `${scoreCap.caps.map((c) => c.reason).join(' ')} The score is held at ${result.overallScore} until that is fixed.`
            : 'None applied. When a page cannot be indexed the score is held at a ceiling, and the fix that lifts it is worth the whole gap.'}
        </li>
        <li>
          <b className="font-medium text-[var(--color-text)]">Not measured and advisory.</b> Reported, never scored.
          Engine {engineVersion ?? 'unknown'}
          {run?.scoringVersion !== undefined && `, scoring model ${run.scoringVersion}`}.
        </li>
        {config && (
          <li className="[overflow-wrap:anywhere]">
            <b className="font-medium text-[var(--color-text)]">Settings.</b> {config.file ?? 'The settings files'}
            {settings.length > 0 ? ` set ${named(settings, 20)}` : ', with every setting at its default'}. They choose what is checked and
            how; the weights are the same for everyone.
          </li>
        )}
      </ul>
    </ClosedRow>
  );
}
