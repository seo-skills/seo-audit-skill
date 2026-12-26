/**
 * Moves through a long table a page at a time, or to a page by its number. Its buttons are above the table
 * and under the last row, so a move brings the table's first row back into view.
 */

import { useEffect, useRef, type FocusEvent, type FormEvent, type ReactNode } from 'react';
import { jumpTo } from '../lib/navigation.js';

const n = (value: number) => value.toLocaleString('en-US');

interface PagerProps {
  offset: number;
  /** Rows on this page */
  shown: number;
  total: number;
  size: number;
  /** The id of the element a move goes back to */
  top: string;
  onMove: (offset: number) => void;
}

/** A table with its pager on both ends */
export function Paged({ children, ...pager }: PagerProps & { children: ReactNode }) {
  return (
    <>
      {pager.shown > 0 && pager.total > pager.size && (
        <div className="-mt-3 mb-3">
          <Pager {...pager} />
        </div>
      )}
      {children}
      <Pager {...pager} />
    </>
  );
}

/** What a press does something with. A table row that opens something has the hand and no role. */
const CONTROLS = 'a[href], button:not(:disabled), input, select, textarea, summary, label, [role="button"], [role="slider"], [role^="menuitem"], .cursor-pointer';

export function Pager({ offset, shown, total, size, top, onMove }: PagerProps) {
  const form = useRef<HTMLFormElement>(null);
  /** The control the mouse or finger is down on: it is why the field is left, whatever gets the focus */
  const pressed = useRef(false);
  /** The field got the focus, and nothing was done in it yet */
  const entered = useRef(false);
  const several = total > size;
  useEffect(() => {
    if (!several) return;
    const field = () => form.current?.elements.namedItem('page') as HTMLInputElement | null | undefined;
    const elsewhere = ({ target }: Event) => target instanceof Element && target.closest(CONTROLS) !== null && !form.current?.contains(target);
    const down = (event: Event) => void (pressed.current = elsewhere(event));
    const up = () => void (pressed.current = false);
    // A phone, or a screen reader, can press without the field being left: what the press moves would then leave it
    const click = (event: Event) => {
      const left = field();
      if (left && elsewhere(event)) left.value = left.defaultValue;
    };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('mouseup', up, true);
    document.addEventListener('click', click, true);
    return () => {
      document.removeEventListener('mousedown', down, true);
      document.removeEventListener('mouseup', up, true);
      document.removeEventListener('click', click, true);
    };
  }, [several]);
  if (!several) return null;
  const move = (to: number) => {
    onMove(to);
    jumpTo(top, { smooth: false });
  };
  const pages = Math.ceil(total / size);
  const page = Math.floor(offset / size) + 1;
  const go = (field: HTMLInputElement) => {
    const wanted = Number.parseInt(field.value, 10);
    const to = Number.isNaN(wanted) ? page : Math.min(pages, Math.max(1, wanted));
    field.value = String(to);
    if (to !== page) move((to - 1) * size);
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    go(event.currentTarget.elements.namedItem('page') as HTMLInputElement);
  };
  /**
   * A number left in the field is gone to, as with Enter: a phone's number keys have only "Done", which leaves it.
   * Where another control was pressed, that press is what was wanted, and the field says the page there is again.
   * What gets the focus does not tell: a row or a label takes none, Safari gives a button none, and a press on
   * nothing can give it to the panel around.
   */
  const leave = ({ currentTarget: field }: FocusEvent<HTMLInputElement>) => {
    // Another window came to the front: the reader is still in the field
    if (document.activeElement === field) return;
    if (pressed.current) field.value = String(page);
    else go(field);
  };
  return (
    // One line at any width: `.pager` in globals.css says what gives way where there is little room
    <div className="pager">
      <span className="pager-range figure">
        <span>{n(offset + 1)}–{n(offset + shown)}</span> <span>of {n(total)}</span>
      </span>
      {/* Of two pages, the buttons say it all */}
      {pages > 2 && (
        <form ref={form} onSubmit={submit} noValidate className="pager-go">
          <label className="pager-go">
            <span className="pager-word">Page</span>
            <input
              key={page}
              name="page"
              type="text"
              inputMode="numeric"
              enterKeyHint="go"
              autoComplete="off"
              className="field pager-field figure"
              aria-label={`Page, of ${n(pages)}`}
              title="Type a page and press Enter"
              defaultValue={page}
              onFocus={(event) => {
                entered.current = true;
                event.currentTarget.select();
              }}
              // Safari drops the selection at the end of the press that gave the focus: a 5 typed over "1" was page 15
              onMouseUp={(event) => {
                if (entered.current) event.preventDefault();
                entered.current = false;
              }}
              onKeyDown={(event) => {
                entered.current = false;
                if (event.key === 'Tab') go(event.currentTarget);
              }}
              onBlur={leave}
            />
          </label>
          <span>of {n(pages)}</span>
        </form>
      )}
      <button type="button" className="btn" disabled={offset === 0} onClick={() => move(Math.max(0, offset - size))}>
        <Arrow path="M6.5 2l-3 3 3 3" />
        <span className="pager-word">Previous</span>
      </button>
      <button type="button" className="btn" disabled={offset + shown >= total} onClick={() => move(offset + size)}>
        <span className="pager-word">Next</span>
        <Arrow path="M3.5 2l3 3-3 3" />
      </button>
    </div>
  );
}

/** Stands for the word on a button where the word does not fit; there it is still the button's name */
const Arrow = ({ path }: { path: string }) => (
  <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" className="pager-arrow">
    <path d={path} fill="none" stroke="currentColor" strokeWidth="1.4" />
  </svg>
);
