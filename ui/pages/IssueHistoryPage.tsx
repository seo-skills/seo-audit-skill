/**
 * Issues over a site's audits: every check that had one, or one check drawn
 * audit by audit. A count that went down is only that: which pages were fixed
 * is what Compare tells, and the way there is beside every number.
 */

import { Link, useNavigate, useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { useAddress } from '../lib/useAddress.js';
import { formatDate } from '../lib/format.js';
import { CATEGORY_NAMES, issueNameOf } from '../lib/fixes.js';
import { percent } from '../lib/folder-tree.js';
import { issueLinks } from '../components/site-views/IssueTrends.js';
import { historyHref } from '../lib/site-view-links.js';
import { apart, before, historyLines, noReading, passedOver, readingsOf, signed, sortLines, whyApart, type HistoryLine, type Reading } from '../lib/issue-history.js';
import { AuditScreen, ReadProblem, useAuditHead } from '../components/site-views/AuditScreen.js';
import { ExportCsv } from '../components/ExportCsv.js';
import { CheckPicker } from '../components/site-views/CheckPicker.js';
import { HistoryChart } from '../components/site-views/HistoryChart.js';
import { leftOutNote } from '../components/ScorePanel.js';
import { SortHead } from '../components/site-views/SortHead.js';
import { Sparkline } from '../components/site-views/Sparkline.js';
import { Paged } from '../components/Pager.js';
import { NoPages, nothingAudited } from '../components/NothingAudited.js';
import { SearchField } from '../components/SearchField.js';
import { Segmented } from '../components/Segmented.js';
import { count } from '../components/compare/words.js';
import type { RuleHistoryDto } from '../../electron/shared/ipc-types.js';

const LIMITS = [10, 50] as const;
const PER_PAGE = 100;
const TABLE = 'history-table';

export function IssueHistoryPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useAddress();
  const check = params.get('check');
  const limit = params.get('audits') === '50' ? 50 : LIMITS[0];
  const head = useAuditHead(id);
  const read = useAsync(async () => {
    const history = await getReads().getRuleHistory({ auditId: id, limit, affected: !check, ...(check && { ruleIds: [check] }) });
    return history && { history, check };
  }, [id, check, limit]);

  const history = read.data?.history;
  const rule = check !== null && read.data?.check === check ? history?.rules[0] : undefined;
  const pick = (next: { check: string | null; category: string | null }) => setParams({ check: next.check, category: next.check ? null : next.category, from: null });

  // What the list is narrowed to, every page of it; the readings of one check when one is open
  const category = params.get('category');
  const search = params.get('q')?.trim();
  const newest = history?.audits.at(-1);
  // An audit without a page lists no check, so there is no list to export
  const listless = !check && newest !== undefined && nothingAudited({ status: newest.status, pagesAudited: newest.pages });
  const exporting = !listless && (
    <ExportCsv
      label={check ? 'Export CSV of this check, audit by audit' : 'Export CSV of these checks, audit by audit'}
      disabled={!history || (check ? !rule : linesFor(history, params).length === 0)}
      save={(delimiter) => getReads().exportHistory(id, check ? { limit, ruleIds: [check] } : { limit, affected: true, ...(category && { categories: [category] }), ...(search && { search }) }, delimiter)}
    />
  );

  return (
    <AuditScreen auditId={id} view="history" title={rule ? `Issue history: ${issueNameOf(rule)}` : 'Issue history'} head={head} action={exporting}>
      <div className="list-tools">
        <CheckPicker checks={head.data?.checks ?? []} check={check} category={params.get('category')} every="Every check" onPick={pick} />
        {!check && <SearchField value={params.get('q') ?? ''} onChange={(q) => setParams({ q, from: null })} placeholder="Find a check" label="Find a check by name or id" />}
        {check && (
          <Segmented
            label="Count"
            value={params.get('by') === 'share' ? 'share' : 'pages'}
            options={[{ value: 'pages', label: 'Pages' }, { value: 'share', label: 'Share of pages checked' }]}
            onChange={(by) => setParams({ by: by === 'share' ? 'share' : null })}
          />
        )}
        {history && (history.audits.length === LIMITS[0] || limit === 50) && (
          <Segmented
            label="How many audits"
            value={String(limit)}
            options={LIMITS.map((value) => ({ value: String(value), label: value === 10 ? 'Last 10 audits' : 'Last 50' }))}
            onChange={(value) => setParams({ audits: value === '50' ? value : null })}
          />
        )}
      </div>
      {read.error ? (
        <ReadProblem action={check ? 'Show every check' : 'Try again'} onAction={check ? () => setParams({ check: null }) : read.reload}>
          The history could not be read: {read.error}
        </ReadProblem>
      ) : !history || read.data!.check !== check ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">Reading the audits…</p>
      ) : rule ? (
        <CheckHistory auditId={id} history={history} readings={readingsOf(history, rule)} ruleId={rule.ruleId} by={params.get('by') === 'share' ? 'share' : 'pages'} />
      ) : (
        <EveryCheck auditId={id} history={history} params={params} onChange={setParams} />
      )}
    </AuditScreen>
  );
}

const firstOf = ({ audits, domain }: RuleHistoryDto): string => `This is the first stored ${audits.at(-1)!.crawl ? 'crawl' : 'single-page audit'} of ${domain}.`;

/** What the list of audits leaves out, and what a lower number is not */
export function HistoryNotes({ history }: { history: RuleHistoryDto }) {
  const { otherKind, partial } = history.leftOut;
  const crawl = history.audits.at(-1)!.crawl;
  const left = [
    otherKind > 0 && `${count(otherKind)} ${crawl ? (otherKind === 1 ? 'audit of a single page' : 'audits of a single page') : otherKind === 1 ? 'crawl' : 'crawls'}`,
    partial > 0 && `${count(partial)} interrupted`,
  ].filter(Boolean);
  return (
    <p className="mt-3 text-[13px] text-[var(--color-text-muted)] max-w-[80ch]">
      Fewer pages with an issue is not the same as pages fixed: a page may be gone, or not crawled this time. Compare tells the two apart, page by page.
      {left.length > 0 && ` Not in this list: ${left.join(', ')}.`}
    </p>
  );
}

// ─── One check ──────────────────────────────────────────────────────────────

export function CheckHistory({ auditId, history, readings, ruleId, by }: { auditId: string; history: RuleHistoryDto; readings: Reading[]; ruleId: string; by: 'pages' | 'share' }) {
  const { crawl } = history.audits.at(-1)!;
  const links = issueLinks({ auditId, crawl }, ruleId).slice(0, -1);
  // As on the report: a crawl that read far less has fewer pages with the issue for that alone. The table has it.
  const left = passedOver(history.audits);
  const leftOut = leftOutNote(history);
  const breaks = readings.filter(({ audit }) => apart(audit));
  return (
    <>
      <section className="tbl p-4" aria-label="Chart">
        <HistoryChart readings={readings.filter(({ audit }) => !left.has(audit.auditId))} by={by} />
        {leftOut && <p className="mt-2 text-[13px] text-[var(--color-text-muted)]">{leftOut}.</p>}
        {breaks.length > 0 && (
          <p className="mt-2 text-[13px] text-[var(--color-text-muted)]">
            From these audits on the numbers do not compare with those before: {breaks.map(({ audit }) => `${formatDate(audit.startedAt, history.audits.map((one) => one.startedAt))} (${whyApart(audit)})`).join('; ')}.
          </p>
        )}
      </section>
      {readings.length === 1 && (
        <p className="mt-3 text-[13px] text-[var(--color-text-secondary)]">{firstOf(history)} The next one gives it a history.</p>
      )}
      {links.length > 0 && (
        <p className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
          {links.map(({ to, label }) => (
            <Link key={to} to={to} className="inline-block min-h-6 leading-6 underline underline-offset-[3px]">
              {label}
            </Link>
          ))}
        </p>
      )}
      <h2 className="mt-8 mb-3 text-xl leading-7 font-semibold tracking-[-0.01em]">Audit by audit</h2>
      <AuditReadings auditId={auditId} readings={readings} ruleId={ruleId} />
      <HistoryNotes history={history} />
    </>
  );
}

/** The chart's numbers, the newest audit first */
function AuditReadings({ auditId, readings, ruleId }: { auditId: string; readings: readonly Reading[]; ruleId: string }) {
  return (
    <div className="table-sticky">
      <table className="tbl text-[13px] min-w-[820px]">
        <thead>
          <tr>
            <th scope="col">Audit</th>
            <th scope="col" className="num">Pages checked</th>
            <th scope="col" className="num">Fail</th>
            <th scope="col" className="num">Warn</th>
            <th scope="col" className="num">Share</th>
            <th scope="col">Against the completed audit before it</th>
          </tr>
        </thead>
        <tbody>
          {readings
            .map((reading, index) => ({ reading, last: before(readings, index) }))
            .reverse()
            .map(({ reading, last }) => {
              const { audit, affected, checked, fail, warn, share } = reading;
              return (
                <tr key={audit.auditId}>
                  <td className="whitespace-nowrap">
                    <Link to={`/audits/${audit.auditId}`} className="hover:underline underline-offset-[3px]">
                      {formatDate(audit.startedAt, readings.map((one) => one.audit.startedAt))}
                    </Link>
                    {audit.auditId === auditId && <span className="ml-2 label">This audit</span>}
                  </td>
                  <td className="num figure">{checked ? count(checked) : '–'}</td>
                  {affected === null ? (
                    <td colSpan={3} className="num text-[var(--color-text-muted)]">
                      {noReading(reading)}
                    </td>
                  ) : (
                    <>
                      <td className={`num figure ${fail ? '' : 'text-[var(--color-text-muted)]'}`}>{count(fail ?? 0)}</td>
                      <td className={`num figure ${warn ? '' : 'text-[var(--color-text-muted)]'}`}>{count(warn ?? 0)}</td>
                      <td className="num figure">{percent(share ?? 0)}</td>
                    </>
                  )}
                  <td className="text-[var(--color-text-secondary)]">
                    <Against reading={reading} last={last} ruleId={ruleId} />
                  </td>
                </tr>
              );
            })}
        </tbody>
      </table>
    </div>
  );
}

function Against({ reading, last, ruleId }: { reading: Reading; last: Reading | null; ruleId: string }) {
  const { audit, affected } = reading;
  if (audit.partial) return <>Interrupted after {count(audit.pages)} {audit.pages === 1 ? 'page' : 'pages'}: a part of the site, and never what a later audit is held against.</>;
  if (!audit.since) return <span className="text-[var(--color-text-muted)]">The first in this list</span>;
  const { since } = audit;
  return (
    <>
      <span className="text-[var(--color-text)]">
        {affected === null || last === null ? 'No number to hold it against' : affected === last.affected ? 'As many pages' : <><span className="figure">{signed(affected - last.affected!)}</span> {Math.abs(affected - last.affected!) === 1 ? 'page' : 'pages'}</>}
      </span>
      {since.missingPages > 0 && ` · ${count(since.missingPages)} of its pages not checked this time`}
      {since.newPages > 0 && ` · ${count(since.newPages)} checked for the first time`}
      {apart(audit) && ` · ${whyApart(audit)}`}
      {since.engineChanged && ` · engine ${audit.engineVersion}`}{' '}
      <Link to={`/compare/${audit.auditId}/${since.auditId}?rule=${encodeURIComponent(ruleId)}`} className="underline underline-offset-[3px] text-[var(--color-text)] whitespace-nowrap">
        Compare
      </Link>
    </>
  );
}

// ─── Every check ────────────────────────────────────────────────────────────

const linesFor = (history: RuleHistoryDto, params: URLSearchParams): HistoryLine[] => {
  const find = (params.get('q') ?? '').trim().toLowerCase();
  const category = params.get('category');
  return sortLines(
    historyLines(history).filter(({ rule }) => (!category || rule.categoryId === category) && (!find || [issueNameOf(rule), rule.ruleName, rule.ruleId].some((text) => text.toLowerCase().includes(find)))),
    params.get('sort') ?? '-now'
  );
};

export function EveryCheck({ auditId, history, params, onChange }: { auditId: string; history: RuleHistoryDto; params: URLSearchParams; onChange: ReturnType<typeof useAddress>[1] }) {
  const navigate = useNavigate();
  const lines = linesFor(history, params);
  const sort = params.get('sort') ?? '-now';
  const from = Math.min(Math.max(0, Number.parseInt(params.get('from') ?? '0', 10) || 0), Math.max(0, lines.length - 1));
  const shown = lines.slice(from, from + PER_PAGE);
  const last = history.audits.at(-1)!;
  const since = history.audits.find((audit) => audit.auditId === last.since?.auditId);
  const none = nothingAudited({ status: last.status, pagesAudited: last.pages });
  const press = (name: string) => {
    const first = name === 'name' ? 'name' : `-${name}`;
    onChange({ sort: sort === first ? (name === 'name' ? '-name' : name) : first, from: null });
  };
  const head = (name: string, label: string, title?: string) => (
    <SortHead name={name} sort={sort} number={name !== 'name'} title={title} onSort={press}>
      {label}
    </SortHead>
  );
  return (
    <>
      <p className="mb-2 text-[13px] text-[var(--color-text-secondary)]" aria-live="polite">
        {none
          ? 'Checks are listed by what this audit found. A check chosen above has its history in the audits before.'
          : history.audits.length === 1
          ? `${firstOf(history)} The next one gives its issues a history.`
          : `${count(lines.length)} ${lines.length === 1 ? 'check' : 'checks'} with an issue in the last ${history.audits.length} audits${last.partial ? '. This audit was interrupted, so its numbers are of a part of the site' : ''}.`}
      </p>
      {none ? (
        <NoPages auditId={auditId} />
      ) : lines.length === 0 ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
          No check matches.{' '}
          <button type="button" className="underline underline-offset-[3px]" onClick={() => onChange({ q: null, category: null })}>
            Show every check
          </button>
        </p>
      ) : (
        <Paged offset={from} shown={shown.length} total={lines.length} size={PER_PAGE} top={TABLE} onMove={(next) => onChange({ from: next ? String(next) : null })}>
          <div className="table-sticky">
            <table id={TABLE} className="tbl text-[13px] min-w-[820px] max-[919px]:min-w-[940px] scroll-mt-[calc(var(--header-height)+16px)]">
              <thead>
                <tr>
                  {head('name', 'Check')}
                  <th scope="col">Pages with it, by audit</th>
                  {head('before', since ? new Date(since.startedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'Before', 'Pages with it in the completed audit before this one')}
                  {head('now', 'This audit', 'Pages with it in this audit')}
                  {head('change', 'Difference', 'Pages more or fewer. Fewer is not the same as fixed.')}
                  {head('share', 'Share', 'Of the pages it measured in this audit')}
                  <th scope="col">Category</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(({ rule, readings, now, before: held, change }) => (
                  <tr
                    key={rule.ruleId}
                    className="cursor-pointer hover:bg-[var(--color-bg-hover)]"
                    onClick={(event) => {
                      if ((event.target as HTMLElement).closest('a') || window.getSelection()?.toString()) return;
                      void navigate(historyHref(auditId, rule.ruleId));
                    }}
                  >
                    <td className="min-w-[220px]">
                      <Link to={historyHref(auditId, rule.ruleId)} className="font-medium hover:underline underline-offset-[3px]">
                        {issueNameOf(rule)}
                      </Link>
                      <span className="block figure text-xs text-[var(--color-text-muted)]">
                        {rule.ruleName} · {rule.ruleId}
                        {rule.advisory && ' · advisory'}
                      </span>
                    </td>
                    <td>
                      <Sparkline readings={readings} width={150} height={24} />
                    </td>
                    <td className="num figure text-[var(--color-text-secondary)]">{held ? count(held.affected!) : '–'}</td>
                    <td className="num figure" title={now.affected === null ? noReading(now) : undefined}>{now.affected === null ? '–' : count(now.affected)}</td>
                    <td className={`num figure ${change ? '' : 'text-[var(--color-text-muted)]'}`}>{change === null ? '–' : signed(change)}</td>
                    <td className="num figure">{now.share === null ? '–' : percent(now.share)}</td>
                    <td className="label whitespace-nowrap">{CATEGORY_NAMES[rule.categoryId] ?? rule.categoryId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Paged>
      )}
      <HistoryNotes history={history} />
    </>
  );
}
