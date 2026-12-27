/** A button that opens a small panel of controls. Closes on Escape and on a click or focus outside it. */

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

export function Popover({ label, button, children, width = 320 }: { label: string; button: ReactNode; children: (close: () => void) => ReactNode; width?: number }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  const id = useId();
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: `close` is made on every render and only reads refs and a setter
  useEffect(() => {
    if (!open) return setShift(0);
    panel.current?.querySelector<HTMLElement>('input, select, button')?.focus();
    // Keep the panel on the screen when its button is near the right edge
    const over = (panel.current?.getBoundingClientRect().right ?? 0) - document.documentElement.clientWidth + 16;
    if (over > 0) setShift(-over);
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button ref={trigger} type="button" className="btn" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)}>
        {button}
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label={label}
          className="menu absolute left-0 origin-top-left top-[calc(100%+4px)] z-20 max-w-[calc(100vw-32px)]"
          style={{ width, marginLeft: shift }}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}
