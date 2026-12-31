/**
 * Where an audit's issues are: hosts, their folders and the folders in those,
 * each with the pages in it that have an issue. With every check counted
 * nearly every page has one, so the screen asks for a check first and says
 * which ones are worth asking about.
 *
 * Which check, order and filter is in the address; what was opened belongs to
 * the visit, as on every other screen.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { readableUrl } from '../lib/url-display.js';
import { useAsync } from '../lib/hooks.js';
import { useAddress } from '../lib/useAddress.js';
import { useEntryState } from '../lib/useEntryState.js';
import { pagesHref } from '../lib/page-links.js';
import { historyHref } from '../lib/site-view-links.js';
import { CATEGORY_NAMES } from '../lib/fixes.js';
import { FOLDERS_PER_LIST, folderAddress, folderKey, failsPerPage, foldersToRead, nextFolderSort, percent, treeRows, type Below, type FolderColumn, type TreeRow } from '../lib/folder-tree.js';
import type { AuditFoldersDto, FolderQuery, FolderRow } from '../../electron/shared/ipc-types.js';
import { AuditScreen, Notice, ReadProblem, useAuditHead, type AuditCheck } from '../components/site-views/AuditScreen.js';
import { CheckPicker, withIssue, worthPlacing } from '../components/site-views/CheckPicker.js';
import { SortHead } from '../components/site-views/SortHead.js';
import { ExportCsv } from '../components/ExportCsv.js';
import { Pager } from '../components/Pager.js';
import { Meter } from '../components/charts/index.js';
import '../components/site-views/lists.css';
import { StatusShape } from '../components/Status.js';
import { count } from '../components/compare/words.js';

const NONE: Record<string, boolean> = {};
const TABLE = 'folder-table';

export function FoldersPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useAddress();
  const { check, category, affected, sort, offset, query } = folderAddress(params);
  const head = useAuditHead(id);
  const asked = JSON.stringify(query);
  // With what it answers, so that rows opened under one check are not put under another
  const read = useAsync(async () => {
    const answer = await getReads().listFolders(id, { ...query, limit: FOLDERS_PER_LIST, offset });
    return answer && { answer, asked, query };
  }, [id, asked, offset]);
  const [toggled, setToggled] = useEntryState<Record<string, boolean>>('folders', NONE);
  const { below, readMore } = useBelow(id, read.data);

  const answer = read.data?.answer;
  const isOpen = (row: FolderRow) => toggled[folderKey(row)] ?? (row.level === 0 && answer?.total === 1);
  const rows = answer ? treeRows(answer.folders, below, isOpen, read.data!.query.affected ?? false) : [];
  const wanted = foldersToRead(rows).join('\n');
  useEffect(() => {
    if (wanted) for (const folder of wanted.split('\n')) readMore(folder, 0);
  }, [wanted, readMore]);

  /** Another selection starts the list over */
  const set = (next: Parameters<typeof setParams>[0]) => setParams({ from: null, ...next });
  const checks = head.data?.checks ?? [];
  const pager = { offset, shown: answer?.folders.length ?? 0, total: answer?.total ?? 0, size: FOLDERS_PER_LIST, top: TABLE, onMove: (from: number) => setParams({ from: from ? String(from) : null }) };

  return (
    <AuditScreen
      auditId={id}
      view="folders"
      title="By folder"
      head={head}
      action={<ExportCsv label="Export CSV of every folder" disabled={!answer} save={(delimiter) => getReads().exportFolders(id, query, delimiter)} />}
    >
      <div className="list-tools">
        <CheckPicker checks={checks} check={check} category={category} every="Every check" onPick={(next) => set({ ...next, sort: null })} />
        <label className="inline-flex items-center gap-2 px-1 min-h-8 text-[13px] cursor-pointer">
          <input type="checkbox" className="accent-[var(--color-accent)]" checked={affected} onChange={(event) => set({ affected: event.target.checked ? '1' : null })} />
          Only folders with an issue
        </label>
        {rows.length > 0 && <Pager {...pager} />}
      </div>

      <Counted auditId={id} checks={checks} check={check} category={category} onPick={(ruleId) => set({ check: ruleId, category: null, sort: null })} />
      {answer?.notice && <Notice>{answer.notice}</Notice>}

      {read.error ? (
        <ReadProblem action={check || category || offset ? 'Count every check' : 'Try again'} onAction={check || category || offset ? () => set({ check: null, category: null, sort: null }) : read.reload}>
          The folders could not be read: {read.error}
        </ReadProblem>
      ) : !answer ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">Reading the folders…</p>
      ) : rows.length === 0 ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
          {answer.total > 0 ? 'The list ends before this place.' : affected ? 'No folder has a page with this issue.' : 'This audit has no pages to put in folders.'}{' '}
          {answer.total > 0 ? (
            <button type="button" className="underline underline-offset-[3px]" onClick={() => setParams({ from: null })}>
              Go to its start
            </button>
          ) : affected && (
            <button type="button" className="underline underline-offset-[3px]" onClick={() => set({ affected: null })}>
              Show every folder
            </button>
          )}
        </p>
      ) : (
        <>
          <FolderTable
            auditId={id}
            rows={rows}
            sort={sort}
            one={check !== null}
            issue={check ? [check] : category ? withIssue(checks).filter((one) => one.categoryId === category).map(({ ruleId }) => ruleId) : []}
            busy={read.loading}
            onSort={(column) => set({ sort: nextFolderSort(column, sort) })}
            onToggle={(row) => setToggled((old) => ({ ...old, [folderKey(row)]: !isOpen(row) }))}
            onMore={readMore}
            onPick={(ruleId) => set({ check: ruleId, sort: null })}
          />
          <Pager {...pager} />
        </>
      )}
      <AdvisoryToo checks={checks} check={check} category={category} />
    </AuditScreen>
  );
}

/** Folders read since the first answer, a list at a time; another question starts with none */
function useBelow(auditId: string, base: { answer: AuditFoldersDto; asked: string; query: FolderQuery } | null) {
  const [held, setHeld] = useState<{ base: typeof base; below: ReadonlyMap<string, Below> }>({ base: null, below: new Map() });
  const below = held.base === base ? held.below : new Map<string, Below>();
  const current = useRef(base);
  current.current = base;
  /** Reads under way: a list is asked for once */
  const asking = useRef(new Set<string>());

  const readMore = useCallback(
    (folder: string, from: number) => {
      if (!base) return;
      const name = `${base.asked} ${folder} ${from}`;
      if (asking.current.has(name)) return;
      asking.current.add(name);
      const keep = (add: (old: Below | undefined) => Below) => {
        if (current.current !== base) return;
        setHeld((old) => {
          const known = old.base === base ? old.below : new Map<string, Below>();
          return { base, below: new Map(known).set(folder, add(known.get(folder))) };
        });
      };
      getReads()
        .listFolders(auditId, { ...base.query, folder, limit: FOLDERS_PER_LIST, offset: from })
        .then((answer) => {
          if (!answer) throw new Error('The audit is no longer stored.');
          // What is on the screen may have come with its parent rather than on its own
          const shown = (old: Below | undefined) => (old && 'rows' in old ? old.rows : childrenIn(base.answer.folders, folder));
          keep((old) => ({ rows: from === 0 ? answer.folders : [...shown(old), ...answer.folders], total: answer.total }));
        })
        .catch((cause: unknown) => keep(() => ({ error: cause instanceof Error ? cause.message : 'The read failed.' })))
        .finally(() => asking.current.delete(name));
    },
    [auditId, base]
  );
  return { below, readMore };
}

const childrenIn = (rows: readonly FolderRow[], folder: string): FolderRow[] =>
  rows.flatMap((row) => (folderKey(row) === folder ? (row.children ?? []) : childrenIn(row.children ?? [], folder)));

/** What the numbers below count, and the way to a check when they count them all */
export function Counted({ auditId, checks, check, category, onPick }: { auditId: string; checks: readonly AuditCheck[]; check: string | null; category: string | null; onPick: (ruleId: string) => void }) {
  const picked = checks.find(({ ruleId }) => ruleId === check);
  if (picked) {
    const pages = picked.fail + picked.warn;
    return (
      <p className="mb-4 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[13px] text-[var(--color-text-secondary)]">
        <span>
          {picked.ruleName} has an issue on {count(pages)} of the {count(picked.checked)} {picked.checked === 1 ? 'page' : 'pages'} it measured{picked.advisory && '. It is advisory, and moves no score'}.
        </span>
        {pages > 0 && (
          <Link to={pagesHref(auditId, `issue=${picked.ruleId}`)} className="inline-block min-h-6 leading-6 underline underline-offset-[3px]">
            {pages === 1 ? 'The page' : `All ${count(pages)} pages`}
          </Link>
        )}
        <Link to={historyHref(auditId, picked.ruleId)} className="inline-block min-h-6 leading-6 underline underline-offset-[3px]">
          Its history
        </Link>
      </p>
    );
  }
  const suggested = check ? [] : worthPlacing(checks.filter(({ categoryId }) => category === null || categoryId === category));
  if (suggested.length === 0) return null;
  return (
      <div className="list-offers">
        <span className="mr-1">
          {category ? `Every check of ${CATEGORY_NAMES[category] ?? category} is counted.` : 'Every check is counted, so nearly every folder has an issue.'} See where one is:
        </span>
        {suggested.map((one) => (
          <button key={one.ruleId} type="button" className="btn" title={`On ${count(one.fail + one.warn)} of ${count(one.checked)} pages`} onClick={() => onPick(one.ruleId)}>
            {one.ruleName}
            <span className="figure opacity-70">{count(one.fail + one.warn)}</span>
          </button>
        ))}
      </div>
  );
}

/** Under the table: one advisory check chosen says so itself; among many, how much of the numbers is theirs */
export function AdvisoryToo({ checks, check, category }: { checks: readonly AuditCheck[]; check: string | null; category: string | null }) {
  const advisory = check ? [] : checks.filter((one) => one.advisory && one.fail + one.warn > 0 && (category === null || one.categoryId === category));
  if (advisory.length === 0) return null;
  return (
    <p className="mt-3 text-[13px] text-[var(--color-text-secondary)]">
      Advisory checks, which are never scored, are counted too: {count(sum(advisory, 'fail'))} of the fails and {count(sum(advisory, 'warn'))} of the warnings are theirs.
    </p>
  );
}

const sum = (checks: readonly AuditCheck[], status: 'fail' | 'warn') => checks.reduce((all, one) => all + one[status], 0);

const ADVISORY_TOO = 'One for each check of each page. Advisory checks, which are never scored, are counted too';

const INDENT = 22;
/** Where an outermost folder's name starts: the cell's padding, the button that opens it, the gap */
const NAME_AT = 12 + 32 + 4;

export function FolderTable({
  auditId,
  rows,
  sort,
  one,
  issue,
  busy = false,
  onSort,
  onToggle,
  onMore,
  onPick,
}: {
  auditId: string;
  rows: readonly TreeRow[];
  sort: string;
  /** One check is counted, so naming the checks of each folder says nothing */
  one: boolean;
  /** The checks counted, for the way to a folder's pages; none is every check */
  issue: readonly string[];
  busy?: boolean;
  onSort: (column: FolderColumn) => void;
  onToggle: (row: FolderRow) => void;
  onMore: (folder: string, from: number) => void;
  onPick: (ruleId: string) => void;
}) {
  const head = (name: FolderColumn, label: ReactNode, title?: string) => (
    <SortHead name={name} sort={sort} number={name !== 'name'} title={title} onSort={(column) => onSort(column as FolderColumn)}>
      {label}
    </SortHead>
  );
  const most = Math.max(0, ...rows.map((entry) => (entry.type === 'folder' ? (failsPerPage(entry.row) ?? 0) : 0)));
  return (
    <div className="table-sticky" aria-busy={busy}>
      <table id={TABLE} className={`tbl text-[13px] ${one ? 'min-w-[760px]' : 'max-[919px]:min-w-[1080px]'} scroll-mt-[calc(var(--header-height)+16px)]`}>
        <thead>
          <tr>
            {head('name', 'Folder')}
            {head('pages', 'Pages')}
            {head('affected', 'With an issue', 'Pages with a fail or a warning')}
            {head('share', 'Share', 'Of the pages that were checked')}
            {head('fails', <><Shape status="fail" />Fails</>, one ? undefined : ADVISORY_TOO)}
            {head('warnings', <><Shape status="warn" />Warnings</>, one ? undefined : ADVISORY_TOO)}
            {!one && <th scope="col" className="num" title="Fails for each page that was checked. The longest bar is the folder with the most.">Fails a page</th>}
            {!one && <th scope="col">Checks on the most pages</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((entry) =>
            entry.type === 'folder' ? (
              <Folder key={entry.key} auditId={auditId} entry={entry} most={most} one={one} issue={issue} onToggle={onToggle} onPick={onPick} />
            ) : entry.type === 'here' ? (
              <tr key={entry.key} className="text-[var(--color-text-muted)]">
                <td style={{ paddingLeft: NAME_AT + entry.depth * INDENT }}>Directly here</td>
                <td className="num figure">{count(entry.pages)}</td>
                <td className="num figure">{entry.counts ? count(entry.counts.affectedPages) : '–'}</td>
                <td />
                <td className="num figure">{entry.counts ? count(entry.counts.fails) : '–'}</td>
                <td className="num figure">{entry.counts ? count(entry.counts.warnings) : '–'}</td>
                {!one && <td />}
                {!one && <td />}
              </tr>
            ) : (
              <tr key={entry.key}>
                <td colSpan={one ? 6 : 8} className="text-[var(--color-text-muted)]" style={{ paddingLeft: NAME_AT + entry.depth * INDENT }}>
                  {entry.type === 'loading' ? (
                    'Reading its folders…'
                  ) : entry.type === 'clean' ? (
                    `${count(entry.folders)} ${entry.folders === 1 ? 'folder' : 'folders'} without an issue, left out`
                  ) : entry.type === 'error' ? (
                    <span role="alert" style={{ color: 'var(--color-fail)' }}>
                      Its folders could not be read: {entry.message}{' '}
                      <button type="button" className="underline underline-offset-[3px]" onClick={() => onMore(entry.folder, 0)}>
                        Try again
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="underline underline-offset-[3px] text-[var(--color-text)]" onClick={() => onMore(entry.folder, entry.shown)}>
                      Show more of its {count(entry.total)} folders
                    </button>
                  )}
                </td>
              </tr>
            )
          )}
        </tbody>
      </table>
    </div>
  );
}

function Folder({
  auditId,
  entry: { key, row, depth, expandable, open },
  most,
  one,
  issue,
  onToggle,
  onPick,
}: {
  auditId: string;
  entry: Extract<TreeRow, { type: 'folder' }>;
  /** The most fails a page of any folder on the screen */
  most: number;
  one: boolean;
  issue: readonly string[];
  onToggle: (row: FolderRow) => void;
  onPick: (ruleId: string) => void;
}) {
  const share = row.checkedPages === 0 ? null : row.affectedPages / row.checkedPages;
  const perPage = failsPerPage(row);
  // With a check chosen, to the pages that have it; where none does, to the folder's pages
  const filters = [`folder=${key}`, ...(issue.length > 0 && row.affectedPages > 0 ? [`issue=${issue.join(',')}`] : [])];
  const name = row.level === 0 ? row.name : `/${row.name}`;
  return (
    <tr className="row-link hover:bg-[var(--color-bg-hover)]">
      <td style={{ paddingLeft: 12 + depth * INDENT }} className="min-w-[240px]">
        <span className="flex items-start gap-1">
          {expandable ? (
            <button
              type="button"
              // Focus is found again by it after Back
              id={`folder-${key}`}
              className="toolbar-button -my-1.5 shrink-0"
              aria-expanded={open}
              aria-label={`Folders in ${readableUrl(key)}`}
              onClick={() => onToggle(row)}
            >
              <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" style={{ transform: open ? 'rotate(90deg)' : undefined, transition: 'transform 160ms cubic-bezier(0.23, 1, 0.32, 1)' }}>
                <path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" />
              </svg>
            </button>
          ) : (
            <span className="w-8 shrink-0" />
          )}
          <Link to={pagesHref(auditId, ...filters)} title={`The pages of ${key}${filters.length > 1 ? ' with this issue' : ''}`} className={`row-link-target font-mono text-xs leading-5 hover:underline underline-offset-[3px] [overflow-wrap:anywhere] ${row.level === 0 ? 'font-semibold' : ''}`}>
            {name}
          </Link>
        </span>
      </td>
      <td className="num figure">{count(row.pages)}</td>
      <td className={`num figure ${row.affectedPages === 0 ? 'text-[var(--color-text-muted)]' : ''}`}>{count(row.affectedPages)}</td>
      <td className="num figure">
        {share === null ? (
          <span className="text-[var(--color-text-muted)]" title="None of its pages could be checked">
            –
          </span>
        ) : (
          <span className="cell-meter">
            {/* With every check counted nearly every share is 100%, which a bar would only repeat */}
            {one && <Meter value={row.affectedPages} total={row.checkedPages} />}
            <span className={`w-9 ${share === 0 ? 'text-[var(--color-text-muted)]' : ''}`}>{percent(share)}</span>
          </span>
        )}
      </td>
      <td className={`num figure ${row.fails === 0 ? 'text-[var(--color-text-muted)]' : ''}`}>{count(row.fails)}</td>
      <td className={`num figure ${row.warnings === 0 ? 'text-[var(--color-text-muted)]' : ''}`}>{count(row.warnings)}</td>
      {!one && (
        <td className="num figure">
          {perPage === null ? (
            <span className="text-[var(--color-text-muted)]">–</span>
          ) : (
            <span className="cell-meter">
              <span className={perPage === 0 ? 'text-[var(--color-text-muted)]' : ''}>{perPage.toLocaleString('en-US', { maximumFractionDigits: 1, minimumFractionDigits: perPage > 0 ? 1 : 0 })}</span>
              <Meter value={perPage} total={most} tone="fail" />
            </span>
          )}
        </td>
      )}
      {!one && (
        <td className="max-w-[320px]">
          <span className="flex flex-wrap gap-x-3 gap-y-0.5">
            {row.topRules.slice(0, 2).map((rule) => (
              <button key={rule.ruleId} type="button" className="text-left hover:underline underline-offset-[3px]" title={`Count ${rule.ruleName} alone`} onClick={() => onPick(rule.ruleId)}>
                {rule.ruleName} <span className="figure text-[var(--color-text-muted)]">{count(rule.failPages + rule.warnPages)}</span>
              </button>
            ))}
          </span>
        </td>
      )}
    </tr>
  );
}

const Shape = ({ status }: { status: 'fail' | 'warn' }) => (
  <span className="status">
    <StatusShape status={status} />
  </span>
);
