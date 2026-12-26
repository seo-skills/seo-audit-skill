/** The page list's table: any columns, ordered by a press on a header, a row per page that opens it in the panel */

import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { pageField, type PageField } from '../../../src/storage/audits-db/page-explorer-model.js';
import type { PageRow } from '../../../electron/shared/ipc-types.js';
import { nextSort, pageValue, type PageListState } from '../../lib/page-list.js';
import type { Panel } from '../page-panel/usePanel.js';
import { StatusShape } from '../Status.js';
import { UrlText, copyWholeUrl } from '../UrlText.js';

/** Least width of a text column, px; what is left over is shared among them */
const TEXT_WIDTH: Record<string, number> = { url: 250, title: 200, description: 260, finding: 260, host: 160 };
const URL_FIELDS = new Set(['canonical', 'redirect_target', 'final_url']);
const ANY_TEXT = 180;

/** A column of short values is as wide as the longest word of its heading, or as such a value */
export function columnWidth({ name, type, label }: PageField): number {
  if (type === 'text') return TEXT_WIDTH[name] ?? (URL_FIELDS.has(name) ? 220 : ANY_TEXT);
  const word = Math.max(...label.split(' ').map((part) => part.length));
  const shape = name === 'fails' || name === 'warnings' ? 14 : 0;
  // 7.3px a letter in the headings, their padding, the order's arrow
  return Math.max(name === 'in_sitemap' ? 84 : type === 'choice' ? 132 : 68, Math.ceil(word * 7.3) + 28 + shape);
}

export function PageTable({
  columns,
  rows,
  sort,
  onSort,
  busy = false,
  panel,
  withHost = false,
}: {
  columns: readonly string[];
  rows: readonly PageRow[];
  sort: PageListState['sort'];
  onSort: (sort: string | null) => void;
  busy?: boolean;
  panel: Pick<Panel, 'to' | 'open' | 'address'>;
  /** The crawl covered several hosts, so a path alone does not say the page */
  withHost?: boolean;
}) {
  const fields = columns.map((name) => pageField(name)!);
  const least = fields.reduce((sum, field) => sum + columnWidth(field), 0);
  const box = useRef<HTMLDivElement>(null);
  // Columns that do not fit scroll inside a box of the window's height, where the header and the address stay; else the window scrolls
  const [boxed, setBoxed] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setBoxed(element.clientWidth < least);
    measure();
    const size = new ResizeObserver(measure);
    size.observe(element);
    return () => size.disconnect();
  }, [least]);

  const [tip, setTip] = useState<{ url: string; left: number; top: number } | null>(null);
  const timer = useRef(0);
  const hide = () => {
    window.clearTimeout(timer.current);
    setTip(null);
  };
  const show = (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>, url: string, wait: number) => {
    const target = event.currentTarget;
    // A press gives focus too; only the keyboard's needs the address said
    if (event.type === 'focus' && !target.matches(':focus-visible')) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const place = target.getBoundingClientRect();
      setTip({ url, left: place.left, top: place.bottom + 6 });
    }, wait);
  };
  useEffect(() => {
    if (!tip) return;
    window.addEventListener('scroll', hide, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', hide, { capture: true });
  }, [tip]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const open = (event: MouseEvent<HTMLTableRowElement>, url: string) => {
    // The link does this for the keyboard; a press anywhere on the row does the same, unless text is being selected
    if ((event.target as HTMLElement).closest('a') || window.getSelection()?.toString()) return;
    if (event.metaKey || event.ctrlKey) window.open(event.currentTarget.querySelector('a')!.href);
    else panel.open(url);
  };
  return (
    <div ref={box} className={boxed ? 'table-boxed' : 'table-sticky'} aria-busy={busy} {...(boxed && { tabIndex: 0, role: 'region', 'aria-label': 'Pages' })}>
      <table className="tbl tbl-pages text-[13px]" style={{ minWidth: least }}>
        <colgroup>
          {fields.map((field) => (
            <col key={field.name} style={field.type === 'text' ? undefined : { width: columnWidth(field) }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {fields.map((field) => {
              const sorted = sort?.name === field.name;
              const hint = field.name === 'fails' || field.name === 'warnings' ? `${field.hint ? `${field.hint}. ` : ''}Advisory checks, which are never scored, are counted too` : field.hint;
              return (
                <th key={field.name} scope="col" className={field.type === 'number' ? 'num' : undefined} aria-sort={sorted ? (sort.descending ? 'descending' : 'ascending') : undefined}>
                  <button type="button" className="tbl-sort" title={hint} onClick={() => onSort(nextSort(field, sort))}>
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
          {rows.map((row) => (
            <tr key={row.url} aria-current={panel.address?.url === row.url || undefined} className="cursor-pointer hover:bg-[var(--color-bg-hover)]" onClick={(event) => open(event, row.url)}>
              {fields.map((field) =>
                field.name === 'url' ? (
                  <td key="url" onCopy={(event) => copyWholeUrl(event, row.url)}>
                    <Link
                      {...(panel.to(row.url) as LinkProps)}
                      data-page={row.url}
                      className="block font-mono text-xs leading-5 underline-offset-[3px] hover:underline"
                      onMouseEnter={(event) => show(event, row.url, 350)}
                      onMouseLeave={hide}
                      onFocus={(event) => show(event, row.url, 0)}
                      onBlur={hide}
                    >
                      <UrlText url={row.url} withHost={withHost} />
                    </Link>
                  </td>
                ) : (
                  <Cell key={field.name} field={field} value={row[field.name]} />
                )
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {tip && (
        <div className="url-tip" role="tooltip" style={{ left: tip.left, top: tip.top }}>
          {tip.url}
        </div>
      )}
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
    <td className={`${number ? 'num figure ' : ''}${zero ? 'text-[var(--color-text-muted)]' : ''}`} style={broken ? { color: 'var(--color-fail)' } : undefined}>
      {field.type === 'text' ? (
        // Three lines say what it is; the panel has all of it
        <span className="line-clamp-3 [overflow-wrap:anywhere]" title={text.length > 60 ? text : undefined}>
          {text}
        </span>
      ) : (
        text
      )}
    </td>
  );
}
