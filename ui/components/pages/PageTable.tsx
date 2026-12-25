/** The page list's table: any columns, ordered by a press on a header, a row per page that opens it */

import type { MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { pageField, type PageField } from '../../../src/storage/audits-db/page-explorer-model.js';
import type { PageRow } from '../../../electron/shared/ipc-types.js';
import { nextSort, pageValue, type PageListState } from '../../lib/page-list.js';
import { pageHref } from '../../lib/page-links.js';
import { StatusShape } from '../Status.js';

const WIDTH: Record<string, string> = { url: 'min-w-[240px] max-w-[340px]', title: 'min-w-[200px] max-w-[320px]', description: 'min-w-[260px] max-w-[360px]' };

export function PageTable({
  auditId,
  columns,
  rows,
  sort,
  onSort,
  busy = false,
}: {
  auditId: string;
  columns: readonly string[];
  rows: readonly PageRow[];
  sort: PageListState['sort'];
  onSort: (sort: string | null) => void;
  busy?: boolean;
}) {
  const navigate = useNavigate();
  const fields = columns.map((name) => pageField(name)!);
  const open = (event: MouseEvent<HTMLTableRowElement>, href: string) => {
    // The link does this for the keyboard; a press anywhere on the row does the same, unless text is being selected
    if ((event.target as HTMLElement).closest('a') || window.getSelection()?.toString()) return;
    if (event.metaKey || event.ctrlKey) window.open(event.currentTarget.querySelector('a')!.href);
    else navigate(href);
  };
  return (
    <div className="overflow-x-auto" aria-busy={busy}>
      <table className="tbl tbl-pages text-[13px]">
        <thead>
          <tr>
            {fields.map((field) => {
              const sorted = sort?.name === field.name;
              return (
                <th key={field.name} scope="col" className={field.type === 'number' ? 'num' : undefined} aria-sort={sorted ? (sort.descending ? 'descending' : 'ascending') : undefined}>
                  <button type="button" className="tbl-sort" title={field.hint} onClick={() => onSort(nextSort(field, sort))}>
                    {field.name === 'fails' ? <Shape status="fail" /> : field.name === 'warnings' ? <Shape status="warn" /> : null}
                    {field.label}
                    {sorted && <span aria-hidden="true">{sort.descending ? '↓' : '↑'}</span>}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const href = pageHref(auditId, row.url);
            return (
              <tr key={row.url} className="cursor-pointer hover:bg-[var(--color-bg-hover)]" onClick={(event) => open(event, href)}>
                {fields.map((field) =>
                  field.name === 'url' ? (
                    <td key="url" className={`${WIDTH['url']} [overflow-wrap:anywhere]`}>
                      <Link to={href} className="font-mono text-xs underline-offset-[3px] hover:underline">
                        {row.url}
                      </Link>
                    </td>
                  ) : (
                    <Cell key={field.name} field={field} value={row[field.name]} />
                  )
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const Shape = ({ status }: { status: 'fail' | 'warn' }) => (
  <span className="status">
    <StatusShape status={status} />
  </span>
);

function Cell({ field, value }: { field: PageField; value: PageRow[string] | undefined }) {
  const text = pageValue(value, field);
  const number = field.type === 'number';
  if (text === null) {
    return <td className={`${number ? 'num figure ' : ''}text-[var(--color-text-muted)]`}>{field.type === 'text' ? 'none' : '–'}</td>;
  }
  // Colour only where something is wrong: an address that answers with an error
  const broken = (field.name === 'status' || field.name === 'final_status') && Number(value) >= 400;
  const zero = value === 0;
  return (
    <td
      className={`${number ? 'num figure ' : ''}${field.type === 'text' ? `[overflow-wrap:anywhere] ${WIDTH[field.name] ?? 'max-w-[320px]'}` : ''}${number || field.type === 'text' ? '' : 'whitespace-nowrap '}${zero ? 'text-[var(--color-text-muted)]' : ''}`}
      style={broken ? { color: 'var(--color-fail)' } : undefined}
    >
      {text}
    </td>
  );
}
