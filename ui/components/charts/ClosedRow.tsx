/**
 * A part of a screen that is closed until it is asked for: its name, its
 * answer in one sentence, and a small bar where there is one. Its content is
 * drawn when it is first opened, and stays open for whoever comes Back.
 *
 * An address that ends in its `id`, or in one of `opens`, opens it and goes
 * there. A button on the same screen does the same with `openRow('gaps')`.
 *
 * With `stays`, one that was opened is open wherever a row of that id comes up
 * next, until it is closed: the same facts, read page after page.
 *
 *   <ClosedRows>
 *     <ClosedRow id="gaps" title="Not measured" answer="22 checks count for nothing">…</ClosedRow>
 *     <ClosedRow id="external" title="External links" answer="6,904 links, 16 broken" small={parts} unit={LINKS}>…</ClosedRow>
 *   </ClosedRows>
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { entryName, readEntry } from '../../lib/entry-store.js';
import { jumpTo } from '../../lib/navigation.js';
import { useEntryState } from '../../lib/useEntryState.js';
import { Distribution } from './Distribution.js';
import type { ChartPart, ChartUnit } from './model.js';
import './charts.css';

const OPEN = 'open-row';
/** The rows with `stays` that are open, for as long as the document is */
const staying = new Set<string>();

/** For tests */
export const closeStayingRows = (): void => staying.clear();

/** Opens a closed row of this screen and goes to it; false when the screen has none by that id */
export function openRow(id: string): boolean {
  const row = document.getElementById(id);
  if (!row) return false;
  row.dispatchEvent(new CustomEvent(OPEN));
  return true;
}

export const ClosedRows = ({ children }: { children: ReactNode }) => <div className="chart-closed-rows">{children}</div>;

export function ClosedRow({
  id,
  title,
  answer,
  small,
  unit,
  opens = [],
  stays = false,
  children,
}: {
  id: string;
  title: string;
  /** The answer, so the row need not be opened */
  answer: ReactNode;
  /** A bar at the right, when the sentence is about the parts of a whole */
  small?: readonly ChartPart[];
  unit?: ChartUnit;
  /** Other places in the address that are inside it */
  opens?: readonly string[];
  stays?: boolean;
  children: ReactNode;
}) {
  const [kept, keep] = useEntryState(`row-${id}`, false);
  const [stayed, stay] = useState(() => staying.has(id) || kept);
  const open = stays ? stayed : kept;
  const setOpen = useCallback(
    (next: boolean) => {
      keep(next);
      if (!stays) return;
      if (next) staying.add(id);
      else staying.delete(id);
      stay(next);
    },
    [id, stays, keep]
  );
  const [turn, setTurn] = useState(0);
  const drawn = useRef(open);
  if (open) drawn.current = true;
  const row = useRef<HTMLDetailsElement>(null);
  /** A place to go to once its content is on the screen */
  const wanted = useRef<string | null>(null);
  const { key, pathname, hash } = useLocation();
  const place = decodeURIComponent(hash.slice(1));
  const asked = place !== '' && (place === id || opens.includes(place)) ? place : null;
  // Back to a screen returns to where it was left, not to what its address asked for the first time
  const [leftAt] = useState(() => (readEntry(entryName(key, pathname)).scroll !== undefined ? key : null));

  const ask = useCallback(
    (to: string) => {
      wanted.current = to;
      setOpen(true);
      setTurn((old) => old + 1);
    },
    [setOpen]
  );
  useEffect(() => {
    if (asked && key !== leftAt) ask(asked);
  }, [asked, key, leftAt, ask]);
  useEffect(() => {
    const element = row.current;
    const onAsked = () => ask(id);
    element?.addEventListener(OPEN, onAsked);
    return () => element?.removeEventListener(OPEN, onAsked);
  }, [id, ask]);
  // `turn`: it was asked for again while it was open
  useEffect(() => {
    const to = wanted.current;
    if (!open || to === null) return;
    wanted.current = null;
    // The row itself is no control; its summary is
    jumpTo(to === id ? (row.current?.querySelector('summary') ?? null) : to);
  }, [open, id, turn]);

  return (
    <details ref={row} id={id} className="chart-closed" open={open} onToggle={(event) => event.target === event.currentTarget && setOpen(event.currentTarget.open)}>
      <summary>
        <h3 className="text-sm font-semibold shrink-0">{title}</h3> <span className="chart-answer">{answer}</span>
        {small && unit && (
          <span className="chart-small" aria-hidden="true">
            <Distribution label={title} parts={small} unit={unit} height={12} keyed={false} />
          </span>
        )}
      </summary>
      {drawn.current && <div className="chart-closed-body">{children}</div>}
    </details>
  );
}
