/**
 * Every rule whose issue came, went or changed on the pages both audits read:
 * what was resolved to the left, what is new to the right. These two are the
 * only numbers of a row, with the rest in words; it opens to all of them, and each number leads to its pages. Only "Resolved" is green: a
 * page that is gone, was not crawled or was not measured has fixed nothing, and
 * a pair that does not compare has no colour at all. Nor has a number that only
 * the measurement moved, on pages whose HTML is the same.
 */

import type { CSSProperties, ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useEntryState } from '../../lib/useEntryState.js';
import { NO_PAGE_NOW, issueCarried, issueMoved, ownIssues, type IssueChange, type RuleIssueChange } from '../../../src/storage/audits-db/crawl-diff-model.js';
import type { CrawlChanges } from '../../../electron/shared/ipc-types.js';
import { ExportRows } from './ExportRows.js';
import { measuredOf, onlyMeasured } from './Measured.js';
import { ToPages } from './ToPages.js';
import { Section, count } from './words.js';
import './compare.css';
import { issueNameOf } from '../../lib/fixes.js';

const FIRST = 12;

export function IssueChanges({ changes, muted = false }: { changes: CrawlChanges; /** The two do not compare */ muted?: boolean }) {
  const [all, setAll] = useEntryState('issues-all', false);
  const [carriedToo, setCarriedToo] = useEntryState('issues-carried', false);
  // What is about the site has a row of its own; the export has it here too
  const issues = ownIssues(changes.issues);
  const carried = issues.filter(issueCarried);
  // The biggest change first, whichever way it went
  const moved = issues.filter((rule) => issueMoved(rule) || (carriedToo && issueCarried(rule))).sort((a, b) => b.resolved + b.appeared - (a.resolved + a.appeared));
  const rows = all ? moved : moved.slice(0, FIRST);
  // One scale for all, so that a row does not grow when the list is cut
  const most = Math.max(1, ...moved.flatMap(({ resolved, appeared }) => [resolved, appeared]));

  return (
    <Section id="issue-changes" plain title="Issues that moved" aside="Pages crawled both times, biggest change first">
      {rows.length === 0 ? (
        <p className="text-[13px] text-[var(--color-text-muted)]">No issue came or went on a page of both audits.</p>
      ) : (
        <>
          <div aria-hidden="true" className="moved-head label">
            <span />
            <span>Resolved</span>
            <span>New</span>
          </div>
          <ul className="moved" aria-label="Issues that moved">
            {rows.map((rule) => (
              <Issue key={rule.ruleId} rule={rule} most={most} muted={muted} />
            ))}
          </ul>
        </>
      )}
      <div className="flex flex-wrap gap-2 mt-3">
        {changes.issues.some((rule) => issueMoved(rule) || issueCarried(rule)) && <ExportRows changes={changes} rows="issues" label="Export CSV of every issue that changed" />}
        {moved.length > FIRST && (
          <button type="button" className="btn" onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show ${count(moved.length - FIRST)} more`}
          </button>
        )}
        {carried.length > 0 && (
          <button type="button" className="btn btn-ghost h-auto! min-h-8 whitespace-normal! text-left leading-4!" onClick={() => setCarriedToo(!carriedToo)} aria-pressed={carriedToo}>
            {carriedToo ? 'Hide' : 'Show'} {count(carried.length)} that moved only with new, gone or not crawled pages
          </button>
        )}
      </div>
    </Section>
  );
}

const pagesWord = (n: number) => (n === 1 ? 'page' : 'pages');

/** What the two numbers of a row do not say, in words; how many pages each is of is behind the row */
function notesOf(rule: RuleIssueChange): string[] {
  const sides = (['resolved', 'appeared'] as const).map((of) => ({ ...measuredOf([rule], of), word: of === 'resolved' ? 'resolved' : 'new' })).filter(({ all }) => all > 0);
  const measured = sides.length > 0 && sides.every(onlyMeasured)
    ? ['only measured differently']
    : sides.filter((side) => side.measured > 0).map((side) => `${onlyMeasured(side) ? '' : 'some '}${side.word} only measured differently`);
  return [
    ...(rule.advisory ? ['advisory'] : []),
    ...measured,
    ...(rule.worse > 0 ? ['now fails where it warned'] : []),
    ...(rule.lighter > 0 ? ['now only warns where it failed'] : []),
    ...(rule.noPageNow > 0 ? [`${rule.noPageNow < rule.before ? 'some ' : ''}no longer checked: the address shows no page now`] : []),
    ...(rule.notMeasuredNow > rule.noPageNow ? [`${rule.notMeasuredNow < rule.before ? 'some ' : ''}not measured this time`] : []),
    ...(rule.newlyMeasured > 0 ? [`${rule.newlyMeasured < rule.after ? 'some ' : ''}not measured before`] : []),
    ...((rule.addresses?.pages ?? 0) > 0 ? ['not the same addresses'] : []),
    ...((rule.addresses?.pagesUnknown ?? 0) > 0 ? ['some addresses not known to be the same'] : []),
    ...(issueCarried(rule) ? ['only with new, gone or not crawled pages'] : []),
  ];
}

function Issue({ rule, most, muted }: { rule: RuleIssueChange; most: number; muted: boolean }) {
  const picked = useSearchParams()[0].get('rule') === rule.ruleId;
  const [open, setOpen] = useEntryState(`issue-${rule.ruleId}`, false);
  const notes = notesOf(rule);
  const detail = `moved-${rule.ruleId}`;
  return (
    <li aria-current={picked || undefined}>
      <button type="button" className="moved-row" aria-expanded={open} aria-controls={open ? detail : undefined} onClick={() => setOpen(!open)}>
        <span className="moved-name">
          <span className="min-w-0">
            <span className={`block [overflow-wrap:anywhere] ${picked ? 'font-semibold' : 'font-medium'}`} title={`${rule.ruleName} · ${rule.ruleId}`}>{issueNameOf(rule)}</span>
            {notes.length > 0 && <span className="block text-xs text-[var(--color-text-muted)]">{notes.join(' · ')}</span>}
          </span>
        </span>
        <Side words="Resolved" value={rule.resolved} most={most} color="var(--color-pass)" muted={muted || onlyMeasured(measuredOf([rule], 'resolved'))} left />
        <Side words="New" value={rule.appeared} most={most} color="var(--color-fail)" muted={muted || onlyMeasured(measuredOf([rule], 'appeared'))} />
      </button>
      {open && (
        <div id={detail} className="moved-detail">
          <IssueNumbers rule={rule} />
        </div>
      )}
    </li>
  );
}

/** Behind a row: every number, and why some are not known */
export function IssueNumbers({ rule }: { rule: RuleIssueChange }) {
  const { addresses } = rule;
  return (
    <>
      <Numbers rule={rule} />
      <div className="moved-more">
        {addresses && addresses.pages > 0 && (
          <p>
            Not the same addresses on {count(addresses.pages)} {pagesWord(addresses.pages)} that had it before too: {count(addresses.added)} broken now, {count(addresses.gone)} no longer
            {(addresses.addedUnnamed ?? 0) > 0 && `, and at least ${count(addresses.addedUnnamed!)} more broken now, not stored which`}
            {(addresses.goneUnnamed ?? 0) > 0 && `, and at least ${count(addresses.goneUnnamed!)} more no longer, not stored which`}
          </p>
        )}
        {addresses?.whyUnknown && (
          <p>
            Addresses not known to be the same on {count(addresses.pagesUnknown)} {pagesWord(addresses.pagesUnknown)}: {addresses.whyUnknown}
          </p>
        )}
        {rule.whyNotMeasured && <p>Not measured this time: {rule.whyNotMeasured}</p>}
      </div>
    </>
  );
}

/** Its bar is drawn towards the line between the two; the longest leaves room for its number */
function Side({ words, value, most, color, muted, left = false }: { words: string; value: number; most: number; color: string; muted: boolean; left?: boolean }) {
  const ink = muted ? undefined : color;
  return (
    <span className="chart-side" data-side={left ? 'left' : 'right'}>
      <span className={`figure text-[13px] ${value ? 'font-medium' : 'text-[var(--color-text-muted)]'}`} style={value && ink ? { color: ink } : undefined}>
        <span className="sr-only">{words}: </span>
        {count(value)}
      </span>
      {value > 0 && <span aria-hidden="true" className="chart-side-bar" data-way={muted ? 'muted' : left ? 'better' : 'worse'} style={{ '--part': value / most } as CSSProperties} />}
    </span>
  );
}

/** What became of the issue, page by page, in words that say no more than is known */
function Numbers({ rule }: { rule: RuleIssueChange }) {
  // A part of the number before it, and neither a fix nor new
  const same = (pages: number | undefined, meaning: string) => (pages ? `; ${count(pages)} of them with the same HTML: measured differently, ${meaning}` : '');
  const lines: Array<[change: IssueChange, value: number, words: ReactNode]> = [
    ['resolved', rule.resolved, `resolved: crawled again, and passes now${same(rule.sameHtml?.resolved, 'not fixed')}`],
    ['appeared', rule.appeared, `new: did not have it before${same(rule.sameHtml?.appeared, 'not new')}`],
    ['worse', rule.worse, 'warned before, and fails now'],
    ['lighter', rule.lighter, 'failed before, and only warns now'],
    ['stayed', rule.stayed - rule.worse - rule.lighter, 'still there'],
    ['new-page', rule.onNewPages, 'on a URL the earlier audit did not have'],
    ['broken-page', rule.onBrokenPages, 'on an address that now redirects or answers an error'],
    ['gone', rule.onGonePages, 'had it, and the address now redirects or answers an error: not a fix'],
    ['was-error', rule.onErrorPages, 'had it only as an error page or a redirect: not a fix'],
    ['not-seen', rule.onUnseenPages, 'had it, and was not crawled this time: not a fix'],
    ['not-measured-now', rule.notMeasuredNow, `had it, and was not measured this time${rule.noPageNow > 0 ? `; ${count(rule.noPageNow)} of them ${NO_PAGE_NOW}` : ''}`],
    ['measured-now', rule.newlyMeasured, 'has it, and was not measured before'],
  ];
  const id = encodeURIComponent(rule.ruleId);
  return (
    <>
      <dl className="moved-numbers">
        {lines
          .filter(([, value]) => value > 0)
          .map(([change, value, words]) => (
            <div key={change} className="contents">
              <dt>
                <ToPages search={`?rule=${id}&issue=${change}`}>
                  <span className="figure font-medium">{count(value)}</span> {pagesWord(value)}
                </ToPages>
              </dt>
              <dd className="text-[var(--color-text-secondary)]">{words}</dd>
            </div>
          ))}
      </dl>
      <p className="mt-1 text-[var(--color-text-secondary)]">
        Pages with the issue: {count(rule.before)} before, {count(rule.after)} after. The difference is no number of fixes.
      </p>
      {(rule.sameHtml?.unknown ?? 0) > 0 && (
        <p className="mt-1 text-[var(--color-text-secondary)]">
          On {count(rule.sameHtml!.unknown)} {pagesWord(rule.sameHtml!.unknown)} it is not known whether the page changed or the measurement.
        </p>
      )}
      <p className="mt-1">
        <ToPages search={`?rule=${id}&all=1`}>All its pages</ToPages> <span className="ml-2 font-mono text-xs text-[var(--color-text-muted)]">{rule.ruleId}</span>
      </p>
    </>
  );
}
