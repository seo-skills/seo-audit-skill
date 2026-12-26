/**
 * Every page of one audit: ready-made views, filters, any column, any order,
 * and the whole result as CSV. All of it is in the address, so a view can be
 * shared, reloaded and come back to.
 */

import { AuditBar } from '../components/site-views/AuditNav.js';
import { useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { useAddress } from '../lib/useAddress.js';
import { formatDate } from '../lib/format.js';
import { PER_PAGE, filterWords, pageListState } from '../lib/page-list.js';
import { PAGE_VIEWS } from '../../src/storage/audits-db/page-explorer-model.js';
import { PageError, readFailure } from '../components/PageError.js';
import { Pager } from '../components/Pager.js';
import { PanelHost } from '../components/page-panel/PagePanel.js';
import { usePanel, usePanelList } from '../components/page-panel/usePanel.js';
import { SearchField } from '../components/SearchField.js';
import { count } from '../components/compare/words.js';
import { ExportCsv } from '../components/ExportCsv.js';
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
    return <p className="max-w-[var(--content-max-width)] mx-auto p-6 text-sm text-[var(--color-text-muted)]">Reading the pages…</p>;
  }
  const { audit, stored, notice, total } = overview;
  return (
    <div className="px-4 md:px-6 pb-10">
      <AuditBar auditId={auditId} domain={audit.domain} current="pages" crawl={audit.pagesAudited !== 1} />
      <h1 data-title={`Pages · ${audit.domain}`} className="pt-1 text-xl leading-7 font-semibold">Pages</h1>
      <p className="mt-1 figure text-xs text-[var(--color-text-muted)] [overflow-wrap:anywhere]">
        {audit.domain} · {formatDate(audit.startedAt)}
        {stored && ` · ${count(total)} ${total === 1 ? 'URL' : 'URLs'}`}
      </p>
      {notice && <p className="mt-4 text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">{notice}</p>}
      {stored && <PageList auditId={auditId} overview={overview} />}
    </div>
  );
}

function PageList({ auditId, overview }: { auditId: string; overview: PagesOverviewDto }) {
  const [params, setParams] = useAddress();
  const { query, view, ownColumns, sort, problem } = pageListState(params);
  const listed = useAsync(async () => (problem ? null : getReads().listPages(auditId, query)), [auditId, JSON.stringify(query), problem]);
  /** Any change but a move through the list starts it over */
  const set = (next: Parameters<typeof setParams>[0]) => setParams({ from: null, ...next });

  const rules = new Map(overview.rules.map((rule) => [rule.ruleId, rule.ruleName]));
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
  const narrowed = view.id !== 'all' || query.filters.length > 0 || Boolean(query.search);

  const pager = <Pager offset={query.offset} shown={rows.length} total={total} size={PER_PAGE} top={LIST} onMove={(to) => setParams({ from: to > 0 ? String(to) : null })} />;

  return (
    <>
      <div id={LIST} className="flex flex-wrap gap-1.5 mt-5 mb-4" role="group" aria-label="Views">
        {/* A view that holds every page, or none, narrows nothing */}
        {PAGE_VIEWS.filter(({ id }) => id === view.id || id === 'all' || ((counts.get(id) ?? 0) > 0 && counts.get(id) !== overview.total)).map((one) => {
          const on = one.id === view.id && (one.id !== 'all' || !narrowed);
          return (
            <button
              key={one.id}
              type="button"
              title={one.hint}
              aria-pressed={on}
              className="btn"
              style={on ? { backgroundColor: 'var(--color-accent)', borderColor: 'var(--color-accent)', color: 'var(--color-on-accent)' } : undefined}
              onClick={() => set({ view: one.id === 'all' ? null : one.id, sort: null, ...(one.id === 'all' && { f: null, q: null }) })}
            >
              {one.label}
              <span className="figure opacity-70">{count(counts.get(one.id) ?? 0)}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <SearchField value={query.search ?? ''} onChange={(q) => set({ q })} placeholder="Find in URL or title" label="Find pages by URL or title" />
        {overview.hosts.length > 1 && (
          <select
            className="field max-w-[260px]"
            aria-label="Host"
            value={query.filters.find(isHostFilter)?.slice(HOST_FILTER.length) ?? ''}
            onChange={(event) =>
              set({ f: [...query.filters.filter((one) => !isHostFilter(one)), ...(event.target.value ? [HOST_FILTER + event.target.value] : [])] })
            }
          >
            <option value="">All {count(overview.hosts.length)} hosts</option>
            {overview.hosts.map(({ host, count: pages }) => (
              <option key={host} value={host}>
                {host} ({count(pages)})
              </option>
            ))}
          </select>
        )}
        <FilterBuilder rules={overview.rules} fields={fields} onAdd={(filter) => set({ f: [...query.filters.filter((one) => one !== filter), filter] })} />
        <ColumnChooser columns={query.columns} fields={fields} isDefault={ownColumns} onChange={(columns) => setParams({ cols: columns?.join(',') })} />
        <div className="md:ml-auto">
          <ExportCsv label="Export CSV of these pages" disabled={Boolean(problem) || total === 0} save={(delimiter) => getReads().exportPages(auditId, whole, delimiter)} />
        </div>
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

      <p className="mb-2 text-[13px] text-[var(--color-text-secondary)]" aria-live="polite">
        {!problem && listed.data && `${count(total)} ${total === 1 ? 'page' : 'pages'}${narrowed ? ` of ${count(overview.total)}` : ''}${view.id === 'all' ? '' : `. ${view.hint}.`}`}
      </p>

      {problem || listed.error ? (
        <p role="alert" className="text-[13px]" style={{ color: 'var(--color-fail)' }}>
          {problem ?? `The pages could not be read: ${listed.error}`}{' '}
          <button type="button" className="underline underline-offset-[3px]" onClick={problem ? () => set({ f: null, view: null, sort: null }) : listed.reload}>
            {problem ? 'Clear filters' : 'Try again'}
          </button>
        </p>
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
            'No page matches these filters.'
          )}
        </p>
      ) : (
        <>
          {total > PER_PAGE && <div className="-mt-3 mb-3">{pager}</div>}
          <PageTable columns={listed.data!.columns} rows={rows} sort={sort} onSort={(next) => set({ sort: next })} busy={listed.loading} panel={panel} withHost={overview.hosts.length > 1} />
          {pager}
        </>
      )}
    </>
  );
}
