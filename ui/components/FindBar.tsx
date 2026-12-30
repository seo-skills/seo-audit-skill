/**
 * Find in this screen, for the desktop app: a browser has its own.
 *
 * The matches are drawn with the CSS highlight API, which marks text without
 * touching the elements React owns.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { getAPI } from '../lib/ipc-client.js';
import { rangesOf } from '../lib/find-text.js';
import { takeFind } from './source/find-target.js';

const ALL = 'find';
const CURRENT = 'find-current';

/** The page panel while it is open: what it covers cannot be read, so it is not searched either */
const findRoot = () => document.querySelector<HTMLElement>('[data-find-root]') ?? document.getElementById('main');

export function FindBar() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Range[]>([]);
  const [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const before = useRef<HTMLElement | null>(null);
  const { pathname } = useLocation();

  const close = useCallback(() => {
    setOpen(false);
    before.current?.focus({ preventScroll: true });
  }, []);

  const step = useCallback(
    (by: number) => {
      if (found.length === 0) return;
      const next = (at + by + found.length) % found.length;
      setAt(next);
      found[next]?.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'instant' });
    },
    [found, at]
  );

  useEffect(
    () =>
      getAPI()?.onMenuCommand((command) => {
        if (command !== 'find' && command !== 'find-next' && command !== 'find-previous') return;
        if (!open && takeFind(command)) return;
        if (!open) {
          before.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          setOpen(true);
        }
        if (command === 'find' || !open) field.current?.select();
        else step(command === 'find-next' ? 1 : -1);
      }),
    [open, step]
  );
  useEffect(() => {
    if (open) field.current?.select();
  }, [open]);

  // What is on the screen changes under the bar: a row opens, a page is turned
  useEffect(() => {
    const main = findRoot();
    if (!open || !main) return;
    let timer = 0;
    const look = () => setFound(rangesOf(main, query));
    look();
    const changes = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(look, 150);
    });
    changes.observe(main, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['open', 'hidden'] });
    return () => {
      window.clearTimeout(timer);
      changes.disconnect();
    };
  }, [open, query, pathname]);

  // A new text starts from the first match at or below what is on the screen
  const searched = useRef('');
  useEffect(() => {
    if (!open || searched.current === query) return;
    searched.current = query;
    const first = found.findIndex((range) => range.getBoundingClientRect().top >= 0);
    const next = Math.max(0, first);
    setAt(next);
    const place = found[next]?.getBoundingClientRect();
    if (place && (place.top < 80 || place.bottom > window.innerHeight)) found[next]?.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [open, query, found]);

  useEffect(() => {
    if (!open || typeof Highlight === 'undefined') return;
    const current = found[Math.min(at, found.length - 1)];
    CSS.highlights.set(ALL, new Highlight(...found));
    CSS.highlights.set(CURRENT, Object.assign(new Highlight(...(current ? [current] : [])), { priority: 1 }));
    return () => {
      CSS.highlights.delete(ALL);
      CSS.highlights.delete(CURRENT);
    };
  }, [open, found, at]);

  if (!open) return null;
  return (
    <div role="search" aria-label="Find on this screen" className="find-bar">
      <input
        ref={field}
        type="text"
        className="field w-56"
        aria-label="Find on this screen"
        placeholder="Find on this screen"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') step(event.shiftKey ? -1 : 1);
          else if (event.key === 'Escape') close();
          else return;
          event.preventDefault();
        }}
      />
      <span className="figure text-xs min-w-16 text-center text-[var(--color-text-muted)]" role="status">
        {query.trim() === '' ? '' : found.length === 0 ? 'Not found' : `${Math.min(at, found.length - 1) + 1} of ${found.length.toLocaleString('en-US')}`}
      </span>
      <button type="button" className="toolbar-button" aria-label="Previous match" disabled={found.length === 0} onClick={() => step(-1)}>
        <span aria-hidden="true">↑</span>
      </button>
      <button type="button" className="toolbar-button" aria-label="Next match" disabled={found.length === 0} onClick={() => step(1)}>
        <span aria-hidden="true">↓</span>
      </button>
      <button type="button" className="toolbar-button" aria-label="Close" onClick={close}>
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}
