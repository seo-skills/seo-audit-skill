/**
 * The run, in whichever host this is.
 *
 * The main process (Electron) or the server (web) owns the run and streams its
 * whole state; `useRunFeed` mirrors it into the store. It also asks for the
 * current state on mount, which is what makes a tab opened — or reloaded — mid-run
 * show the run rather than an empty form.
 */

import { useCallback, useEffect } from 'react';
import { getRuns } from '../lib/api-client.js';
import { useAuditStore } from '../stores/audit-store.js';
import { HttpApiError, ServerUnreachableError } from '../lib/http-api.js';
import type { AuditRunArgs, RunError } from '../../electron/shared/ipc-types.js';

/** Why a run did not start, for the person at the form */
export function startFailure(error: unknown): RunError {
  // The API's own words are for a program that holds the token
  if (error instanceof HttpApiError && error.status === 401) {
    return {
      code: 'unknown',
      message: 'The dashboard was restarted, and this tab is holding the previous session.',
      hint: 'Reload the page, then run the audit.',
    };
  }
  if (error instanceof ServerUnreachableError) {
    return { code: 'unknown', message: error.message, hint: 'Start it again with `seomator serve`, then run the audit.' };
  }
  const hint = (error as { hint?: unknown } | null)?.hint;
  return {
    code: 'unknown',
    message: error instanceof Error ? error.message : 'The audit could not be started.',
    ...(typeof hint === 'string' && { hint }),
  };
}

/**
 * Follow the run for as long as the app is open. Once, in the shell: the
 * header and the history say how far the run is on every screen, not only on
 * the one that started it.
 */
export function useRunFeed(): void {
  useEffect(() => {
    const runs = getRuns();
    const { setRunState } = useAuditStore.getState();

    const unsubscribe = runs.subscribe(setRunState);

    // A run may already be in progress when this tab opens. Under SSE the
    // snapshot covers it, but the Electron bridge and a first paint before the
    // stream connects do not.
    runs
      .getState()
      .then((state) => {
        if (state) setRunState(state);
      })
      .catch(() => {
        // No state is better than a wrong one; the form shows as idle.
      });

    return unsubscribe;
  }, []);
}

export function useAudit() {
  const store = useAuditStore();

  const run = useCallback(async (url: string, options: Omit<AuditRunArgs, 'url'> = {}) => {
    try {
      await getRuns().start({ url, ...options });
    } catch (error) {
      useAuditStore.getState().setError(startFailure(error), url);
    }
  }, []);

  /** Continue an interrupted crawl; what is wrong shows as a run that did not start */
  const resume = useCallback(async (auditId: string) => {
    try {
      await getRuns().resume(auditId);
    } catch (error) {
      useAuditStore.getState().setError(startFailure(error));
    }
  }, []);

  const cancel = useCallback(async () => {
    // The cancellation comes back through the state stream, so the UI is not
    // reset here — a cancelled run stays visible.
    await getRuns().cancel();
  }, []);

  /** Store a finished run that is not stored; the audit's id, or a rejection saying why not */
  const saveRun = useCallback(async (): Promise<string | null> => {
    const { run: state } = useAuditStore.getState();
    if (!state.runId) return null;
    const { auditId } = await getRuns().save(state.runId);
    useAuditStore.setState((current) => ({ run: { ...current.run, auditId, saveError: null } }));
    return auditId;
  }, []);

  return {
    status: store.run.status,
    url: store.run.url,
    run: store.run,
    result: store.result,
    ruleMetadata: store.ruleMetadata,
    error: store.run.error,
    runAudit: run,
    resumeAudit: resume,
    cancel,
    saveRun,
    reset: store.reset,
  };
}
