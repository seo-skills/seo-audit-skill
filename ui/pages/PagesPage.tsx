/**
 * Every page of one audit: a bar of what they are, then one row of ready-made
 * views, filters and columns, then the table. Any order, and the whole result as CSV. All of it is in the address, so a view can be
 * shared, reloaded and come back to.
 */

import { AuditBar } from '../components/site-views/AuditNav.js';
import { Notice, ReadProblem, ScreenHead } from '../components/site-views/AuditScreen.js';
import { useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { issueNameOf } from '../lib/fixes.js';
import { rowUnit, urlsWords } from '../lib/url-counts.js';
import { amount } from '../components/charts/index.js';
import { useAddress } from '../lib/useAddress.js';
import { formatDate } from '../lib/format.js';
import { PER_PAGE, filterWords, listedColumns, pageListState } from '../lib/page-list.js';
import { PAGE_VIEWS, screenLabel } from '../../src/storage/audits-db/page-explorer-model.js';
import { NoPages, nothingAudited } from '../components/NothingAudited.js';
import { PageError, readFailure } from '../components/PageError.js';
import { Pager } from '../components/Pager.js';
import { PanelHost } from '../components/page-panel/PagePanel.js';
import { usePanel, usePanelList } from '../components/page-panel/usePanel.js';
import { SearchField } from '../components/SearchField.js';
import { count } from '../components/compare/words.js';
import { ExportCsv } from '../components/ExportCsv.js';
import { PageBar } from '../components/pages/PageBar.js';
import { Menu } from '../components/Menu.js';
import { Caret } from '../components/Caret.js';
import { ColumnChooser } from '../components/pages/ColumnChooser.js';
import { FilterBuilder } from '../components/pages/FilterBuilder.js';
import { PageTable } from '../components/pages/PageTable.js';
import type { PagesOverviewDto } from '../../electron/shared/ipc-types.js';

const HOST_FILTER = 'host=';
const LIST = 'page-list';
const isHostFilter = (filter: string) => filter.startsWith(HOST_FILTER);

export function PagesPage() {
  const { id = '' } = useParams();
  const overview = useAsync(() => getReads().getPagesOverview(id), [id]);

  const failure = readFailure(overview) ?? (!overview.data && !overview.loading ? 'not-found' : null);
  if (failure) {
    return (
      <PageError
        kind={failure}
        {...(failure === 'read-failed' && { title: 'The pages could not be read', message: overview.error! })}
        onRetry={failure === 'not-found' ? undefined : overview.reload}
      />
    );
  }
  // The panel reads its page by itself, so a page opened from a link does not wait for the list
  return (
    <PanelHost auditId={id} back="Pages">
      <PagesScreen auditId={id} overview={overview.data} />
    </PanelHost>
  );
}

function PagesScreen({ auditId, overview }: { auditId: string; overview: PagesOverviewDto | null }) {
  if (!overview) {
    return <p className="audit-page text-sm text-[var(--color-text-muted)]">Reading the pages…</p>;
  }
  const { audit, stored, notice } = overview;
  return (
    <div className="audit-page is-wide">
      <AuditBar auditId={auditId} domain={audit.domain} current="pages" crawl={audit.crawl} />
      {stored ? (
        <PageList auditId={auditId} overview={overview} />
      ) : (
        <ScreenHead title="All pages" domain={audit.domain} facts={formatDate(audit.startedAt)} />
      )}
      {!stored && (nothingAudited(audit) ? <NoPages auditId={auditId} /> : notice && <Notice>{notice}</Notice>)}
    </div>
  );
}

function PageList({ auditId, overview }: { auditId: string; overview: PagesOverviewDto }) {
  const address = useAddress();
  const [params, setParams] = address;
  const { query: asked, view, ownColumns, sort, problem } = pageListState(params);
  const columns = listedColumns(asked.columns, ownColumns);
  // The CSV has what the list shows, so it has the title too
  const query = { ...asked, columns: columns.read };
  const listed = useAsync(async () => (problem ? null : getReads().listPages(auditId, query)), [auditId, JSON.stringify(query), problem]);
  const wholeUrls = params.get('wrap') === '1';
  /** Any change but a move through the list starts it over */
  const set = (next: Parameters<typeof setParams>[0]) => setParams({ from: null, ...next });

  const rules = new Map(overview.rules.map((rule) => [rule.ruleId, issueNameOf(rule)]));
  const fields = new Set(overview.fields);
  const counts = new Map(overview.views.map((one) => [one.id, one.count]));
  const rows = listed.data?.rows ?? [];
  const total = listed.data?.total ?? 0;
  const panel = usePanel();
  const { limit: _slice, offset: _from, ...whole } = query;
  usePanelList(
    problem
      ? null
      : {
          key: `${auditId} ${JSON.stringify(whole)}`,
          urls: listed.loading ? [] : rows.map((row) => row.url),
          offset: query.offset,
          total,
          perPage: PER_PAGE,
          place: (url) => getReads().getPagePlace(auditId, url, whole),
        }
  );
  const viewWords = `${view.id === 'all' ? 'All' : screenLabel(view)} ${count(counts.get(view.id) ?? 0)}`;
  const unit = rowUnit(overview.urls);
  const narrowed = view.id !== 'all' || query.filters.length > 0 || Boolean(query.search);

  const pager = { offset: query.offset, shown: rows.length, total, size: PER_PAGE, top: LIST, onMove: (to: number) => setParams({ from: to > 0 ? String(to) : null }) };

  return (
    <>
      <ScreenHead
        title="All pages"
        domain={overview.audit.domain}
        facts={`${formatDate(overview.audit.startedAt)} · ${urlsWords(overview.urls ?? { total: overview.total, files: 0 })}`}
        action={<ExportCsv label="Export CSV of these pages" disabled={Boolean(problem) || total === 0} save={(delimiter) => getReads().exportPages(auditId, whole, delimiter)} />}
      />
      {overview.notice && <Notice>{overview.notice}</Notice>}
      {overview.total > 1 && <PageBar key={auditId} auditId={auditId} address={address} ready={listed.data !== null || Boolean(problem || listed.error)} />}
      <div id={LIST} className="list-tools">
        <SearchField value={query.search ?? ''} onChange={(q) => set({ q })} placeholder="Find in URL or title" label="Find pages by URL or title" />
        <Menu
          label={`View ${viewWords}`}
          align="left"
          button={
            <>
              View{' '}
              <span className="figure font-normal text-[var(--color-text-muted)]">
                {viewWords}
              </span>
              <Caret />
            </>
          }
          // A view that holds every page, or none, narrows nothing
          items={PAGE_VIEWS.filter(({ id }) => id === view.id || id === 'all' || ((counts.get(id) ?? 0) > 0 && counts.get(id) !== overview.total)).map((one) => ({
            label: screenLabel(one),
            hint: count(counts.get(one.id) ?? 0),
            checked: one.id === view.id,
            onSelect: () => set({ view: one.id === 'all' ? null : one.id, sort: null, ...(one.id === 'all' && { f: null, q: null }) }),
          }))}
        />
        <FilterBuilder rules={overview.rules} fields={fields} hosts={overview.hosts} onAdd={(filter) => set({ f: [...query.filters.filter((one) => one !== filter && !(isHostFilter(filter) && isHostFilter(one))), filter] })} />
        <ColumnChooser columns={columns.shown} fields={fields} isDefault={ownColumns} whole={wholeUrls} onWhole={(on) => setParams({ wrap: on ? '1' : null })} onChange={(next) => setParams({ cols: next?.join(',') })} />
        {rows.length > 0 && <Pager {...pager} />}
      </div>

      {query.filters.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 mb-3" role="group" aria-label="Filters">
          {query.filters.map((filter) => (
            <button
              key={filter}
              type="button"
              className="btn max-w-full"
              aria-label={`Remove the filter: ${filterWords(filter, rules)}`}
              onClick={() => set({ f: query.filters.filter((one) => one !== filter) })}
            >
              <span className="truncate leading-normal">{filterWords(filter, rules)}</span>
              <span aria-hidden="true">×</span>
            </button>
          ))}
          <button type="button" className="btn btn-ghost" onClick={() => set({ f: null })}>
            Clear filters
          </button>
        </div>
      )}

      {/* The heading has the number of all pages, so only a narrowed list says its own */}
      <p className={narrowed ? 'mb-3 text-[13px] text-[var(--color-text-secondary)]' : 'sr-only'} aria-live="polite">
        {!problem && listed.data && `${narrowed ? `${count(total)} of ${amount(overview.total, unit)}` : amount(total, unit)}${view.id === 'all' ? '' : `. ${view.hint}.`}`}
      </p>

      {problem || listed.error ? (
        <ReadProblem action={problem ? 'Clear filters' : 'Try again'} onAction={problem ? () => set({ f: null, view: null, sort: null }) : listed.reload}>
          {problem ?? `The pages could not be read: ${listed.error}`}
        </ReadProblem>
      ) : rows.length === 0 ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
          {listed.loading ? (
            'Reading the pages…'
          ) : total > 0 ? (
            <>
              The list ends before this place.{' '}
              <button type="button" className="underline underline-offset-[3px]" onClick={() => setParams({ from: null })}>
                Go to its start
              </button>
            </>
          ) : (
            <>
              No page matches these filters.{' '}
              <button type="button" className="underline underline-offset-[3px]" onClick={() => set({ f: null, q: null, view: null })}>
                Show all {count(overview.total)}
              </button>
            </>
          )}
        </p>
      ) : (
        <>
          <PageTable columns={listed.data!.columns.filter((name) => columns.shown.includes(name))} titled={columns.titled} rows={rows} sort={sort} onSort={(next) => set({ sort: next })} busy={listed.loading} panel={panel} withHost={overview.hosts.length > 1} whole={wholeUrls} />
          <Pager {...pager} />
        </>
      )}
    </>
  );
}
