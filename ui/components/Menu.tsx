/**
 * A button that opens a small menu: Export, and the ⋯ overflow. A long list
 * gets a field to narrow it; in any other, typing the first letters of an item
 * goes to it.
 *
 * Closes on Escape, on Tab, on a click outside, and after a choice. Focus moves to the
 * first item on open and back to the button on close, so it works from the
 * keyboard the way a native menu does.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { matchesFind } from '../lib/fixes.js';

export interface MenuItem {
  label: string;
  /** Tells apart items that share a label */
  id?: string;
  hint?: string;
  /** What else the field finds it by, and its tip */
  also?: string;
  danger?: boolean;
  disabled?: boolean;
  /** The current choice, for a menu that picks one of several */
  checked?: boolean;
  onSelect: () => void;
}

/** The item typing `typed` goes to, looking on from the one after `at` */
export function typeAhead(labels: readonly string[], typed: string, at: number): number {
  const wanted = typed.toLowerCase();
  // A second letter goes on with the item it is on; a first one moves on from it
  const from = typed.length > 1 ? Math.max(at, 0) : at + 1;
  for (let i = 0; i < labels.length; i++) {
    const index = (from + i) % labels.length;
    if (labels[index]!.toLowerCase().startsWith(wanted)) return index;
  }
  return -1;
}

export function Menu({
  label,
  button,
  items,
  className = 'btn',
  align = 'right',
  filter,
}: {
  /** Accessible name of the button */
  label: string;
  /** What the button shows */
  button: ReactNode;
  items: MenuItem[];
  className?: string;
  /** The button's edge the menu lines up with */
  align?: 'left' | 'right';
  /** Placeholder of a field that narrows the items; for a list too long to look through */
  filter?: string;
}) {
  const [open, setOpen] = useState(false);
  const [narrow, setNarrow] = useState('');
  const typed = useRef({ text: '', at: 0 });
  const shown = narrow.trim() ? items.filter((item) => matchesFind(narrow, item.label, item.also)) : items;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);

  // On a phone the button can stand at the edge its menu opens towards: the menu is moved back into the window
  useLayoutEffect(() => {
    if (!open || !menu.current || !root.current) return;
    // By its layout, not by what is drawn: it is still growing
    const { offsetLeft, offsetWidth, style } = menu.current;
    const left = root.current.getBoundingClientRect().left + offsetLeft;
    const by = Math.max(8, Math.min(left, document.documentElement.clientWidth - offsetWidth - 8)) - left;
    if (by !== 0 && offsetWidth > 0) style.translate = `${by}px 0`;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setNarrow('');
    // The field when there is one, else the current choice, else the first item
    (root.current?.querySelector<HTMLElement>('input') ??
      root.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ??
      root.current?.querySelector<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)'))?.focus();
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
        return;
      }
      // Tab leaves the menu, which closes behind it rather than staying over the page
      if (event.key === 'Tab') {
        trigger.current?.focus();
        setOpen(false);
        return;
      }
      // Arrow keys move through the items, Home and End jump, as a native menu does
      const items = [...(root.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
      if (items.length === 0) return;
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        event.key === 'ArrowDown' ? (at + 1) % items.length
        : event.key === 'ArrowUp' ? (at - 1 + items.length) % items.length
        : event.key === 'Home' ? 0
        : event.key === 'End' ? items.length - 1
        : null;
      const field = event.target instanceof HTMLInputElement;
      if (field && (event.key === 'Home' || event.key === 'End')) return;
      if (field && event.key === 'Enter') {
        event.preventDefault();
        items[0]?.click();
        return;
      }
      if (next === null && !field && event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const now = event.timeStamp;
        typed.current = { text: now - typed.current.at < 700 ? typed.current.text + event.key : event.key, at: now };
        const to = typeAhead(items.map((item) => item.dataset.label ?? ''), typed.current.text, at);
        if (to >= 0) items[to]?.focus();
        event.preventDefault();
        return;
      }
      if (next === null) return;
      event.preventDefault();
      items[next]?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        className={className}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {button}
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={label}
          className={`menu absolute ${align === 'left' ? 'left-0 origin-top-left' : 'right-0'} top-[calc(100%+4px)] z-20 w-max max-w-[min(360px,90vw)] max-h-[min(420px,60vh)] overflow-y-auto`}
        >
          {filter && (
            <input
              type="search"
              className="field w-full mb-1"
              placeholder={filter}
              aria-label={filter}
              value={narrow}
              onChange={(event) => setNarrow(event.target.value)}
            />
          )}
          {filter && shown.length === 0 && <p className="px-2 py-1.5 text-[13px] text-[var(--color-text-muted)]">None matches</p>}
          {shown.map((item) => (
            <button
              key={item.id ?? item.label}
              type="button"
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.checked}
              disabled={item.disabled}
              data-label={item.label}
              title={item.also}
              className="menu-item whitespace-nowrap disabled:opacity-45"
              style={item.danger ? { color: 'var(--color-fail)' } : undefined}
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
                item.onSelect();
              }}
            >
              <span className={`min-w-0 truncate ${item.checked ? 'font-medium' : ''}`}>
                {item.checked !== undefined && (
                  <span aria-hidden="true" className="inline-block w-4">{item.checked ? '✓' : ''}</span>
                )}
                {item.label}
              </span>
              {item.hint && <span className="figure shrink-0 text-[var(--color-text-muted)]">{item.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
