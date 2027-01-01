/**
 * One issue of an audit, whole: what it is worth, how to fix it and why, what
 * was seen, how it went crawl by crawl, where it is, and every page with it.
 *
 * It is one step of the fix queue, so its head leads to the issue before and
 * the one after. Each number is the length of the list it opens: the pages are
 * counted by the same read that lists them, and the broken links by "All
 * links". An audit of one page has no pages to list, so it says what was seen.
 *
 * A check whose finding is a link has two columns more, from the list of all
 * links: where the first of a page's links leads, and its text.
 */

import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { AllLinksDto, AuditDetail, RuleHistoryDto } from '../../electron/shared/ipc-types.js';
import type { LinkRow } from '../../src/storage/audits-db/links-model.js';
import type { RuleSummary } from '../../src/dashboard/contract.js';
import { coversSeveralHosts } from '../../src/pages/page-label.js';
import { SITE_WIDE_HINT, siteWideKind } from '../../src/reporters/site-wide.js';
import { BarsOrList } from '../components/BarsOrList.js';
import { ExportCsv } from '../components/ExportCsv.js';
import { CopyBrief } from '../components/CopyBrief.js';
import { FixText } from '../components/FixText.js';
import { IssueWhere } from '../components/IssueWhere.js';
import { NoPages, nothingAudited } from '../components/NothingAudited.js';
import { PageError, readFailure } from '../components/PageError.js';
import { Paged } from '../components/Pager.js';
import { PanelHost } from '../components/page-panel/PagePanel.js';
import { usePanel, usePanelList } from '../components/page-panel/usePanel.js';
import { leftOutNote } from '../components/ScorePanel.js';
import { SearchField } from '../components/SearchField.js';
import { StatusShape, type StatusKind } from '../components/Status.js';
import { UrlEnds, UrlList, UrlText } from '../components/UrlText.js';
import { Columns, ChangeMark, PAGES, amount, number, shareText, type ChartTone, type Column } from '../components/charts/index.js';
import { useAuditMenu } from '../components/shell/AuditShell.js';
import { issueLinks, useIssueHistory } from '../components/site-views/IssueTrends.js';
import { getReads } from '../lib/api-client.js';
import { checkState } from '../lib/checks.js';
import { formatRuleIdAsName } from '../lib/format.js';
import { CATEGORY_NAMES, fixOf, formatPoints, rankedFixes, type Fix } from '../lib/fixes.js';
import { useAsync, useHeld } from '../lib/hooks.js';
import { before, passedOver, readingsOf } from '../lib/issue-history.js';
import { pagesHref } from '../lib/page-links.js';
import { changeOf, type Change } from '../lib/site-reports.js';
import { issueHref, linksHref, reportHref } from '../lib/site-view-links.js';
import { useAddress } from '../lib/useAddress.js';
import '../components/report.css';

const PER_PAGE = 50;
const TABLE = 'issue-pages';
/** Rows of the two charts of where it is */
const MOST = 6;

/** The checks whose finding is a link: which of the audit's links they judge */
const LINK_RULES: Record<string, 'internal' | 'external'> = { 'links-broken-internal': 'internal', 'links-external-valid': 'external' };

export function IssuePage() {
  const { id = '', ruleId: rule = '' } = useParams();
  const detail = useAsync(() => getReads().getAuditDetail(id), [id]);
  const audit = detail.data?.audit;
  useAuditMenu({ auditId: id, domain: audit?.domain, current: 'report', crawl: audit?.crawl });

  const history = useIssueHistory(id, audit !== undefined && audit.status !== 'running');
  const held = useHeld(audit ? id : '', history.loading || (audit !== undefined && audit.status !== 'running' && !history.data && !history.error));

  const failure = readFailure(detail) ?? (!detail.loading && !detail.data ? 'not-found' : null);
  if (failure && !(failure === 'read-failed' && detail.data)) {
    return (
      <PageError
        kind={failure}
        {...(failure === 'read-failed' && { title: 'The issue could not be read', message: detail.error! })}
        onRetry={failure === 'not-found' ? undefined : detail.reload}
      />
    );
  }
  if (!detail.data || !audit || held) return <div className="min-h-[60vh]" aria-busy="true" />;
  if (nothingAudited(audit)) {
    return (
      <div className="audit-page">
        <h1 className="mb-4 text-xl leading-7 font-semibold">Issue</h1>
        <NoPages auditId={id} />
      </div>
    );
  }
  const category = detail.data.result.categoryResults.find((one) => one.results.some((result) => result.ruleId === rule));
  const found = category?.results.find((result) => result.ruleId === rule) as RuleSummary | undefined;
  if (!category || !found) {
    return (
      <PageError kind="not-found" title="This audit has no such check" message={`It did not run “${rule}”, or the check has another name now.`} links={[{ to: reportHref(id), label: 'Open the report' }]} />
    );
  }
  // Another issue is another screen: its search and its place in the list start anew, and the heading takes the focus
  const issue = <Issue key={rule} auditId={id} detail={detail.data} categoryId={category.categoryId} rule={found} history={history.data} />;
  // A page opens over this list and not over all pages, so that the next one has the issue too and closing it is back here
  return audit.crawl ? (
    <PanelHost auditId={id} back="Issue" check={rule}>
      {issue}
    </PanelHost>
  ) : (
    issue
  );
}

function Issue({ auditId, detail, categoryId, rule, history }: { auditId: string; detail: AuditDetail; categoryId: string; rule: RuleSummary; history: RuleHistoryDto | null }) {
  const { audit, result, ruleMetadata } = detail;
  const { ruleId } = rule;
  const { crawl } = audit;
  const meta = ruleMetadata[ruleId];
  const fix = fixOf(categoryId, rule, meta);
  const queue = useMemo(() => rankedFixes({ ...result, overallScore: result.overallScore ?? 0 }, ruleMetadata), [result, ruleMetadata]);
  const place = queue.findIndex((one) => one.ruleId === ruleId);
  const name = meta?.name ?? formatRuleIdAsName(ruleId);
  const state = checkState(rule);
  const status: StatusKind = fix ? (rule.advisory ? 'advisory' : fix.status) : state === 'notmeasured' ? 'not-measured' : 'pass';
  const said = [fix ? (fix.status === 'fail' ? 'fails' : 'warns') : state === 'notmeasured' ? 'not measured' : 'passes', rule.advisory && 'advisory, not scored', fix?.override === 'ignore' && 'ignored by config'].filter(Boolean).join(', ');

  return (
    <div className="audit-page">
      <header>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 min-h-8">
          <p className="mr-auto text-[13px] text-[var(--color-text-secondary)]">
            <Link to={reportHref(auditId)} className="report-hit report-link">
              Fix queue
            </Link>
            {place >= 0 && (
              <span className="figure"> / {String(place + 1).padStart(2, '0')} of {queue.length}</span>
            )}
          </p>
          {place >= 0 && (
            <nav aria-label="Issues of the queue" className="flex gap-2">
              <Step to={queue[place - 1]} auditId={auditId} label="Previous issue" path="M5 9V1M1.5 4.5L5 1l3.5 3.5" />
              <Step to={queue[place + 1]} auditId={auditId} label="Next issue" path="M5 1v8M1.5 5.5L5 9l3.5-3.5" named />
            </nav>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-start gap-x-6 gap-y-3">
          <div className="min-w-0 flex-[1_1_320px]">
            <h1 data-title={`${fix?.headline ?? name} · ${audit.domain}`} className="flex gap-2.5 text-xl leading-7 font-semibold tracking-[-0.01em]">
              <span className="queue-shape !mt-[9px]"><StatusShape status={status} /></span>
              <span className="min-w-0 [overflow-wrap:anywhere]"><FixText text={fix?.headline ?? name} /></span>
            </h1>
            <p className="mt-0.5 figure text-xs text-[var(--color-text-muted)] [overflow-wrap:anywhere]">
              {ruleId} · {CATEGORY_NAMES[categoryId] ?? categoryId} · {said}
            </p>
          </div>
          {fix && (
            <div className="flex flex-wrap items-start gap-2">
              <CopyBrief fix={fix} url={result.url} />
              {crawl && <ExportCsv label="Export CSV of the pages with this issue" save={(delimiter) => getReads().exportPages(auditId, { filters: [`issue=${ruleId}`], columns: COLUMNS }, delimiter)} />}
            </div>
          )}
        </div>
      </header>
      {fix ? (
        <Found auditId={auditId} detail={detail} fix={fix} rule={rule} crawl={crawl} history={history} capped={Boolean(result.scoreCap)} />
      ) : (
        <div className="mt-5 tbl p-6">
          <h2 className="text-base leading-6 font-semibold">{state === 'notmeasured' ? 'This check took no reading' : crawl ? 'No page has this issue' : 'The page does not have this issue'}</h2>
          <p className="mt-1 text-[13px] text-[var(--color-text-secondary)] max-w-[72ch] [overflow-wrap:anywhere]">{rule.message}</p>
          <Ways auditId={auditId} ruleId={ruleId} crawl={false} />
        </div>
      )}
    </div>
  );
}

function Step({ to, auditId, label, path, named = false }: { to: Fix | undefined; auditId: string; label: string; path: string; named?: boolean }) {
  const inside = (
    <>
      <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
        <path d={path} fill="none" stroke="currentColor" strokeWidth="1.4" />
      </svg>
      {named && label}
    </>
  );
  const shape = `btn ${named ? '' : 'btn-icon'}`;
  // At an end of the queue the button stays, so the other does not move under the pointer
  if (!to) return <button type="button" disabled aria-label={label} className={shape}>{inside}</button>;
  return (
    <Link to={issueHref(auditId, to.ruleId)} aria-label={`${label}: ${to.headline}`} title={to.headline} className={shape}>
      {inside}
    </Link>
  );
}

/** What the page table shows of a page, and what its export has */
const COLUMNS = ['url', 'finding', 'inlinks'];

function Found({ auditId, detail, fix, rule, crawl, history, capped }: { auditId: string; detail: AuditDetail; fix: Fix; rule: RuleSummary; crawl: boolean; history: RuleHistoryDto | null; capped: boolean }) {
  const { ruleId, status: tone } = fix;
  // Counted by the list itself, so the number above and the rows below are one answer
  const all = useAsync(() => (crawl ? getReads().listPages(auditId, { filters: [`issue=${ruleId}`], columns: ['url'], limit: 1 }) : Promise.resolve(null)), [auditId, ruleId, crawl]);
  const pages = all.data?.stored ? all.data.total : fix.affectedPages;
  const scope = crawl ? LINK_RULES[ruleId] : undefined;
  const broken = useAsync(() => (scope ? getReads().listAllLinks(auditId, { list: 'targets', scope, check: 'broken', sort: '-links', limit: MOST }) : Promise.resolve(null)), [auditId, scope]);
  const targets = broken.data?.stored && broken.data.list === 'targets' && broken.data.total > 0 ? broken.data : null;

  const own = history?.rules.find((one) => one.ruleId === ruleId);
  const readings = history && own ? readingsOf(history, own) : [];
  const last = readings.length > 0 ? before(readings, readings.length - 1) : null;
  const since = readings.at(-1)?.audit.since;
  const change = last && !readings.at(-1)!.audit.partial ? changeOf(pages, last.affected, tone, 'pages', since?.notices.some(({ code }) => code === 'different-coverage') ? 'unlike' : true) : null;
  const dates = readings.map(({ audit }) => audit.startedAt);
  const left = passedOver(readings.map(({ audit }) => audit));
  const columns = readings.flatMap(({ audit, affected }): Column[] =>
    // An interrupted crawl, or one far shorter than the next, read a part of the site: fewer pages there are not fewer pages with it
    (audit.partial && audit.auditId !== auditId) || left.has(audit.auditId) ? [] : [{ id: audit.auditId, label: dayOf(audit.startedAt, dates), value: affected, to: audit.auditId === auditId || !affected ? null : issueHref(audit.auditId, ruleId) }]
  );
  const wide = siteWideKind(fix);
  const where = crawl && pages > 0 && (
    <Part title="Where it is on the site">
      <IssueWhere auditId={auditId} ruleId={ruleId} total={pages} tone={tone} most={MOST} />
    </Part>
  );

  return (
    <>
      <dl className="issue-figures mt-5">
        <Figure name="Worth" value={fix.advisory ? '0' : formatPoints(fix.points)} note={fix.advisory ? 'points: advisory, not scored' : capped ? 'points, once the cap is lifted' : 'points'} />
        {crawl && <Figure name="Pages with it" value={number(pages)} change={change} />}
        {targets ? (
          <>
            <Figure name="Broken links" value={number(targets.links)} />
            <Figure name="Addresses to repair" value={number(targets.total)} />
          </>
        ) : (
          crawl && (
            <>
              <Figure name="Of the pages checked" value={shareText(pages, fix.measuredPages)} note={`of ${number(fix.measuredPages)}`} />
              {fix.split && <Figure name="Fails and warnings" value={`${number(fix.split.failed)} / ${number(fix.split.warned)}`} note="pages" />}
              {!fix.split && wide && <Figure name="It is about" value={{ site: 'the whole site', host: 'each host', 'every-page': 'every page' }[wide]} words title={SITE_WIDE_HINT[wide]} />}
            </>
          )
        )}
      </dl>

      <div className={`mt-7 grid gap-x-12 gap-y-7 ${crawl ? 'min-[1100px]:grid-cols-2' : ''}`}>
        <div className="min-w-0 max-w-[72ch] space-y-4">
          <Part title="How to fix">
            <p className="[overflow-wrap:anywhere]">
              <FixText text={fix.howTo} />
            </p>
          </Part>
          {fix.description && (
            <Part title="Why it matters">
              <p className="text-[var(--color-text-secondary)]">{fix.description.replace(/\.$/, '')}.</p>
            </Part>
          )}
          <Part title="What we saw">
            <p className="text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
              {fix.messageFrom && 'On one page: '}
              {rule.message}
            </p>
          </Part>
          <Ways auditId={auditId} ruleId={ruleId} crawl={crawl} />
        </div>
        {crawl && (
          <div className="min-w-0 space-y-7">
            {columns.length > 1 && (
              <Part title="Pages with it, by crawl">
                <LastFirst key={columns.length}>
                  <Columns label="Pages with it, by crawl" columns={columns} unit={PAGES} tone={tone} />
                </LastFirst>
                {leftOutNote(history) && <p className="mt-2 text-xs text-[var(--color-text-muted)]">{leftOutNote(history)}</p>}
              </Part>
            )}
            {!targets && where}
          </div>
        )}
        {targets && (
          <Part title="Where the links lead">
            <Targets auditId={auditId} answer={targets} tone={tone} scope={scope!} />
          </Part>
        )}
        {targets && where}
      </div>

      {crawl && <IssuePages auditId={auditId} ruleId={ruleId} scope={targets ? scope : undefined} total={pages} withHost={coversSeveralHosts(detail.result)} />}
    </>
  );
}

/** "Dec 24", and with its time where another of them is of the same day */
function dayOf(iso: string, all: readonly string[]): string {
  const day = (one: string) => new Date(one).toDateString();
  const several = all.filter((one) => day(one) === day(iso)).length > 1;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + (several ? ` ${new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })}` : '');
}

/** More crawls than fit: the last of them is what is looked for, so it is the one in view */
function LastFirst({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = box.current?.firstElementChild;
    if (list) list.scrollLeft = list.scrollWidth;
  }, []);
  return <div ref={box}>{children}</div>;
}

function Figure({ name, value, note, change, words = false, title }: { name: string; value: string; note?: string; change?: Change | null; /** The value is no number */ words?: boolean; title?: string }) {
  return (
    <div title={title}>
      <dt>{name}</dt>
      <dd className={words ? undefined : 'figure'}>
        {value}
        {note && <small>{note}</small>}
        {change && <small title={change.why}><ChangeMark change={change} /></small>}
      </dd>
    </div>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="min-w-0 text-sm">
    <h2 className="mb-2 text-sm font-semibold">{title}</h2>
    {children}
  </section>
);

/** The check's result in the report, and its other views */
function Ways({ auditId, ruleId, crawl }: { auditId: string; ruleId: string; /** It is on pages, which the page list and the folders have */ crawl: boolean }) {
  // Where it is on the site is on this screen, with its own way to the folders
  const others = issueLinks({ auditId, crawl }, ruleId).filter(({ to }) => !to.includes('/folders?'));
  return (
    <p className="flex flex-wrap gap-x-4 text-[13px]">
      {[{ to: `${reportHref(auditId)}#rule-${ruleId}`, label: 'Full check result' }, ...(crawl ? [{ to: pagesHref(auditId, `issue=${ruleId}`), label: 'In the page list' }] : []), ...others].map(({ to, label }) => (
        <Link key={to} to={to} className="report-hit report-link">
          {label}
        </Link>
      ))}
    </p>
  );
}

function Targets({ auditId, answer, tone, scope }: { auditId: string; answer: Extract<AllLinksDto, { list: 'targets' }>; tone: ChartTone; scope: string }) {
  return (
    <>
      <BarsOrList
        label="Links by the broken address they lead to"
        kind="ranking"
        unit={['link', 'links']}
        nameWidth={200}
        parts={answer.rows.map(({ target, links }) => ({ id: target.url, label: target.url, name: <UrlEnds url={shown(target.url, scope)} />, value: links, tone, to: linksHref(auditId, { target: target.url }) }))}
      />
      <Link to={linksHref(auditId, { list: 'targets', scope, check: 'broken' })} className="report-hit report-link text-[13px]">
        {answer.total === 1 ? 'The address' : `All ${number(answer.total)} addresses`} in the list of links
      </Link>
    </>
  );
}

/** Two cells: where the first broken link of a page leads, and its text */
function Leads({ auditId, links, scope }: { auditId: string; links: PageLinks | undefined; scope: string }) {
  if (!links) {
    return (
      <>
        <td data-cell="leads" data-empty="">–</td>
        <td data-cell="anchor" data-empty="">–</td>
      </>
    );
  }
  const { first: { target, anchor }, more } = links;
  return (
    <>
      <td data-cell="leads">
        <Link to={linksHref(auditId, { target: target.url })} title={target.url} className="flex min-h-6 min-w-0 items-center overflow-hidden font-mono text-xs underline-offset-[3px] hover:underline">
          <UrlEnds url={shown(target.url, scope)} />
        </Link>
        <span className="figure text-xs text-[var(--color-text-muted)]">
          {target.status ?? 'no answer'}
          {more > 0 && ` · ${number(more)} more`}
        </span>
      </td>
      <td data-cell="anchor">
        <span className="line-clamp-2 [overflow-wrap:anywhere]">{anchor || <span className="text-[var(--color-text-muted)]">no text</span>}</span>
      </td>
    </>
  );
}

/** The protocol says nothing on every row, nor does the site's own host */
function shown(url: string, scope: string): string {
  if (!URL.canParse(url)) return url;
  const { host, pathname, search } = new URL(url);
  return (scope === 'internal' ? '' : host) + pathname + search;
}

interface PageLinks {
  /** The first of them, as the page has it */
  first: LinkRow;
  /** Other addresses with the finding on the page */
  more: number;
}

/** Links one read can have, and how many reads a table may take */
const [CHUNK, READS] = [1000, 10];

/**
 * The broken links of some pages. The list has no filter by several pages, so it
 * is read from its start until it ends; both lists are in the order of the crawl.
 * Of a list longer than all the reads, a page whose links may be cut is left out:
 * no count is better than one that is too small. An address that redirects has
 * the links of the page it leads to (`repeated`): it is a row of the table too.
 */
async function brokenLinksOf(auditId: string, scope: 'internal' | 'external', urls: readonly string[]): Promise<Map<string, PageLinks>> {
  const wanted = new Set(urls);
  const links = new Map<string, LinkRow[]>();
  for (let read = 0; read < READS; read++) {
    const answer = await getReads().listAllLinks(auditId, { list: 'links', scope, check: 'broken', repeated: true, limit: CHUNK, offset: read * CHUNK });
    if (!answer?.stored || answer.list !== 'links') break;
    for (const link of answer.rows) if (wanted.has(link.source.url)) links.set(link.source.url, [...(links.get(link.source.url) ?? []), link]);
    if (answer.rows.length === 0 || (read + 1) * CHUNK >= answer.total) break;
    if (read === READS - 1) links.delete(answer.rows.at(-1)!.source.url);
  }
  return new Map([...links].map(([url, rows]) => [url, { first: rows[0]!, more: new Set(rows.map(({ target }) => target.url)).size - 1 }]));
}

function IssuePages({ auditId, ruleId, scope, total, withHost }: { auditId: string; ruleId: string; /** The audit has the links this check judges, of this kind */ scope?: 'internal' | 'external'; total: number; withHost: boolean }) {
  const [params, setParams] = useAddress();
  const search = params.get('search') ?? '';
  const offset = Math.max(0, Number.parseInt(params.get('from') ?? '', 10) || 0);
  const read = useAsync(() => getReads().listPages(auditId, { filters: [`issue=${ruleId}`], columns: COLUMNS, limit: PER_PAGE, offset, ...(search && { search }) }), [auditId, ruleId, search, offset]);
  const rows = read.data?.rows ?? [];
  const panel = usePanel();
  const whole = { filters: [`issue=${ruleId}`], ...(search && { search }) };
  usePanelList({
    key: `${auditId} ${JSON.stringify(whole)}`,
    urls: read.loading ? [] : rows.map(({ url }) => url),
    offset,
    total: read.data?.total ?? 0,
    perPage: PER_PAGE,
    place: (url) => getReads().getPagePlace(auditId, url, whole),
  });
  const matches = read.data?.total ?? 0;
  const urls = rows.map(({ url }) => url);
  const links = useAsync(() => (scope && urls.length > 0 ? brokenLinksOf(auditId, scope, urls) : Promise.resolve(null)), [auditId, scope, urls.join(' ')]);
  // No columns for what could not be read, or is not known of any of them
  const leads = links.data && links.data.size > 0 ? links.data : null;
  return (
    <section aria-labelledby="issue-pages-title" className="mt-9">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3">
        <h2 id="issue-pages-title" className="text-xl leading-7 font-semibold tracking-[-0.01em]">Pages</h2>
        <span className="mr-auto text-sm text-[var(--color-text-secondary)]">{search && read.data ? `${number(matches)} of ${amount(total, PAGES)}` : amount(total, PAGES)}</span>
        <SearchField value={search} onChange={(next) => setParams({ search: next, from: null })} placeholder="Find in address" label="Find a page by its address or title" />
      </div>
      {read.error ? (
        <p role="alert" className="tbl p-4 text-[13px]" style={{ color: 'var(--color-fail)' }}>
          The pages could not be read: {read.error}{' '}
          <button type="button" className="report-hit report-link" onClick={read.reload}>
            Try again
          </button>
        </p>
      ) : !read.data ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">Reading the pages…</p>
      ) : rows.length === 0 ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
          {read.data.notice ?? (search ? `No page with this issue matches “${search}”.` : offset > 0 ? 'The list is shorter than that.' : 'No page is stored with this issue.')}{' '}
          {(search || offset > 0) && (
            <button type="button" className="report-hit report-link" onClick={() => setParams({ search: null, from: null })}>
              Show every page
            </button>
          )}
        </p>
      ) : (
        <div id={TABLE} aria-busy={read.loading} className={`queue-start ${matches > PER_PAGE ? 'pt-3' : ''}`}>
          <Paged offset={offset} shown={rows.length} total={matches} size={PER_PAGE} top={TABLE} onMove={(to) => setParams({ from: to > 0 ? String(to) : null })}>
            <UrlList urls={urls} withHost={withHost} className="table-sticky">
              <table className={`tbl issue-pages text-[13px] ${leads ? 'has-links' : ''}`}>
                <thead>
                  <tr>
                    <th>Page</th>
                    <th>What we saw</th>
                    {leads && <th data-cell="leads">Leads to</th>}
                    {leads && <th data-cell="anchor">Link text</th>}
                    <th className="num" data-cell="inlinks" title="Pages of the site with a link here. A page can have several; the panel counts them all.">Pages linking in</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.url} aria-current={panel.address?.url === row.url || undefined} className="row-link hover:bg-[var(--color-bg-hover)]">
                      <td>
                        <Link {...panel.to(row.url)} data-page={row.url} className="row-link-target block font-mono text-xs leading-5 underline-offset-[3px] hover:underline">
                          <UrlText url={row.url} />
                        </Link>
                      </td>
                      <td>
                        <span className="line-clamp-2 [overflow-wrap:anywhere]" title={typeof row.finding === 'string' ? row.finding : undefined}>
                          {row.finding ?? '–'}
                        </span>
                      </td>
                      {leads && <Leads auditId={auditId} links={leads.get(row.url)} scope={scope!} />}
                      <td className="num figure" data-cell="inlinks">{typeof row.inlinks === 'number' ? number(row.inlinks) : '–'}<span className="issue-unit"> {row.inlinks === 1 ? 'page links' : 'pages link'} here</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </UrlList>
          </Paged>
        </div>
      )}
    </section>
  );
}
