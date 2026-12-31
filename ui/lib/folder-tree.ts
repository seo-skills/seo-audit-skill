/**
 * The folder table as rows: what the server gave at first, and what was opened
 * since, put in reading order. Pure; `FoldersPage` fetches and draws.
 */

import type { FolderRow } from '../../electron/shared/ipc-types.js';

/** Folders read at a time in one list */
export const FOLDERS_PER_LIST = 50;

/** A folder as the page list's filter and the API name it: `ikas.com/`, `ikas.com/blog` */
export const folderKey = ({ host, path }: Pick<FolderRow, 'host' | 'path'>): string => host + path;

/** What was read below a folder, or why it could not be */
export type Below = { rows: FolderRow[]; total: number } | { error: string };

interface Row {
  key: string;
  /** Steps under the outermost list */
  depth: number;
}

/** What is added up over a folder's pages */
const COUNTED = ['affectedPages', 'scoredFails', 'scoredWarnings', 'advisoryFails', 'advisoryWarnings'] as const;
type Counted = (typeof COUNTED)[number];

export type TreeRow =
  | (Row & { type: 'folder'; row: FolderRow; expandable: boolean; open: boolean })
  /** The pages of a folder that are in none below it. Counts are null while a part of the list is not read. */
  | (Row & { type: 'here'; pages: number; counts: Pick<FolderRow, Counted> | null })
  /** Folders a filter leaves out because nothing in them is affected */
  | (Row & { type: 'clean'; folders: number })
  | (Row & { type: 'more'; folder: string; shown: number; total: number })
  | (Row & { type: 'loading'; folder: string })
  | (Row & { type: 'error'; folder: string; message: string });

/** Fails that count for the score; null when none of its pages could be checked */
export const failsPerPage = ({ scoredFails, checkedPages }: Pick<FolderRow, 'scoredFails' | 'checkedPages'>): number | null => (checkedPages === 0 ? null : scoredFails / checkedPages);

/** What is known of the folders below one; null when they were not asked for */
function belowOf(row: FolderRow, below: ReadonlyMap<string, Below>): Below | null {
  const read = below.get(folderKey(row));
  if (read) return read;
  if (row.children === null) return row.folders === 0 ? { rows: [], total: 0 } : null;
  // A list shorter than a read is all there is: the rest are clean ones, left out by the filter
  return { rows: row.children, total: row.children.length < FOLDERS_PER_LIST ? row.children.length : row.folders };
}

export function treeRows(
  folders: readonly FolderRow[],
  below: ReadonlyMap<string, Below>,
  isOpen: (row: FolderRow) => boolean,
  /** Only folders with an issue are listed */
  affected: boolean,
  depth = 0
): TreeRow[] {
  return folders.flatMap((row): TreeRow[] => {
    const key = folderKey(row);
    const expandable = row.folders > 0;
    const open = expandable && isOpen(row);
    const own: TreeRow = { type: 'folder', key, row, depth, expandable, open };
    if (!open) return [own];

    const inside = depth + 1;
    const known = belowOf(row, below);
    if (known === null) return [own, { type: 'loading', key: `${key} loading`, folder: key, depth: inside }];
    if ('error' in known) return [own, { type: 'error', key: `${key} error`, folder: key, message: known.error, depth: inside }];

    const rest: TreeRow[] = [];
    const whole = known.rows.length >= known.total;
    if (!whole) rest.push({ type: 'more', key: `${key} more`, folder: key, shown: known.rows.length, total: known.total, depth: inside });
    const clean = affected && whole ? row.folders - known.rows.length : 0;
    if (clean > 0) rest.push({ type: 'clean', key: `${key} clean`, folders: clean, depth: inside });
    if (row.directPages > 0) {
      // Every page is in one folder of a level, so what the folders below do not
      // have is here; a clean one that is left out has no issue to take away.
      const minus = (of: Counted) => known.rows.reduce((left, one) => left - one[of], row[of]);
      const counts = whole ? (Object.fromEntries(COUNTED.map((of) => [of, minus(of)])) as Record<Counted, number>) : null;
      if (!affected || counts === null || counts.affectedPages > 0) rest.push({ type: 'here', key: `${key} here`, pages: row.directPages, counts, depth: inside });
    }
    return [own, ...treeRows(known.rows, below, isOpen, affected, inside), ...rest];
  });
}

/** The first slice of every open folder that is on the screen and not read yet */
export const foldersToRead = (rows: readonly TreeRow[]): string[] => rows.flatMap((row) => (row.type === 'loading' ? [row.folder] : []));

export type FolderColumn = 'name' | 'pages' | 'affected' | 'share' | 'scored_fails' | 'scored_warnings';

/** The order after a press on a header: the largest first, names from A, then the other way round */
export function nextFolderSort(column: FolderColumn, current: string): string {
  const first = column === 'name' ? 'name' : `-${column}`;
  return current === first ? (column === 'name' ? '-name' : column) : first;
}

/** What the address asks for: `check`, `category`, `affected`, `sort`, `from` */
export function folderAddress(params: URLSearchParams) {
  const check = params.get('check');
  const category = params.get('category');
  const affected = params.get('affected') === '1';
  // As the server orders them when nothing is said
  const sort = params.get('sort') ?? (check || category ? '-affected' : '-pages');
  return {
    check,
    category,
    affected,
    sort,
    offset: Math.max(0, Number.parseInt(params.get('from') ?? '0', 10) || 0),
    // A check alone says which category it is of
    query: { ...(check ? { ruleIds: [check] } : category ? { categories: [category] } : {}), affected, sort },
  };
}

/** A share of pages in words: one page of many is not 0%, and all but one is not 100% */
export function percent(share: number): string {
  if (share > 0 && share < 0.01) return '<1%';
  return `${share < 1 ? Math.min(99, Math.round(share * 100)) : 100}%`;
}
