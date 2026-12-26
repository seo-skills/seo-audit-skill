/**
 * Opening, moving and closing the page panel, all of it as steps of the
 * browser's history: a page opened is a step Back undoes, what is shown of it
 * is not, and closing goes back to the list as it was.
 */

import { useCallback, useContext, useEffect, useMemo, useRef, createContext } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { STAY } from '../../lib/navigation.js';
import { readPanel, withPage, withoutPanel, type PanelAddress } from '../../lib/panel-address.js';
import type { AddressChange } from '../../lib/useAddress.js';

/**
 * State of a history entry with the panel open. `depth` is how many entries
 * back the bare list is; it is left out once the list changed under the panel,
 * because then no entry behind it is that list.
 */
interface PanelEntry {
  stay: true;
  depth?: number;
}

/** The entry a page is opened with, from the one the reader is on */
export function nextEntry(state: unknown, open: boolean, listMoved = false): PanelEntry {
  const depth = (state as PanelEntry | null)?.depth;
  if (listMoved || (open && !depth)) return STAY;
  return { ...STAY, depth: (open ? depth! : 0) + 1 };
}

export interface Panel {
  /** Null when it is closed */
  address: PanelAddress | null;
  params: URLSearchParams;
  /** Change what is shown of the page: no step of its own */
  set: (change: AddressChange) => void;
  /** Close; the list stays as it is */
  close: () => void;
  /** Where a page opens, for a link: `<Link {...panel.to(url)}>` */
  to: (url: string, options?: Parameters<typeof withPage>[2]) => { to: { search: string }; state: unknown };
  open: (url: string, options?: Parameters<typeof withPage>[2]) => void;
  /** The same page at another section, for a link */
  at: (change: AddressChange) => { to: { search: string }; state: unknown; replace: true };
}

function changed(params: URLSearchParams, change: AddressChange): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(change)) {
    next.delete(key);
    for (const one of Array.isArray(value) ? value : [value]) if (one) next.append(key, one as string);
  }
  return next;
}

export function usePanel(): Panel {
  const [params] = useSearchParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  // Two changes in one tick are both kept: the second starts from the first
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  }, [params]);
  const address = useMemo(() => readPanel(params), [params]);
  const isOpen = address !== null;

  const set = useCallback(
    (change: AddressChange) => {
      latest.current = changed(latest.current, change);
      void navigate({ search: `?${latest.current}` }, { replace: true, state, preventScrollReset: true });
    },
    [navigate, state]
  );
  const to = useCallback<Panel['to']>(
    (url, options = {}) => {
      const next = withPage(params, url, options);
      const moved = (params.get('from') ?? '') !== (next.get('from') ?? '');
      return { to: { search: `?${next}` }, state: nextEntry(state, isOpen, moved) };
    },
    [params, state, isOpen]
  );
  const open = useCallback<Panel['open']>(
    (url, options) => {
      const step = to(url, options);
      void navigate(step.to, { state: step.state, preventScrollReset: true });
    },
    [navigate, to]
  );
  const close = useCallback(() => {
    const { depth } = (state as PanelEntry | null) ?? {};
    if (depth) void navigate(-depth);
    else void navigate({ search: `?${withoutPanel(params)}` }, { replace: true, state: STAY, preventScrollReset: true });
  }, [navigate, params, state]);
  const at = useCallback<Panel['at']>((change) => ({ to: { search: `?${changed(params, change)}` }, state, replace: true }), [params, state]);

  return { address, params, set, close, to, open, at };
}

/** The open panel, for what is mounted in it */
export const PanelContext = createContext<Panel | null>(null);

/** The list behind the panel, as far as it is on the screen */
export interface PanelList {
  /** Says which list this is: another query is another list */
  key: string;
  /** The rows on the screen, in order; empty while they load */
  urls: readonly string[];
  offset: number;
  total: number;
  perPage: number;
  /** Where a page is when it, or what is beside it, is not among the rows */
  place: (url: string) => Promise<{ total: number; position: number | null; previous: string | null; next: string | null } | null>;
}

export const PanelListContext = createContext<(list: PanelList | null) => void>(() => {});

/** Tells the panel which list it moves through */
export function usePanelList(list: PanelList | null): void {
  const publish = useContext(PanelListContext);
  useEffect(() => {
    publish(list);
    // The key and the rows say all of it; the reads are made anew on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publish, list?.key, list?.urls.join('\n'), list?.offset, list?.total]);
  useEffect(() => () => publish(null), [publish]);
}

export interface Neighbours {
  /** From 0; null when the list does not have the page */
  position: number | null;
  total: number;
  previous: string | null;
  next: string | null;
}

/** What is beside a page, when the rows on the screen say so; null when the whole list has to be asked */
export function neighboursIn(list: PanelList, url: string): Neighbours | null {
  const at = list.urls.indexOf(url);
  if (at < 0) return null;
  const position = list.offset + at;
  const previous = list.urls[at - 1] ?? null;
  const next = list.urls[at + 1] ?? null;
  if ((previous === null && position > 0) || (next === null && position + 1 < list.total)) return null;
  return { position, total: list.total, previous, next };
}
