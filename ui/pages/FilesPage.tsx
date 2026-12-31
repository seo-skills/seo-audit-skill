/**
 * The images, scripts and stylesheets an audit's pages use: what each answers,
 * its size, and which pages it is on. The filters are in the address under the
 * names the API has for them, so a number in a report leads to its own list.
 */

import { useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { useAddress } from '../lib/useAddress.js';
import { checkChoices, extraFilters, FILE_CHECK_WORDS, FILES_PER_PAGE, filesAddress, kindChoices, scopeChoices } from '../lib/files.js';
import { pastLimitNote } from '../../src/site/file-words.js';
import type { AuditFilesDto } from '../../electron/shared/ipc-types.js';
import { AuditScreen, Notice, ReadProblem, useAuditHead } from '../components/site-views/AuditScreen.js';
import { FileTable } from '../components/site-views/FileTable.js';
import { ExportCsv } from '../components/ExportCsv.js';
import { Paged } from '../components/Pager.js';
import { SearchField } from '../components/SearchField.js';
import { StatusShape } from '../components/Status.js';
import { count } from '../components/compare/words.js';

export function FilesPage() {
  const { id = '' } = useParams();
  const [params] = useAddress();
  const { query, offset } = filesAddress(params);
  const head = useAuditHead(id);
  const read = useAsync(() => getReads().listFiles(id, { ...query, limit: FILES_PER_PAGE, offset, uses: 0 }), [id, JSON.stringify(query), offset]);

  return (
    <AuditScreen
      auditId={id}
      view="files"
      title="Images, scripts and styles"
      head={head}
      action={<ExportCsv label="Export CSV of these files" disabled={!read.data || read.data.total === 0} save={(delimiter) => getReads().exportFiles(id, query, delimiter)} />}
    >
      {read.error ? (
        <ReadProblem action="Try again" onAction={read.reload}>
          The files could not be read: {read.error}
        </ReadProblem>
      ) : read.data ? (
        <Files answer={read.data} busy={read.loading} />
      ) : (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">Reading the files…</p>
      )}
    </AuditScreen>
  );
}

const NO_FILTERS = { kind: null, check: null, scope: null, search: null, file: null, status: null, format: null, host: null, bytes: null, pages: null };

export function Files({ answer, busy = false }: { answer: AuditFilesDto; busy?: boolean }) {
  const [params, setParams] = useAddress();
  const { query, offset, open } = filesAddress(params);
  /** Another selection starts the list over, with nothing opened */
  const set = (next: Parameters<typeof setParams>[0]) => setParams({ from: null, open: null, ...next });

  if (!answer.stored) return <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">{answer.notice}</p>;

  const extra = extraFilters(query);
  // The counts are of the whole audit, so not beside a search or a filter a report set
  const counted = !query.search && extra.length === 0;
  const narrowed = !counted || Boolean(query.kind || query.check || query.scope);

  return (
    <>
      <div className="flex flex-wrap gap-1.5 mb-3" role="group" aria-label="Kind of file">
        {kindChoices(answer.cells, query).map(({ value, label, files }) => {
          const on = value === (query.kind ?? null);
          return (
            <button
              key={label}
              type="button"
              aria-pressed={on}
              className="btn"
              style={on ? { backgroundColor: 'var(--color-accent)', borderColor: 'var(--color-accent)', color: 'var(--color-on-accent)' } : undefined}
              onClick={() => set({ kind: value })}
            >
              {label}
              {counted && <span className="figure opacity-70">{count(files)}</span>}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="segmented flex-wrap" role="group" aria-label="What came of them">
          {checkChoices(answer.cells, query).map(({ value, label, files }) => {
            const on = value === (query.check ?? null);
            const shape = value && FILE_CHECK_WORDS[value].shape;
            return (
              <button key={label} type="button" aria-pressed={on} title={value ? FILE_CHECK_WORDS[value].hint : undefined} className={`segment gap-1.5 ${on ? 'segment-active' : ''}`} onClick={() => set({ check: value })}>
                {shape && (
                  <span className="status" aria-hidden="true">
                    <StatusShape status={shape} />
                  </span>
                )}
                {label}
                {counted && <span className="figure opacity-70">{count(files)}</span>}
              </button>
            );
          })}
        </div>
        <div className="segmented flex-wrap" role="group" aria-label="Where they are">
          {scopeChoices(answer.cells, query).map(({ value, label, files }) => {
            const on = value === (query.scope ?? null);
            return (
              <button key={label} type="button" aria-pressed={on} title={value === 'own' ? 'On the audited site or a subdomain of it' : undefined} className={`segment gap-1.5 ${on ? 'segment-active' : ''}`} onClick={() => set({ scope: value })}>
                {label}
                {counted && <span className="figure opacity-70">{count(files)}</span>}
              </button>
            );
          })}
        </div>
        <SearchField value={query.search ?? ''} onChange={(search) => set({ search })} placeholder="Find in URL" label="Find files by URL" />
      </div>
      {extra.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {extra.map(({ name, label }) => (
            <button key={name} type="button" className="btn max-w-full" aria-label={`Remove the filter: ${label}`} onClick={() => set({ [name]: null })}>
              <span className="truncate leading-normal">{label}</span>
              <span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      )}
      {answer.notice && <Notice>{answer.notice}</Notice>}
      {answer.pastLimit > 0 && <Notice>{pastLimitNote(answer.pastLimit)}</Notice>}

      <p className="mb-2 text-[13px] text-[var(--color-text-secondary)]" aria-live="polite">
        {count(answer.total)} {answer.total === 1 ? 'file' : 'files'}
      </p>
      {answer.rows.length === 0 ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
          {answer.total > 0 ? 'The list ends before this place. ' : narrowed ? 'No file matches. ' : 'The pages of this audit use no images, scripts or stylesheets.'}
          {(narrowed || answer.total > 0) && (
            <button type="button" className="underline underline-offset-[3px]" onClick={() => set(answer.total > 0 ? {} : NO_FILTERS)}>
              {answer.total > 0 ? 'Go to its start' : 'Show every file'}
            </button>
          )}
        </p>
      ) : (
        <Paged offset={offset} shown={answer.rows.length} total={answer.total} size={FILES_PER_PAGE} top="files" onMove={(from) => set({ from: from ? String(from) : null })}>
          <FileTable
            auditId={answer.auditId}
            files={answer.rows}
            sort={query.sort ?? '-pages'}
            onSort={(sort) => set({ sort })}
            open={open}
            // The one file of a filter opens by itself; closing it takes the filter off
            onOpen={(next) => setParams(next === null && query.file ? { open: null, file: null } : { open: next })}
            busy={busy}
          />
        </Paged>
      )}
      <div className="mt-3 space-y-1 text-[13px] text-[var(--color-text-muted)] max-w-[80ch]">
        {!answer.rendered && <p>No browser loaded these pages. Files that only a script or a stylesheet asks for, such as background images, are not listed.</p>}
        {answer.leftOut > 0 && <p>{count(answer.leftOut)} more files of other sites, asked for by scripts, were too many to list.</p>}
      </div>
    </>
  );
}
