/**
 * The question before an audit is deleted for good. Focus starts on Keep, the
 * answer that loses nothing; Escape is Keep. The page gives focus back to the
 * control that asked.
 */

import { useEffect, useRef } from 'react';

export function ConfirmDelete({ busy, onDelete, onKeep }: { busy: boolean; onDelete: () => void; onKeep: () => void }) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);
  return (
    <div
      role="alertdialog"
      aria-label="Delete this audit"
      aria-describedby="delete-asks"
      className="tbl flex flex-wrap items-center gap-3 px-3 py-2 mb-3"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || busy) return;
        event.stopPropagation();
        onKeep();
      }}
    >
      <span id="delete-asks" className="text-[13px] mr-auto">Delete this audit permanently? It cannot be undone.</span>
      <button
        type="button"
        onClick={onDelete}
        disabled={busy}
        className="btn"
        style={{ backgroundColor: 'var(--color-fail)', borderColor: 'var(--color-fail)', color: 'var(--color-on-accent)' }}
      >
        {busy ? 'Deleting…' : 'Delete'}
      </button>
      <button ref={keep} type="button" onClick={onKeep} disabled={busy} className="btn">
        Keep
      </button>
    </div>
  );
}
