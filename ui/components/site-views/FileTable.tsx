/** The files of an audit, a row each; one opens in place to the pages that use it */

import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { getReads } from '../../lib/api-client.js';
import { useAsync } from '../../lib/hooks.js';
import { useEntryState } from '../../lib/useEntryState.js';
import { pageHref } from '../../lib/page-links.js';
import { FILE_CHECK_WORDS, FILE_KIND_WORDS, FILE_PAGES_SHOWN, sizeWords } from '../../lib/files.js';
import { FILE_SOURCES } from '../../../src/storage/audits-db/files-model.js';
import type { FileQuery, FileRow } from '../../../electron/shared/ipc-types.js';
import { LivePage } from '../LivePage.js';
import { Pager } from '../Pager.js';
import { Status } from '../Status.js';
import { UrlList, UrlText, UrlWords } from '../UrlText.js';
import { count } from '../compare/words.js';
import { SortHead } from './SortHead.js';

type Sort = NonNullable<FileQuery['sort']>;

/** Another column starts with the end of it that is looked for: the most, or the first letter */
function nextSort(name: string, sort: Sort): Sort {
  if (sort.replace('-', '') === name) return (sort.startsWith('-') ? name : `-${name}`) as Sort;
  return (name === 'url' ? name : `-${name}`) as Sort;
}

interface FileTableProps {
  auditId: string;
  files: readonly FileRow[];
  sort: Sort;
  onSort: (sort: Sort) => void;
  /** Address of the file opened */
  open: string | null;
  onOpen: (url: string | null) => void;
  busy?: boolean;
}

export function FileTable({ auditId, files, sort, onSort, open, onOpen, busy = false }: FileTableProps) {
  const press = (name: string) => onSort(nextSort(name, sort));
  return (
    <UrlList className="table-sticky" urls={files.map(({ url }) => url)} withHost aria-busy={busy}>
      <table id="files" className="tbl table-fixed text-[13px] min-w-[760px] scroll-mt-[calc(var(--header-height)+16px)]">
        <colgroup>
          <col />
          <col className="w-[120px]" />
          <col className="w-[190px]" />
          <col className="w-[124px]" />
          <col className="w-[84px]" />
          <col className="w-9" />
        </colgroup>
        <thead>
          <tr>
            <SortHead name="url" sort={sort} onSort={press}>File</SortHead>
            <th scope="col">Kind</th>
            <SortHead name="status" sort={sort} onSort={press} title="After redirects">Status</SortHead>
            <SortHead name="bytes" sort={sort} onSort={press} number title="After decompression; what the server sends is under it">Size</SortHead>
            <SortHead name="pages" sort={sort} onSort={press} number title="Pages that use the file">Pages</SortHead>
            <th aria-hidden="true"></th>
          </tr>
        </thead>
        <tbody>
          {files.map((file) => {
            const isOpen = open === file.url;
            return (
              <Fragment key={file.url}>
                <tr
                  className="cursor-pointer hover:bg-[var(--color-bg-hover)]"
                  style={isOpen ? { borderBottom: 0 } : undefined}
                  onClick={(event) => {
                    if (!(event.target as HTMLElement).closest('a') && !window.getSelection()?.toString()) onOpen(isOpen ? null : file.url);
                  }}
                >
                  <td>
                    <span className="flex items-center gap-1 min-w-0">
                      <button type="button" aria-expanded={isOpen} className="min-w-0 flex-1 text-left font-mono text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]">
                        <UrlText url={file.url} />
                      </button>
                      <LivePage url={file.url} />
                    </span>
                    {file.redirectsTo && (
                      <span className="block mt-0.5 text-xs text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
                        redirects{file.redirectStatus !== null && ` (${file.redirectStatus})`} to <UrlWords url={file.redirectsTo} />
                      </span>
                    )}
                  </td>
                  <td className="text-[var(--color-text-secondary)]">
                    {FILE_KIND_WORDS[file.kind].one}
                    {file.kind === 'image' && file.format && <span className="text-[var(--color-text-muted)]"> · {file.format.toUpperCase()}</span>}
                    {file.source && !['img', 'script', 'link'].includes(file.source) && <span className="block text-xs text-[var(--color-text-muted)]">{FILE_SOURCES[file.source]}</span>}
                  </td>
                  <td>
                    <Answer file={file} />
                  </td>
                  <td className="num figure">
                    <Size file={file} />
                  </td>
                  <td className="num figure">{count(file.pages)}</td>
                  <td className="text-[var(--color-text-muted)]" aria-hidden="true">
                    <svg viewBox="0 0 10 10" width="10" height="10" className="inline-block" style={{ transform: isOpen ? 'rotate(90deg)' : undefined, transition: 'transform 160ms cubic-bezier(0.23, 1, 0.32, 1)' }}>
                      <path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    </svg>
                  </td>
                </tr>
                {isOpen && (
                  <tr>
                    <td colSpan={6} className="bg-[var(--color-bg)]">
                      <FilePages auditId={auditId} file={file} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </UrlList>
  );
}

/** What came of a file: a word with its shape, the status it answered, and why where neither says it */
function Answer({ file }: { file: FileRow }) {
  const { label, shape, hint } = FILE_CHECK_WORDS[file.check];
  const reason = file.reason === `HTTP ${file.status}` ? null : file.reason;
  return (
    <span title={hint}>
      <Status status={shape ?? 'pass'} word={label} />
      {file.status !== null && <span className="figure text-[var(--color-text-muted)]"> {file.status}</span>}
      {reason && <span className="block text-xs text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">{reason}</span>}
    </span>
  );
}

function Size({ file }: { file: FileRow }) {
  const words = sizeWords(file);
  if (!words) {
    return (
      <span className="text-[var(--color-text-muted)]" title="Not known">
        –
      </span>
    );
  }
  return (
    <>
      {words.size}
      {words.note && <span className="block text-xs text-[var(--color-text-muted)]">{words.note}</span>}
    </>
  );
}

function FilePages({ auditId, file }: { auditId: string; file: FileRow }) {
  const [offset, setOffset] = useEntryState(`file ${file.url}`, 0);
  const read = useAsync(async () => {
    const answer = await getReads().listFiles(auditId, { file: file.url, uses: FILE_PAGES_SHOWN, usesOffset: offset });
    return answer?.rows[0]?.usedOn ?? [];
  }, [auditId, file.url, offset]);
  if (read.error) {
    return (
      <p role="alert" className="text-[13px]" style={{ color: 'var(--color-fail)' }}>
        Its pages could not be read: {read.error}{' '}
        <button type="button" className="underline underline-offset-[3px]" onClick={read.reload}>
          Try again
        </button>
      </p>
    );
  }
  if (!read.data) return <p className="text-[13px] text-[var(--color-text-secondary)]">Reading its pages…</p>;
  return (
    <div id="file-pages" className="py-1 scroll-mt-[calc(var(--header-height)+48px)]">
      <table className="tbl text-[13px]">
        <thead>
          <tr>
            <th scope="col">Used on</th>
            <th scope="col" className="num">Status</th>
          </tr>
        </thead>
        <tbody>
          {read.data.map((page) => (
            <tr key={page.url}>
              <td className="[overflow-wrap:anywhere]">
                <Link to={pageHref(auditId, page.url)} className="font-mono text-xs underline underline-offset-[3px]">
                  <UrlWords url={page.url} />
                </Link>
              </td>
              <td className="num figure">{page.status || '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager offset={offset} shown={read.data.length} total={file.pages} size={FILE_PAGES_SHOWN} top="file-pages" onMove={setOffset} />
    </div>
  );
}
