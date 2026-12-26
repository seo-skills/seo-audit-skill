/**
 * Changes: everything that changed on the page since another audit of the
 * site. The text and HTML themselves are in Source, compared with the same
 * audit.
 */

import { Link } from 'react-router-dom';
import { Status, type StatusKind } from '../Status.js';
import { Menu } from '../Menu.js';
import { Caret } from '../Caret.js';
import { FactValue, count, metricValue, pagePlace } from '../compare/words.js';
import { formatDate } from '../../lib/format.js';
import { pageHref } from '../../lib/page-links.js';
import type { PageRead } from '../../lib/usePageRead.js';
import { ISSUE_CHANGES, type IssueChange, type PageComparison, type PageIssueRow } from '../../../src/storage/audits-db/crawl-diff-model.js';
import type { PageHistoryRow } from '../../../electron/shared/ipc-types.js';
import type { Panel } from './usePanel.js';
import { Block, LINK, SectionLink, Sentence, TableBox, pending } from './parts.js';

/** The two audits a page is compared in, the older one first */
export interface AuditPair {
  before: string;
  after: string;
  /** When each started, when that is known */
  dates: { before: string | null; after: string | null };
  /** The one that is not the audit the panel is in */
  other: string;
}

/** What a page's changes come to, for the list of sections */
export const changeCount = (page: PageComparison): number =>
  page.facts.filter((fact) => fact.state === 'changed').length +
  (page.contentEdited ? 1 : 0) +
  page.metrics.filter((metric) => metric.state === 'changed').length +
  page.issues.filter((issue) => issue.change !== 'stayed').length;

export function Changes({ read, pair, history, panel }: { read: PageRead<PageComparison>; pair: AuditPair | null; history: readonly PageHistoryRow[]; panel: Panel }) {
  const others = history.filter((row) => row.auditId !== (pair ? (pair.other === pair.before ? pair.after : pair.before) : null));
  const waiting = pending(read, 'The changes');
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-5 text-[13px]">
        {pair && (
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            {pair.dates.before ? formatDate(pair.dates.before) : 'The earlier audit'} → {pair.dates.after ? formatDate(pair.dates.after) : 'the later audit'}
          </p>
        )}
        {others.length > 1 && (
          <Menu
            label="Compare with another audit"
            align="left"
            button={
              <>
                Compare with
                <Caret />
              </>
            }
            items={others.map(({ auditId, startedAt, page }) => ({
              id: auditId,
              label: formatDate(startedAt),
              hint: page ? auditId : 'page not in it',
              checked: auditId === pair?.other,
              onSelect: () => panel.set({ against: auditId }),
            }))}
          />
        )}
        {pair && read.data && (
          <SectionLink panel={panel} change={{ section: 'source', against: pair.other }}>
            Text and HTML, side by side
          </SectionLink>
        )}
        {pair && (pair.other === pair.before ? read.data?.before : read.data?.after) && (
          <Link className={LINK} to={pageHref(pair.other, read.data!.url)}>
            The page in {pair.other === pair.before ? 'the earlier' : 'the later'} audit
          </Link>
        )}
      </div>
      {!pair ? (
        <Sentence>{NO_EARLIER}</Sentence>
      ) : (
        (waiting ?? (read.data ? <PageComparisonView page={read.data} /> : <Sentence>{history.length < 2 ? NO_EARLIER : 'These two audits cannot be compared for this page: neither has it stored.'}</Sentence>))
      )}
    </>
  );
}

const NO_EARLIER = 'There is no earlier audit of this site to compare with. Audit it again after a change, and what changed on this page is here.';

export function PageComparisonView({ page }: { page: PageComparison }) {
  const place = pagePlace(page);
  const changed = page.facts.filter((fact) => fact.state === 'changed');
  const same = page.facts.filter((fact) => fact.state === 'same');
  const skipped = page.facts.filter((fact) => fact.state === 'not-compared');
  const numbers = page.metrics.filter((metric) => metric.state !== 'same').sort((a, b) => ORDER[a.state] - ORDER[b.state]);
  const sameNumbers = page.metrics.length - numbers.length;

  return (
    <>
      {place && (
        <p className="mb-5 text-sm" style={{ color: place.broke ? 'var(--color-fail)' : 'var(--color-text-secondary)' }}>
          {place.text}
          {page.presence === 'not-requested' && ', which does not say that it is gone. What it had before is listed below.'}
          {page.after?.error && `: ${page.after.error}`}
        </p>
      )}

      <Block title="The page">
        {page.facts.length === 0 ? (
          <p className="text-[13px] text-[var(--color-text-muted)]">
            {page.presence === 'both'
              ? 'One of these audits has no page data stored, so only its issues are compared.'
              : 'Only one of the audits has this page, so there is nothing to set it against.'}
          </p>
        ) : (
          <>
            {changed.length > 0 && (
              <TableBox label="What changed on the page">
                <table className="tbl text-[13px] md:min-w-[560px]">
                  <thead>
                    <tr>
                      <th scope="col" className="w-[18%]">Changed</th>
                      <th scope="col" className="w-[41%]">Before</th>
                      <th scope="col">After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changed.map((fact) => (
                      <tr key={fact.fact}>
                        <th scope="row" className="normal-case! tracking-normal! font-sans! text-[13px]! text-[var(--color-text)]!">{fact.label}</th>
                        <td className="[overflow-wrap:anywhere]"><FactValue fact={fact} side="before" /></td>
                        <td className="[overflow-wrap:anywhere]"><FactValue fact={fact} side="after" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableBox>
            )}
            {page.contentEdited && <p className="mt-3 text-[13px]">The main content was edited.</p>}
            {changed.length === 0 && !page.contentEdited && page.presence === 'both' && (
              <p className="text-[13px]">Nothing on the page itself changed.</p>
            )}
            <div className="mt-3 space-y-1 text-[13px] text-[var(--color-text-muted)]">
              {same.length > 0 && <p>Same in both: {same.map((fact) => fact.label).join(', ')}</p>}
              {[...new Set(skipped.map((fact) => fact.why))].map((why) => (
                <p key={why}>
                  Not compared: {skipped.filter((fact) => fact.why === why).map((fact) => fact.label).join(', ')} ({why})
                </p>
              ))}
            </div>
          </>
        )}
      </Block>

      <Block title="Issues">
        {page.issues.length === 0 ? (
          <p className="text-[13px] text-[var(--color-text-muted)]">No issue on this page in either audit.</p>
        ) : (
          <div className="space-y-6">
            {ISSUE_CHANGES.map(({ change, label }) => (
              <IssueGroup key={change} change={change} label={label} issues={page.issues.filter((issue) => issue.change === change)} />
            ))}
          </div>
        )}
      </Block>

      {page.metrics.length > 0 && (
        <Block title="Numbers" note="A number that did not move further than it does by itself between two loads is muted, and does not make the page changed.">
          {numbers.length > 0 && (
            <TableBox label="Numbers, before and after">
              <table className="tbl text-[13px] md:min-w-[560px]">
                <thead>
                  <tr>
                    <th scope="col">Number</th>
                    <th scope="col" className="num">Before</th>
                    <th scope="col" className="num">After</th>
                    <th scope="col">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {numbers.map((metric) => (
                    <tr key={metric.metric} className={metric.state === 'changed' ? undefined : 'text-[var(--color-text-muted)]'}>
                      <td>{metric.label}</td>
                      <td className="num figure">{metricValue(metric.before, metric.unit)}</td>
                      <td className="num figure">{metricValue(metric.after, metric.unit)}</td>
                      <td>{metric.why ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableBox>
          )}
          {sameNumbers > 0 && (
            <p className="mt-3 text-[13px] text-[var(--color-text-muted)]">
              {count(sameNumbers)} {numbers.length > 0 ? 'more are' : sameNumbers === 1 ? 'number is' : 'numbers are'} the same in both.
            </p>
          )}
        </Block>
      )}
    </>
  );
}

const ORDER = { changed: 0, moved: 1, 'not-measured': 2, same: 3 } as const;

/** Only these read as worse; green is for `resolved` alone */
const WORSE: readonly IssueChange[] = ['appeared', 'new-page', 'broken-page', 'worse'];

function IssueGroup({ change, label, issues }: { change: IssueChange; label: string; issues: PageIssueRow[] }) {
  if (issues.length === 0) return null;
  const color = change === 'resolved' ? 'var(--color-pass)' : WORSE.includes(change) ? 'var(--color-fail)' : 'var(--color-text)';
  const list = (
    <ul className="tbl mt-2 text-[13px]">
      {issues.map((issue) => (
        <li key={issue.ruleId} className="px-3 py-2 border-b border-[var(--color-border)] last:border-b-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-medium">{issue.ruleName}</span>
            <code className="text-xs text-[var(--color-text-muted)]">
              {issue.ruleId}
              {issue.advisory && ' · advisory'}
            </code>
            <span className="ml-auto flex items-center gap-2">
              <Side value={issue.before} change={change} side="before" />
              <span aria-hidden="true">→</span>
              <Side value={issue.after} change={change} side="after" />
            </span>
          </div>
          {(issue.afterMessage ?? issue.beforeMessage) && (
            <p className="mt-0.5 text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">{issue.afterMessage ?? issue.beforeMessage}</p>
          )}
        </li>
      ))}
    </ul>
  );
  if (change === 'stayed') {
    return (
      <details>
        <summary className="cursor-pointer text-sm font-semibold">
          {label} <span className="figure">{issues.length}</span>
        </summary>
        {list}
      </details>
    );
  }
  return (
    <div>
      <h4 className="text-sm font-semibold" style={{ color }}>
        {label} <span className="figure">{issues.length}</span>
      </h4>
      {list}
    </div>
  );
}

/** What the check said in one audit. No result reads as a pass only where the change says that it was one. */
function Side({ value, change, side }: { value: PageIssueRow['before']; change: IssueChange; side: 'before' | 'after' }) {
  const passed = side === 'before' ? change === 'appeared' : change === 'resolved';
  const status: StatusKind | null = value ?? (passed ? 'pass' : null);
  if (status) return <Status status={status} />;
  const words =
    change === 'not-measured-now' || change === 'measured-now' ? 'Not run' : change === 'broken-page' ? 'No issue' : change === 'not-seen' ? 'Not crawled' : 'No page';
  return <span className="text-[var(--color-text-muted)]">{words}</span>;
}
