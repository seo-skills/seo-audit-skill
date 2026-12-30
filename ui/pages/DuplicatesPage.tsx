/**
 * Pages of an audit that are duplicates of each other, as groups: what they
 * share, whether it still needs work, and which pages they are. Open groups
 * come first. Kind, state, search, the page asked about and the open group are
 * in the address.
 */

import { useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { readableUrl } from '../lib/url-display.js';
import { useAddress } from '../lib/useAddress.js';
import { GROUPS_PER_PAGE, STATE_WORDS, duplicatesAddress, kindCounts, reportedNotes, stateCounts } from '../lib/duplicates.js';
import type { AuditDuplicatesDto } from '../../electron/shared/ipc-types.js';
import { AuditScreen, Notice, ReadProblem, useAuditHead } from '../components/site-views/AuditScreen.js';
import { GroupTable } from '../components/site-views/GroupTable.js';
import { ExportCsv } from '../components/ExportCsv.js';
import { Paged } from '../components/Pager.js';
import { SearchField } from '../components/SearchField.js';
import { count } from '../components/compare/words.js';

export function DuplicatesPage() {
  const { id = '' } = useParams();
  const [params] = useAddress();
  const { query, offset } = duplicatesAddress(params);
  const head = useAuditHead(id);
  const read = useAsync(() => getReads().listDuplicates(id, { ...query, limit: GROUPS_PER_PAGE, offset, members: 1 }), [id, JSON.stringify(query), offset]);

  return (
    <AuditScreen
      auditId={id}
      view="duplicates"
      title="Duplicate pages"
      head={head}
      action={
        <ExportCsv
          label="Export CSV of the pages in these groups"
          disabled={!read.data || read.data.total === 0}
          save={(delimiter) => getReads().exportDuplicates(id, query, delimiter)}
        />
      }
    >
      {read.error ? (
        <ReadProblem action="Try again" onAction={read.reload}>
          The groups could not be read: {read.error}
        </ReadProblem>
      ) : read.data ? (
        <Groups answer={read.data} busy={read.loading} />
      ) : (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">Reading the groups…</p>
      )}
    </AuditScreen>
  );
}

export function Groups({ answer, busy = false }: { answer: AuditDuplicatesDto; busy?: boolean }) {
  const [params, setParams] = useAddress();
  const { kind, state, search, url, offset, open } = duplicatesAddress(params);
  /** Another selection starts the list over, with nothing opened */
  const set = (next: Parameters<typeof setParams>[0]) => setParams({ from: null, open: null, ...next });

  if (!answer.stored) {
    return (
      <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
        {[answer.notice, ...new Set(answer.kinds.map(({ unavailable }) => unavailable))].filter(Boolean).join(' ')}
      </p>
    );
  }
  const chosen = answer.kinds.filter((one) => kind === null || one.kind === kind);
  const untold = chosen.filter(({ unavailable }) => unavailable !== null);
  const notes = reportedNotes(chosen);
  // The counts are of the whole audit, so not beside a list of one page's groups or of a search
  const counted = search === null && url === null;
  const narrowed = kind !== null || state !== null || search !== null || url !== null;

  return (
    <>
      <div className="flex flex-wrap gap-1.5 mb-3" role="group" aria-label="What is the same">
        {kindCounts(answer.kinds, state).map((one) => {
          const on = one.kind === kind;
          return (
            <button
              key={one.label}
              type="button"
              aria-pressed={on}
              className="btn"
              style={on ? { backgroundColor: 'var(--color-accent)', borderColor: 'var(--color-accent)', color: 'var(--color-on-accent)' } : undefined}
              onClick={() => set({ kind: one.kind })}
            >
              {one.label}
              {(counted || one.groups === null) && <span className="figure opacity-70">{one.groups === null ? '–' : count(one.groups)}</span>}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="segmented flex-wrap" role="group" aria-label="State">
          {stateCounts(answer.kinds, kind, state).map((one) => (
            <button
              key={one.label}
              type="button"
              aria-pressed={one.state === state}
              title={one.state ? STATE_WORDS[one.state].hint : undefined}
              className={`segment gap-1.5 ${one.state === state ? 'segment-active' : ''}`}
              onClick={() => set({ state: one.state })}
            >
              {one.label}
              {counted && <span className="figure opacity-70">{count(one.groups)}</span>}
            </button>
          ))}
        </div>
        <SearchField value={search ?? ''} onChange={(q) => set({ q })} placeholder="Find in URL or text" label="Find groups by a URL or by the text they share" />
      </div>
      {url && (
        <div className="mb-3">
          <button type="button" className="btn max-w-full" aria-label={`Remove the filter: groups with ${readableUrl(url)}`} title={url} onClick={() => set({ url: null })}>
            <span className="truncate leading-normal">With {readableUrl(url)}</span>
            <span aria-hidden="true">×</span>
          </button>
        </div>
      )}
      {answer.notice && <Notice>{answer.notice}</Notice>}
      {untold.map((one) => (
        <Notice key={one.kind}>
          {one.label}: {one.unavailable}
        </Notice>
      ))}

      <p className="mb-2 text-[13px] text-[var(--color-text-secondary)]" aria-live="polite">
        {count(answer.total)} {answer.total === 1 ? 'group' : 'groups'}
        {answer.total > 1 && state === null && ', open ones first'}
      </p>
      {answer.groups.length === 0 ? (
        untold.length === chosen.length ? null : (
          <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
            {answer.total > 0 ? 'The list ends before this place. ' : narrowed ? 'No group matches. ' : 'No page of this audit is a duplicate of another.'}
            {(narrowed || answer.total > 0) && (
              <button type="button" className="underline underline-offset-[3px]" onClick={() => (answer.total > 0 ? set({}) : set({ kind: null, state: null, q: null, url: null }))}>
                {answer.total > 0 ? 'Go to its start' : 'Show every group'}
              </button>
            )}
          </p>
        )
      ) : (
        <Paged offset={offset} shown={answer.groups.length} total={answer.total} size={GROUPS_PER_PAGE} top="groups" onMove={(from) => set({ from: from ? String(from) : null })}>
          <GroupTable auditId={answer.auditId} groups={answer.groups} open={open} onOpen={(next) => setParams({ open: next })} busy={busy} />
        </Paged>
      )}
      {counted && notes.length > 0 && (
        <details className="mt-3 text-[13px] text-[var(--color-text-muted)] max-w-[80ch]" open={notes.length === 1}>
          <summary className="cursor-pointer w-fit">Why {notes.length > 1 ? 'these checks count' : 'this check counts'} more pages than the groups have</summary>
          <ul className="mt-1 space-y-0.5">
            {notes.map((note) => (
              <li key={note}>{note}.</li>
            ))}
          </ul>
          <p className="mt-1">None of those is in a group: a URL that redirects is the page it leads to, not a double of it.</p>
        </details>
      )}
    </>
  );
}
