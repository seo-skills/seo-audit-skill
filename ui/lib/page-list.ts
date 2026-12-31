/** What the page list's address says, as the query every surface runs, and how its values are written */

import {
  PAGE_VIEWS,
  PageQueryError,
  describePageFilter,
  pageField,
  parsePageFilter,
  resolvePageQuery,
  besideColumns,
  listColumns,
  type PageField,
  type PageQuery,
  type PageValue,
  type PageView,
} from '../../src/storage/audits-db/page-explorer-model.js';
import { count, metricValue } from '../components/compare/words.js';

export const PER_PAGE = 100;

export interface PageListState {
  query: PageQuery & { filters: string[]; columns: string[]; offset: number };
  view: PageView;
  /** The columns are the ones this view starts with */
  ownColumns: boolean;
  sort: { name: string; descending: boolean } | null;
  /** The address asks for something that cannot be run */
  problem: string | null;
}

/**
 * What is read for the list, and which of it are columns. The title stands
 * under the address, so it is always read; it has a column only where the
 * reader chose one, and then it is not written twice. The advisory count is
 * read with the one it is written beside.
 */
export function listedColumns(columns: readonly string[], ownColumns: boolean): { read: string[]; shown: string[]; titled: boolean } {
  const chosen = columns.includes('title');
  const titled = ownColumns || !chosen;
  const read = chosen ? columns : [columns[0]!, 'title', ...columns.slice(1)];
  return { read: read.flatMap((name) => [name, ...besideColumns([name]).filter((one) => !columns.includes(one))]), shown: titled ? columns.filter((name) => name !== 'title') : [...columns], titled };
}

/** Read the address: `view`, `f` (repeated), `q`, `cols`, `sort`, `from`. `wrap` and `bar` are the screen's own. */
export function pageListState(params: URLSearchParams): PageListState {
  const view = PAGE_VIEWS.find(({ id }) => id === (params.get('view') ?? 'all'));
  const chosen = (params.get('cols') ?? '').split(',').filter((name) => pageField(name));
  const filters = params.getAll('f');
  const own = withFinding(listColumns(view), filters);
  const sort = params.get('sort') ?? view?.sort ?? '';
  const query = {
    ...(params.get('view') && { view: params.get('view')! }),
    filters,
    ...(params.get('q') && { search: params.get('q')! }),
    // The address is the row's link, so its column is always there
    columns: chosen.length > 0 ? ['url', ...chosen.filter((name) => name !== 'url')] : own,
    ...(params.get('sort') && { sort: params.get('sort')! }),
    limit: PER_PAGE,
    offset: Math.max(0, Number.parseInt(params.get('from') ?? '0', 10) || 0),
  };
  let problem: string | null = null;
  try {
    resolvePageQuery(query);
  } catch (error) {
    if (!(error instanceof PageQueryError)) throw error;
    problem = [error.message, error.hint].filter(Boolean).join(' ');
  }
  return {
    query,
    view: view ?? PAGE_VIEWS[0]!,
    ownColumns: chosen.length === 0,
    sort: sort ? { name: sort.replace(/^-/, ''), descending: sort.startsWith('-') } : null,
    problem,
  };
}

/**
 * The columns with what the check saw after the address, when the list is the
 * pages of a check: without it the list of a fix's pages does not say the fix.
 * The CSV has the columns of the list, so it has it too.
 */
function withFinding(columns: readonly string[], filters: readonly string[]): string[] {
  const ofCheck = filters.some((filter) => {
    try {
      return parsePageFilter(filter).kind === 'rule';
    } catch {
      return false;
    }
  });
  return ofCheck && !columns.includes('finding') ? [...columns.slice(0, 1), 'finding', ...columns.slice(1)] : [...columns];
}

/** The next order of a column: numbers start at the largest, text at A, and a third press gives the order back */
export function nextSort(field: PageField, sort: PageListState['sort']): string | null {
  const first = field.type === 'number';
  if (sort?.name !== field.name) return `${first ? '-' : ''}${field.name}`;
  return sort.descending === first ? `${first ? '' : '-'}${field.name}` : null;
}

/** A filter in words; one that cannot be read is shown as it is written. `rules` gives checks their names. */
export function filterWords(filter: string, rules: ReadonlyMap<string, string>): string {
  try {
    const parsed = parsePageFilter(filter);
    return describePageFilter(parsed.kind === 'rule' ? { ...parsed, values: parsed.values.map((id) => rules.get(id) ?? id) } : parsed);
  } catch {
    return filter;
  }
}

/** A value as the list writes it; null when the page has none */
export function pageValue(value: PageValue | undefined, field: PageField): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    if (field.name === 'status' || field.name === 'final_status') return String(value);
    return field.unit ? metricValue(value, field.unit) : count(value);
  }
  return field.choices?.find((choice) => choice.value === value)?.label ?? value;
}
