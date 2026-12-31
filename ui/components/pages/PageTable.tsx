/** The page list's table: any columns, ordered by a press on a header, a row per page that opens it in the panel */

import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { pageField, type PageField } from '../../../src/storage/audits-db/page-explorer-model.js';
import type { PageRow } from '../../../electron/shared/ipc-types.js';
import { nextSort, pageValue, type PageListState } from '../../lib/page-list.js';
import type { Panel } from '../page-panel/usePanel.js';
import { Meter } from '../charts/index.js';
import '../site-views/lists.css';
import { StatusShape } from '../Status.js';
import { UrlList, UrlText, UrlWords } from '../UrlText.js';

/** Least width of a text column, px; what is left over is shared among them */
const TEXT_WIDTH: Record<string, number> = { url: 250, title: 200, description: 260, finding: 260, host: 160 };
const URL_FIELDS = new Set(['canonical', 'redirect_target', 'final_url']);
const ANY_TEXT = 180;

/** A column of short values is as wide as the longest word of its heading, or as such a value */
export function columnWidth({ name, type, label }: PageField): number {
  if (type === 'text') return TEXT_WIDTH[name] ?? (URL_FIELDS.has(name) ? 220 : ANY_TEXT);
  const word = Math.max(...label.split(' ').map((part) => part.length));
  const shape = name === 'fails' || name === 'warnings' ? 14 : 0;
  // 7.3px a letter in the headings, their padding, the order's arrow; the fails have a bar beside them
  return Math.max(name === 'fails' ? 104 : name === 'in_sitemap' ? 84 : type === 'choice' ? 132 : 68, Math.ceil(word * 7.3) + 28 + shape);
}

const shareOf = ({ name, type }: PageField): number => (type !== 'text' ? 0 : name === 'url' ? 2 : 1);

export function PageTable({
  columns,
  rows,
  sort,
  onSort,
  busy = false,
  panel,
  withHost = false,
  whole = false,
  titled = false,
}: {
  columns: readonly string[];
  rows: readonly PageRow[];
  sort: PageListState['sort'];
  onSort: (sort: string | null) => void;
  busy?: boolean;
  panel: Pick<Panel, 'to' | 'open' | 'address'>;
  /** The crawl covered several hosts, so a path alone does not say the page */
  withHost?: boolean;
  /** Addresses on as many lines as they need, not cut to one */
  whole?: boolean;
  /** The title of a page under its address, and in no column */
  titled?: boolean;
}) {
  const fields = columns.map((name) => pageField(name)!);
  const least = fields.reduce((sum, field) => sum + columnWidth(field), 0);
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setRoom(element.clientWidth);
    measure();
    const size = new ResizeObserver(measure);
    size.observe(element);
    return () => size.disconnect();
  }, []);
  // Columns that do not fit scroll inside a box of the window's height, where the header and the address stay; else the window scrolls
  const boxed = room !== null && room < least;
  // The address is what a row is known by: of the width left over it takes two shares, any other text one
  const shares = fields.reduce((sum, field) => sum + shareOf(field), 0);
  const widthOf = (field: PageField) => (room === null && field.type === 'text' ? undefined : columnWidth(field) + (shares > 0 ? (Math.max(0, (room ?? 0) - least) * shareOf(field)) / shares : 0));

  // The longest bar of the fails is the most on this page of the list
  const most = Math.max(0, ...rows.map(({ fails }) => Number(fails ?? 0)));
  const title = pageField('title')!;

  const open = (event: MouseEvent<HTMLTableRowElement>, url: string) => {
    // The link does this for the keyboard; a press anywhere on the row does the same, unless text is being selected
    if ((event.target as HTMLElement).closest('a') || window.getSelection()?.toString()) return;
    if (event.metaKey || event.ctrlKey) window.open(event.currentTarget.querySelector('a')!.href);
    else panel.open(url);
  };
  return (
    <UrlList boxRef={box} urls={rows.map(({ url }) => url)} withHost={withHost} whole={whole} className={boxed ? 'table-boxed' : 'table-sticky'} aria-busy={busy} {...(boxed && { tabIndex: 0, role: 'region', 'aria-label': 'Pages' })}>
      <table className="tbl tbl-pages text-[13px]" style={{ minWidth: least }}>
        <colgroup>
          {fields.map((field) => (
            <col key={field.name} style={{ width: widthOf(field) }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {fields.map((field) => {
              const sorted = sort?.name === field.name;
              const under = titled && field.name === 'url';
              const bySortedTitle = under && sort?.name === 'title';
              const hint = field.name === 'fails' || field.name === 'warnings' ? `${field.hint ? `${field.hint}. ` : ''}Advisory checks, which are never scored, are counted too` : field.hint;
              return (
                <th key={field.name} scope="col" className={field.type === 'number' ? 'num' : undefined} aria-sort={sorted || bySortedTitle ? (sort!.descending ? 'descending' : 'ascending') : undefined}>
                  <button type="button" className="tbl-sort" title={hint} onClick={() => onSort(nextSort(field, sort))}>
                    {field.name === 'fails' ? <Shape status="fail" /> : field.name === 'warnings' ? <Shape status="warn" /> : null}
                    {field.label}
                    {sorted && <span aria-hidden="true">{sort.descending ? '↓' : '↑'}</span>}
                  </button>
                  {under && (
                    <button type="button" className="tbl-sort ml-3" title="The title is under the address" onClick={() => onSort(nextSort(title, sort))}>
                      {title.label}
                      {bySortedTitle && <span aria-hidden="true">{sort!.descending ? '↓' : '↑'}</span>}
                    </button>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.url} aria-current={panel.address?.url === row.url || undefined} className="cursor-pointer hover:bg-[var(--color-bg-hover)]" onClick={(event) => open(event, row.url)}>
              {fields.map((field) =>
                field.name === 'url' ? (
                  <td key="url">
                    <Link {...(panel.to(row.url) as LinkProps)} data-page={row.url} className="block font-mono text-xs leading-5 underline-offset-[3px] hover:underline">
                      <UrlText url={row.url} />
                    </Link>
                    {titled && <Title value={row.title} />}
                  </td>
                ) : field.name === 'fails' && typeof row.fails === 'number' ? (
                  <td key="fails" className={`num figure ${row.fails === 0 ? 'text-[var(--color-text-muted)]' : ''}`}>
                    <span className="cell-meter">
                      {row.fails.toLocaleString('en-US')}
                      <Meter value={row.fails} total={most} tone="fail" />
                    </span>
                  </td>
                ) : (
                  <Cell key={field.name} field={field} value={row[field.name]} />
                )
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </UrlList>
  );
}

const Shape = ({ status }: { status: 'fail' | 'warn' }) => (
  <span className="status">
    <StatusShape status={status} />
  </span>
);

function Title({ value }: { value: PageRow[string] | undefined }) {
  const text = typeof value === 'string' && value !== '' ? value : null;
  return (
    <span className="block truncate text-xs leading-4 text-[var(--color-text-muted)]" title={text && text.length > 60 ? text : undefined}>
      {text ?? 'No title'}
    </span>
  );
}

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
    <td className={`${number ? 'num figure ' : ''}${zero ? 'text-[var(--color-text-muted)]' : ''}`} style={broken ? { color: 'var(--color-fail)' } : undefined}>
      {field.type === 'text' ? (
        // Three lines say what it is; the panel has all of it
        <span className="line-clamp-3 [overflow-wrap:anywhere]" title={text.length > 60 ? text : undefined}>
          {URL_FIELDS.has(field.name) ? <UrlWords url={text} /> : text}
        </span>
      ) : (
        <>
          {broken && (
            <span className="status mr-1.5">
              <StatusShape status="fail" />
            </span>
          )}
          {text}
        </>
      )}
    </td>
  );
}
