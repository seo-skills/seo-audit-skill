/**
 * Small data hooks shared by the pages.
 *
 * Each returns `{ data, error, loading, reload }` rather than throwing, so a
 * stopped server or a deleted audit renders as a message instead of a blank
 * screen.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { HttpApiError, ServerUnreachableError } from './http-api.js';

export interface AsyncState<T> {
  data: T | null;
  error: string | null;
  /** True when the failure was the server going away, not a bad request */
  serverGone: boolean;
  /**
   * True when the server rejected our token.
   *
   * This is what a restarted `seomator serve` looks like to a page that was
   * already open: a new per-launch token is minted, the browser still holds the
   * old cookie, and every API call 401s. The document request would set the new
   * cookie — but the page is not requesting the document, it is requesting the
   * API, so retrying the same fetch fails identically forever. Only a reload
   * fixes it, and the UI has to say so rather than offering a Retry that cannot
   * work.
   */
  stale: boolean;
  /** The server answered that what was asked for does not exist: the one failure that is not worth a retry */
  notFound?: boolean;
  loading: boolean;
  reload: () => void;
}

/**
 * Run an async read, re-running it when `deps` change or `reload()` is called.
 */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [serverGone, setServerGone] = useState(false);
  const [stale, setStale] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the caller names what `load` depends on in `deps`
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    load()
      .then((value) => {
        if (cancelled) return;
        setData(value);
        setError(null);
        setServerGone(false);
        setStale(false);
        setNotFound(false);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setServerGone(cause instanceof ServerUnreachableError);
        setStale(cause instanceof HttpApiError && cause.status === 401);
        // What is not an audit's id is the id of no audit
        setNotFound(cause instanceof HttpApiError && (cause.status === 404 || cause.code === 'invalid-id'));
        // Never store an empty string: callers test `if (error)`, and a falsy
        // error is indistinguishable from no error at all.
        const message = cause instanceof Error ? cause.message.trim() : '';
        setError(message !== '' ? message : 'Something went wrong.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [...deps, nonce]);

  return { data, error, serverGone, stale, notFound, loading, reload };
}

/** A read slower than this does not hold its screen back any longer */
const HOLD_MS = 800;

/**
 * True while a screen waits for the last of its reads, so that it is drawn once
 * and whole: each part that came in after the rest pushed down what was being
 * read. `what` is what the screen shows; once shown, it is not taken away again.
 */
export function useHeld(what: string, pending: boolean): boolean {
  const shown = useRef<string | null>(null);
  const [late, setLate] = useState<string | null>(null);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setLate(what), HOLD_MS);
    return () => clearTimeout(timer);
  }, [what, pending]);
  if (!pending || late === what) shown.current = what;
  return shown.current !== what;
}

/**
 * Re-run something when the window regains focus.
 *
 * A CLI audit finishing in another terminal should appear in the dashboard
 * when the user comes back to it, without a reload.
 */
export function useRefreshOnFocus(refresh: () => void): void {
  useEffect(() => {
    const onFocus = (): void => refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);
}

/** Re-run something every `ms` while `active`, except in a tab nobody is looking at */
export function usePolling(run: () => void, ms: number, active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') run();
    }, ms);
    return () => clearInterval(timer);
  }, [run, ms, active]);
}
