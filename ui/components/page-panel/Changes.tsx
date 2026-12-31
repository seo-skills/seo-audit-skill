/**
 * Changes: everything that changed on the page since another audit of the
 * site. The text and HTML themselves are in Source, compared with the same
 * audit.
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Status, type StatusKind } from '../Status.js';
import { Menu } from '../Menu.js';
import { Caret } from '../Caret.js';
import { MEASURED_MARK, measuredSentence } from '../compare/Measured.js';
import { Addresses, FactValue, count, metricValue, pagePlace } from '../compare/words.js';
import { formatDate } from '../../lib/format.js';
import { pageHref } from '../../lib/page-links.js';
import type { PageRead } from '../../lib/usePageRead.js';
import { ISSUE_CHANGES, OTHER_ADDRESSES, addressesDiffer, issueChangeLabel, ownIssues, type IssueChange, type PageComparison, type PageIssueRow } from '../../../src/storage/audits-db/crawl-diff-model.js';
import type { PageHistoryRow } from '../../../electron/shared/ipc-types.js';
import type { Panel } from './usePanel.js';
import { Block, LINK, SectionLink, Sentence, TableBox, Tally, pending } from './parts.js';
import { issueNameOf } from '../../lib/fixes.js';

/** The two audits a page is compared in, the older one first */
export interface AuditPair {
  before: string;
  after: string;
  /** When each started, when that is known */
  dates: { before: string | null; after: string | null };
  /** The one that is not the audit the panel is in */
  other: string;
}

/** What a page's changes come to, part by part: the parts are the blocks of the section, in its order */
export const changeParts = (page: PageComparison) => ({
  page: page.facts.filter((fact) => fact.state === 'changed').length + (page.contentEdited ? 1 : 0),
  issues: ownIssues(page.issues).filter((issue) => issue.change !== 'stayed' || addressesDiffer(issue)).length,
  numbers: page.metrics.filter((metric) => metric.state === 'changed').length,
});

/** The sum of them, for the list of sections */
export function changeCount(page: PageComparison): number {
  const parts = changeParts(page);
  return parts.page + parts.issues + parts.numbers;
}

/** `4 changes: none in the page itself, 3 in its issues, 1 in its numbers`. The number is the menu's, so the two agree. */
export function changeSum(page: PageComparison): string {
  const parts = changeParts(page);
  const total = changeCount(page);
  if (total === 0) return 'No change in what these two audits both have of this page.';
  const said = (value: number) => (value === 0 ? 'none' : count(value));
  const facts = page.facts.length === 0 ? 'the page itself not compared' : `${said(parts.page)} in ${parts.page > 0 && page.html === 'same' ? 'what was read of the page' : 'the page itself'}`;
  return `${count(total)} ${total === 1 ? 'change' : 'changes'}: ${facts}, ${said(parts.issues)} in its issues, ${said(parts.numbers)} in its numbers.`;
}

const advisoryIn = (issues: readonly PageIssueRow[]): number => issues.filter((issue) => issue.advisory).length;

/** `26 +7 advisory`: scored checks first, as everywhere in the panel, so that the numbers add up */
export function tally(issues: readonly PageIssueRow[]): string {
  const advisory = advisoryIn(issues);
  return `${count(issues.length - advisory)}${advisory > 0 ? ` +${count(advisory)} advisory` : ''}`;
}

/** What each audit found on the page, in the numbers its Issues section has; the groups below are these rows */
export function issueSums({ issues }: PageComparison): string {
  const found = (side: 'before' | 'after') => tally(issues.filter((issue) => issue[side] === 'fail' || issue[side] === 'warn'));
  return `Issues found: ${found('before')} in the earlier audit, ${found('after')} in the later one.${advisoryIn(issues) > 0 ? ' Advisory results are reported, and never part of the score.' : ''}`;
}

/**
 * What to say of a page only one of the two audits has: nothing changed on it,
 * and there is nothing to set it against. Null when both have it.
 */
export function onlyOnce(page: PageComparison | null | undefined, pair: AuditPair, history: readonly PageHistoryRow[]): { title: string; text: string; /** The panel's own audit has the page */ here: boolean } | null {
  if (!page || page.presence === 'both') return null;
  const lacking = page.presence === 'new' ? 'before' : 'after';
  const here = pair[lacking] === pair.other;
  const date = pair.dates[lacking];
  const audit = here ? (date ? `The audit of ${formatDate(date, [pair.dates.before, pair.dates.after])}` : lacking === 'before' ? 'The earlier audit' : 'The later audit') : 'This audit';
  // An audit further back can have it: then it is not new, only missing from the one compared with
  const older = history.some((row) => row.page !== null && pair.dates.after !== null && row.startedAt < pair.dates.after && row.auditId !== pair.after);
  const title = !here ? 'Not in this audit' : lacking === 'after' ? 'Not in the later audit' : older ? 'Not in the audit it is compared with' : 'New in this audit';
  const why = lacking === 'after' ? 'the page is gone, or that crawl did not reach it' : older ? 'that crawl did not reach it' : 'the page is new, or that crawl did not reach it';
  return { title, text: `${audit} did not request this address: ${here ? why : why.replace('that crawl', 'this crawl')}. There is nothing to compare it with.`, here };
}

export function Changes({ read, pair, history, panel }: { read: PageRead<PageComparison>; pair: AuditPair | null; history: readonly PageHistoryRow[]; panel: Panel }) {
  const others = history.filter((row) => row.auditId !== (pair ? (pair.other === pair.before ? pair.after : pair.before) : null));
  const waiting = pending(read, 'The changes');
  const once = pair && onlyOnce(read.data, pair, history);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-5 text-[13px]">
        {pair && (
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            {pair.dates.before ? formatDate(pair.dates.before, [pair.dates.after]) : 'The earlier audit'} → {pair.dates.after ? formatDate(pair.dates.after, [pair.dates.before]) : 'the later audit'}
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
              label: formatDate(startedAt, history.map((row) => row.startedAt)),
              hint: page ? auditId : 'page not in it',
              checked: auditId === pair?.other,
              onSelect: () => panel.set({ against: auditId }),
            }))}
          />
        )}
        {pair && read.data && !once && (
          <SectionLink panel={panel} change={{ section: 'source', against: pair.other }} className="btn">
            Compare text and HTML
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
        (waiting ?? (once ? <OnlyOnce page={read.data!} once={once} panel={panel} /> : read.data ? <PageComparisonView page={read.data} /> : <Sentence>{history.length < 2 ? NO_EARLIER : 'These two audits cannot be compared for this page: neither has it stored.'}</Sentence>))
      )}
    </>
  );
}

function OnlyOnce({ page, once, panel }: { page: PageComparison; once: NonNullable<ReturnType<typeof onlyOnce>>; panel: Panel }) {
  return (
    <>
      {/* Without the page in its own audit the panel has said so already */}
      {once.here && (
        <Block title={once.title}>
          <Sentence>
            {once.text} <SectionLink panel={panel} change={{ section: 'source', against: 'none' }}>See the page’s source</SectionLink>
          </Sentence>
        </Block>
      )}
      <Block title={once.here ? 'What this audit found on it' : 'What the other audit found on it'} note={advisoryIn(page.issues) > 0 && `${tally(page.issues)}.`}>
        {page.issues.length === 0 ? (
          <Sentence>No issue.</Sentence>
        ) : (
          <IssueList issues={page.issues} aside={(issue) => <Status status={(issue.after ?? issue.before)!} />} />
        )}
      </Block>
    </>
  );
}

const NO_EARLIER = 'There is no earlier audit of this site to compare with. Audit it again after a change, and what changed on this page is here.';

export function PageComparisonView({ page }: { page: PageComparison }) {
  const place = pagePlace(page);
  const changed = page.facts.filter((fact) => fact.state === 'changed');
  const same = page.facts.filter((fact) => fact.state === 'same');
  const skipped = page.facts.filter((fact) => fact.state === 'not-compared');
  const own = ownIssues(page.issues);
  const site = page.issues.filter((issue) => issue.site);
  const numbers = page.metrics.filter((metric) => metric.state !== 'same').sort((a, b) => ORDER[a.state] - ORDER[b.state]);
  const sameNumbers = page.metrics.length - numbers.length;
  const measured = measuredSentence(page);

  return (
    <>
      {place && (
        <p className="mb-5 text-sm" style={{ color: place.broke ? 'var(--color-fail)' : 'var(--color-text-secondary)' }}>
          {place.text}
          {page.after?.error && `: ${page.after.error}`}
        </p>
      )}

      <p className="mb-5 text-sm">
        {changeSum(page)}
        {measured && <span className="block mt-1 text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">{measured}</span>}
      </p>

      <Block title="The page">
        {page.facts.length === 0 ? (
          <p className="text-[13px] text-[var(--color-text-muted)]">
            One of these audits stored nothing about its pages, such as their titles, so only the issues and numbers of both are compared.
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
                        <td className="[overflow-wrap:anywhere]"><FactValue fact={fact} side="after" />{fact.sameHtml && MEASURED_MARK}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableBox>
            )}
            {page.contentEdited && <p className="mt-3 text-[13px]">{page.html === 'same' ? 'The main content was read differently, not edited.' : 'The main content was edited.'}</p>}
            {changed.length === 0 && !page.contentEdited && (
              <p className="text-[13px]">None of what both audits stored about the page changed.</p>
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

      <Block title="Issues" note={page.issues.length > 0 && issueSums(page)}>
        {own.length === 0 ? (
          <p className="text-[13px] text-[var(--color-text-muted)]">{page.issues.length === 0 ? 'No issue on this page in either audit.' : 'No issue of this page alone in either audit.'}</p>
        ) : (
          <div className="space-y-6">
            {ISSUE_CHANGES.filter(({ change }) => change !== 'stayed').map(({ change }) => (
              <IssueGroup key={change} change={change} label={issueChangeLabel(change, page)} issues={own.filter((issue) => issue.change === change)} />
            ))}
            <IssueGroup change="stayed" open label={OTHER_ADDRESSES} issues={own.filter((issue) => issue.change === 'stayed' && addressesDiffer(issue))} />
            <IssueGroup change="stayed" label={issueChangeLabel('stayed', page)} issues={own.filter((issue) => issue.change === 'stayed' && !addressesDiffer(issue))} />
          </div>
        )}
        {site.length > 0 && (
          <details className="mt-6">
            <summary className="cursor-pointer text-sm font-semibold">
              About the site, not this page <span className="figure">{site.length}</span>
            </summary>
            <p className="mt-1 text-[13px] text-[var(--color-text-secondary)]">The same on every page, such as the sitemap or robots.txt, and not counted as a change of this one.</p>
            <div className="mt-2">
              <IssueList issues={site} aside={(issue) => ISSUE_CHANGES.find(({ change }) => change === issue.change)!.label} />
            </div>
          </details>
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
                      <td>{metric.why ?? (metric.sameHtml ? 'HTML the same' : '')}</td>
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

function IssueGroup({ change, label, issues, open = false }: { change: IssueChange; label: string; issues: PageIssueRow[]; /** Listed though the issue is still there */ open?: boolean }) {
  if (issues.length === 0) return null;
  // Nothing was fixed or broken where only the measurement moved it
  const color = issues.every(({ sameHtml }) => sameHtml) ? 'var(--color-text)' : change === 'resolved' ? 'var(--color-pass)' : WORSE.includes(change) ? 'var(--color-fail)' : 'var(--color-text)';
  const advisory = advisoryIn(issues);
  const number = <Tally scored={issues.length - advisory} advisory={advisory} />;
  const list = (
    <div className="mt-2">
      <IssueList
        issues={issues}
        aside={(issue) => (
          <>
            <Side value={issue.before} change={change} side="before" />
            <span aria-hidden="true">→</span>
            <Side value={issue.after} change={change} side="after" />
            {issue.sameHtml && MEASURED_MARK}
          </>
        )}
      />
    </div>
  );
  if (change === 'stayed' && !open) {
    return (
      <details>
        <summary className="cursor-pointer text-sm font-semibold">
          {label} {number}
        </summary>
        {list}
      </details>
    );
  }
  return (
    <div>
      <h4 className="text-sm font-semibold [overflow-wrap:anywhere]" style={{ color }}>
        {label} {number}
      </h4>
      {list}
    </div>
  );
}

function IssueList({ issues, aside }: { issues: readonly PageIssueRow[]; /** What the check said, at the right of its name */ aside: (issue: PageIssueRow) => ReactNode }) {
  return (
    <ul className="tbl text-[13px]">
      {[...issues].sort((a, b) => Number(a.advisory) - Number(b.advisory)).map((issue) => (
        <li key={issue.ruleId} className="px-3 py-2 border-b border-[var(--color-border)] last:border-b-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-medium" title={issue.ruleName}>{issueNameOf(issue)}</span>
            <code className="text-xs text-[var(--color-text-muted)]">
              {issue.ruleId}
              {issue.advisory && ' · advisory'}
            </code>
            <span className="ml-auto flex items-center gap-2">{aside(issue)}</span>
          </div>
          {(issue.afterMessage ?? issue.beforeMessage) && (
            <p className="mt-0.5 text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">{issue.afterMessage ?? issue.beforeMessage}</p>
          )}
          {issue.addresses && <Addresses change={issue.addresses} />}
        </li>
      ))}
    </ul>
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
