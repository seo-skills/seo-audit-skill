/** The page list's table: any columns, ordered by a press on a header, a row per page that opens it in the panel */

import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { ADVISORY_BESIDE, pageField, screenLabel, type PageField } from '../../../src/storage/audits-db/page-explorer-model.js';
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
/** Counts of fails and of warnings, with the shape their headings have */
const SHAPES: Record<string, 'fail' | 'warn'> = { scored_fails: 'fail', fails: 'fail', advisory_fails: 'fail', scored_warnings: 'warn', warnings: 'warn', advisory_warnings: 'warn' };
/** The fails that have a bar beside them */
const METERED = new Set(['scored_fails', 'fails']);

/** A column of short values is as wide as the longest word of its heading, or as such a value */
export function columnWidth(field: PageField): number {
  const { name, type } = field;
  if (type === 'text') return TEXT_WIDTH[name] ?? (URL_FIELDS.has(name) ? 220 : ANY_TEXT);
  const word = Math.max(...screenLabel(field).split(' ').map((part) => part.length));
  const shape = SHAPES[name] ? 14 : 0;
  // 7.3px a letter in the headings, their padding, the order's arrow; the fails have a bar beside them
  return Math.max(METERED.has(name) ? 104 : name === 'in_sitemap' ? 84 : type === 'choice' ? 132 : 68, Math.ceil(word * 7.3) + 28 + shape);
}

/** Narrower than this, px, a page is a block and no row */
const CARDS = 640;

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
  // On a phone one column would fill the window, so each page is a block that says what its numbers are
  const cards = room !== null && room < CARDS;
  const boxed = room !== null && room < least && !cards;
  // The address is what a row is known by: of the width left over it takes two shares, any other text one
  const shares = fields.reduce((sum, field) => sum + shareOf(field), 0);
  const widthOf = (field: PageField) => (room === null && field.type === 'text' ? undefined : columnWidth(field) + (shares > 0 ? (Math.max(0, (room ?? 0) - least) * shareOf(field)) / shares : 0));

  // The longest bar of a count is the most on this page of the list
  const most = (name: string) => Math.max(0, ...rows.map((row) => Number(row[name] ?? 0)));
  const title = pageField('title')!;

  const open = (event: MouseEvent<HTMLTableRowElement>, url: string) => {
    // The link does this for the keyboard; a press anywhere on the row does the same, unless text is being selected
    if ((event.target as HTMLElement).closest('a') || window.getSelection()?.toString()) return;
    if (event.metaKey || event.ctrlKey) window.open(event.currentTarget.querySelector('a')!.href);
    else panel.open(url);
  };
  return (
    <UrlList boxRef={box} urls={rows.map(({ url }) => url)} withHost={withHost} whole={whole} className={cards ? 'table-cards' : boxed ? 'table-boxed' : 'table-sticky'} aria-busy={busy} {...(boxed && { tabIndex: 0, role: 'region', 'aria-label': 'Pages' })}>
      <table className="tbl tbl-pages text-[13px]" style={cards ? undefined : { minWidth: least }}>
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
              return (
                <th key={field.name} scope="col" className={field.type === 'number' ? 'num' : undefined} aria-sort={sorted || bySortedTitle ? (sort!.descending ? 'descending' : 'ascending') : undefined}>
                  <button type="button" className="tbl-sort" title={field.hint} onClick={() => onSort(nextSort(field, sort))}>
                    {SHAPES[field.name] && <Shape status={SHAPES[field.name]!} />}
                    {screenLabel(field)}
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
                ) : SHAPES[field.name] && typeof row[field.name] === 'number' ? (
                  <CountCell key={field.name} label={screenLabel(field)} value={row[field.name] as number} most={METERED.has(field.name) ? most(field.name) : null} advisory={columns.includes(ADVISORY_BESIDE[field.name] ?? '') ? 0 : Number(row[ADVISORY_BESIDE[field.name] ?? ''] ?? 0)} />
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

/** A count of checks, with its bar, and under it what advisory checks add: reported, never scored */
function CountCell({ label, value, most, advisory }: { label: string; value: number; most: number | null; advisory: number }) {
  const number = value.toLocaleString('en-US');
  return (
    <td data-label={label} className={`num figure ${value === 0 ? 'text-[var(--color-text-muted)]' : ''}`}>
      {most === null ? (
        number
      ) : (
        <span className="cell-meter">
          {number}
          <Meter value={value} total={most} tone="fail" />
        </span>
      )}
      {advisory > 0 && ' '}
      {advisory > 0 && <span className="block whitespace-nowrap font-sans text-xs leading-4 text-[var(--color-text-muted)]">+{advisory.toLocaleString('en-US')} advisory</span>}
    </td>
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
    return <td data-label={screenLabel(field)} className={`${number ? 'num figure ' : ''}text-[var(--color-text-muted)]`}>{field.type === 'text' ? 'none' : '–'}</td>;
  }
  // Colour only where something is wrong: an address that answers with an error
  const broken = (field.name === 'status' || field.name === 'final_status') && Number(value) >= 400;
  const zero = value === 0;
  return (
    <td data-label={screenLabel(field)} data-wide={field.type === 'text' || undefined} className={`${number ? 'num figure ' : ''}${zero ? 'text-[var(--color-text-muted)]' : ''}`} style={broken ? { color: 'var(--color-fail)' } : undefined}>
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
