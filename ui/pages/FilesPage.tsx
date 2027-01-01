/**
 * The images, scripts and stylesheets an audit's pages use: what each answers,
 * its size, and which pages it is on. The filters are in the address under the
 * names the API has for them, so a number in a report leads to its own list.
 */

import { useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { useAddress } from '../lib/useAddress.js';
import { checkChoices, checkParts, extraFilters, FILE_CHECK_WORDS, FILES_PER_PAGE, filesAddress, kindChoices, scopeChoices } from '../lib/files.js';
import { notAskedNotes, uncountedNote } from '../../src/site/file-words.js';
import type { AuditFilesDto } from '../../electron/shared/ipc-types.js';
import { AuditScreen, Notice, ReadProblem, useAuditHead } from '../components/site-views/AuditScreen.js';
import { FileTable } from '../components/site-views/FileTable.js';
import { ListBar } from '../components/site-views/ListBar.js';
import { Pick } from '../components/page-panel/Links.js';
import { ExportCsv } from '../components/ExportCsv.js';
import { Pager } from '../components/Pager.js';
import { SearchField } from '../components/SearchField.js';
import { count } from '../components/compare/words.js';

const FILES = ['file', 'files'] as const;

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
      title="All files"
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

  const pager = { offset, shown: answer.rows.length, total: answer.total, size: FILES_PER_PAGE, top: 'files', onMove: (from: number) => set({ from: from ? String(from) : null }) };

  return (
    <>
      <ListBar label="Files by what came of them" unit={FILES} parts={checkParts(params, answer.cells, query)} />
      <div className="list-tools">
        <SearchField value={query.search ?? ''} onChange={(search) => set({ search })} placeholder="Find in URL" label="Find files by URL" />
        <Choices label="Kind of file" choices={kindChoices(answer.cells, query)} value={query.kind} counted={counted} onPick={(kind) => set({ kind })} />
        <Choices label="What came of them" choices={checkChoices(answer.cells, query)} value={query.check} counted={counted} onPick={(check) => set({ check })} />
        <Choices label="Where they are" choices={scopeChoices(answer.cells, query)} value={query.scope} counted={counted} onPick={(scope) => set({ scope })} />
        {answer.rows.length > 0 && <Pager {...pager} />}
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
      {[...notAskedNotes(answer), uncountedNote(answer.uncounted)].map((note) => note && <Notice key={note}>{note}</Notice>)}

      {/* All of them are counted in the bar and by the pager */}
      <p className={narrowed ? 'mb-3 text-[13px] text-[var(--color-text-secondary)]' : 'sr-only'} aria-live="polite">
        {count(answer.total)} {answer.total === 1 ? 'file' : 'files'}
        {query.check && `. ${FILE_CHECK_WORDS[query.check].hint}.`}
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
        <>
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
          <Pager {...pager} />
        </>
      )}
      <div className="mt-3 space-y-1 text-[13px] text-[var(--color-text-muted)] max-w-[80ch]">
        {!answer.rendered && <p>No browser loaded these pages. Files that only a script or a stylesheet asks for, such as background images, are not listed.</p>}
        {answer.leftOut > 0 && <p>{count(answer.leftOut)} more files of other sites, asked for by scripts, were too many to list.</p>}
      </div>
    </>
  );
}

/** One of the filters the counts know: its first choice is all of them */
function Choices<T extends string>({ label, choices, value, counted, onPick }: { label: string; choices: ReadonlyArray<{ value: T | null; label: string; files: number }>; value: T | undefined; counted: boolean; onPick: (value: T | null) => void }) {
  const named = (one: { label: string; files: number }) => (counted ? `${one.label} ${count(one.files)}` : one.label);
  return <Pick label={label} any={named(choices[0]!)} value={value} options={Object.fromEntries(choices.slice(1).map((one) => [one.value, named(one)]))} onPick={(next) => onPick(next as T | null)} />;
}
