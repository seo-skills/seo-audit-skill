/**
 * Every page of one audit: ready-made views, filters, any column, any order,
 * and the whole result as CSV. All of it is in the address, so a view can be
 * shared, reloaded and come back to.
 */

import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { useAddress } from '../lib/useAddress.js';
import { formatDate } from '../lib/format.js';
import { PER_PAGE, filterWords, pageListState } from '../lib/page-list.js';
import { PAGE_VIEWS } from '../../src/storage/audits-db/page-explorer-model.js';
import { Menu } from '../components/Menu.js';
import { PageError } from '../components/PageError.js';
import { SearchField } from '../components/SearchField.js';
import { count } from '../components/compare/words.js';
import { Caret } from '../components/page/PageDiffView.js';
import { ColumnChooser } from '../components/pages/ColumnChooser.js';
import { FilterBuilder } from '../components/pages/FilterBuilder.js';
import { PageTable } from '../components/pages/PageTable.js';
import type { CsvDelimiterName, PagesOverviewDto } from '../../electron/shared/ipc-types.js';

const HOST_FILTER = 'host=';
const isHostFilter = (filter: string) => filter.startsWith(HOST_FILTER);

export function PagesPage() {
  const { id = '' } = useParams();
  const overview = useAsync(() => getReads().getPagesOverview(id), [id]);

  if (overview.serverGone) return <PageError kind="server-gone" onRetry={overview.reload} />;
  if (overview.stale) return <PageError kind="stale-session" />;
  if (overview.error) return <PageError kind="read-failed" title="The pages could not be read" message={overview.error} onRetry={overview.reload} />;
  if (!overview.data) {
    return overview.loading ? <p className="max-w-[var(--content-max-width)] mx-auto p-6 text-sm text-[var(--color-text-muted)]">Reading the pages…</p> : <PageError kind="not-found" />;
  }
  const { audit, stored, notice, total } = overview.data;
  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6 py-4">
      <nav className="text-[13px] text-[var(--color-text-muted)]" aria-label="Up">
        <Link to={`/audits/${id}`} className="hover:text-[var(--color-text)]">
          ← the audit
        </Link>
      </nav>
      <h1 className="mt-4 text-xl leading-7 font-semibold">Pages of {audit.domain}</h1>
      <p className="mt-1 figure text-xs text-[var(--color-text-muted)]">
        {formatDate(audit.startedAt)}
        {stored && ` · ${count(total)} ${total === 1 ? 'URL' : 'URLs'}`}
      </p>
      {notice && <p className="mt-4 text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">{notice}</p>}
      {stored && <PageList auditId={id} overview={overview.data} />}
    </div>
  );
}

function PageList({ auditId, overview }: { auditId: string; overview: PagesOverviewDto }) {
  const [params, setParams] = useAddress();
  const { query, view, ownColumns, sort, problem } = pageListState(params);
  const listed = useAsync(async () => (problem ? null : getReads().listPages(auditId, query)), [auditId, JSON.stringify(query), problem]);
  const [exported, setExported] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  /** Any change but a move through the list starts it over */
  const set = (next: Parameters<typeof setParams>[0]) => setParams({ from: null, ...next });

  const rules = new Map(overview.rules.map((rule) => [rule.ruleId, rule.ruleName]));
  const fields = new Set(overview.fields);
  const counts = new Map(overview.views.map((one) => [one.id, one.count]));
  const rows = listed.data?.rows ?? [];
  const total = listed.data?.total ?? 0;
  const narrowed = view.id !== 'all' || query.filters.length > 0 || Boolean(query.search);

  const save = async (delimiter: CsvDelimiterName) => {
    setExported({ busy: true, error: null });
    try {
      const { limit: _, offset: __, ...whole } = query;
      await getReads().exportPages(auditId, whole, delimiter);
      setExported({ busy: false, error: null });
    } catch (cause) {
      setExported({ busy: false, error: cause instanceof Error ? cause.message : 'The export failed.' });
    }
  };

  return (
    <>
      <div className="flex flex-wrap gap-1.5 mt-5 mb-4" role="group" aria-label="Views">
        {PAGE_VIEWS.filter(({ id }) => (counts.get(id) ?? 0) > 0 || id === view.id).map((one) => {
          const on = one.id === view.id;
          return (
            <button
              key={one.id}
              type="button"
              title={one.hint}
              aria-pressed={on}
              className="btn"
              style={on ? { backgroundColor: 'var(--color-accent)', borderColor: 'var(--color-accent)', color: 'var(--color-on-accent)' } : undefined}
              onClick={() => set({ view: one.id === 'all' ? null : one.id, sort: null })}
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
          <Menu
            label="Export these pages"
            button={
              <>
                {exported.busy ? 'Preparing…' : 'Export'}
                <Caret />
              </>
            }
            items={(
              [
                ['comma', 'CSV', 'commas'],
                ['semicolon', 'CSV for Excel in Turkish', 'semicolons'],
                ['tab', 'Tab-separated', 'tabs'],
              ] as const
            ).map(([delimiter, label, hint]) => ({ label, hint, disabled: exported.busy || Boolean(problem) || total === 0, onSelect: () => void save(delimiter) }))}
          />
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

      {exported.error && (
        <p role="alert" className="mb-3 text-[13px]" style={{ color: 'var(--color-fail)' }}>
          The pages could not be exported: {exported.error}
        </p>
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
        <PageTable auditId={auditId} columns={listed.data!.columns} rows={rows} sort={sort} onSort={(next) => set({ sort: next })} busy={listed.loading} />
      )}

      {total > PER_PAGE && rows.length > 0 && (
        <div className="flex items-center gap-2 mt-3 text-[13px]">
          <span className="figure text-[var(--color-text-muted)] mr-auto">
            {count(query.offset + 1)}–{count(query.offset + rows.length)} of {count(total)}
          </span>
          <button type="button" className="btn" disabled={query.offset === 0} onClick={() => setParams({ from: query.offset > PER_PAGE ? String(query.offset - PER_PAGE) : null })}>
            Previous
          </button>
          <button type="button" className="btn" disabled={query.offset + rows.length >= total} onClick={() => setParams({ from: String(query.offset + PER_PAGE) })}>
            Next
          </button>
        </div>
      )}
    </>
  );
}
