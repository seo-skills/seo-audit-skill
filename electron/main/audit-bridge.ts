/**
 * Audit Bridge — runs audits through the shared AuditSession and streams its
 * state to the renderer.
 *
 * The session owns the run: one at a time, bounded state, real cancellation
 * and persistence. This file is only the transport, which is why it no longer
 * tracks an auditor or an abort controller of its own.
 */

import { BrowserWindow, ipcMain } from 'electron';
import { AuditSession, type AuditRunArgs, type Capabilities } from '@core/dashboard/audit-session.js';
import { followState } from '@core/dashboard/paced-state.js';
import { classifyError } from '@core/shared/classify-error.js';
import {
  IPC_CHANNELS,
  type AuditCompletePayload,
  type AuditSaveResult,
  type AuditStartResult,
  type ReportFormat,
} from '../shared/ipc-types.js';
import { withFixFirst } from '@core/reporters/fix-first.js';
import { renderJsonReport } from '@core/reporters/json.js';
import { projectRun } from '@core/dashboard/project-settings.js';
import { configuredHtmlPolicy } from '@core/config/storage-policy.js';
import { chosenConfigFile } from './project-config.js';
import { saveReport } from './report-file.js';
import { fetchPageWithBrowserWindow } from './electron-fetcher.js';

/**
 * What the desktop build can do.
 *
 * Pages render in a BrowserWindow rather than under Playwright: that gives
 * Core Web Vitals, a rendered DOM and a crawled page's phone layout, but it has
 * no second render as a phone and no synthetic interaction, so those two are reported as unavailable rather than
 * offered as settings that would quietly do nothing.
 */
export const DESKTOP_CAPABILITIES: Capabilities = {
  browserRender: true,
  mobileParity: false,
  simulateInteraction: false,
  persistence: true,
  // Probes run through executeJavaScript, as on the CLI
  imageSizing: true,
  accessibilityEngine: true,
  // Read over the DevTools protocol, with the page's requests (render-capture.ts)
  codeCoverage: true,
  // The open window is given a phone's screen through the same protocol
  phoneLayout: true,
};

let session: AuditSession | null = null;

/** The session for this app instance, created on first use */
export function getAuditSession(): AuditSession {
  if (!session) {
    session = new AuditSession({
      source: 'desktop',
      capabilities: DESKTOP_CAPABILITIES,
      auditorOptions: { browserFetcher: fetchPageWithBrowserWindow },
      project: () => projectRun(chosenConfigFile()),
      htmlPolicy: () => configuredHtmlPolicy(chosenConfigFile()),
    });
  }
  return session;
}

export function registerAuditHandlers(getWindow: () => BrowserWindow | null): void {
  const auditSession = getAuditSession();

  // One subscription for the app's lifetime: the state goes to whichever
  // window is open, so a window reopened mid-run is correct at once.
  followState(auditSession, (state) => {
    getWindow()?.webContents.send(IPC_CHANNELS.AUDIT_STATE, state);
  });

  /** Start a run and answer at once; the renderer follows it through the state stream */
  const follow = (start: () => ReturnType<AuditSession['start']>): AuditStartResult => {
    let run: ReturnType<AuditSession['start']>;
    try {
      run = start();
    } catch (error) {
      // Rejected before the run began: already running, or a bad request.
      const audited = classifyError(error);
      return {
        started: false,
        error: { code: audited.code, message: audited.message, ...(audited.hint && { hint: audited.hint }) },
      };
    }

    // Deliberately not awaited: the renderer follows the run through the
    // state stream, and this handler answers as soon as the run has started.
    void run
      .then((outcome) => {
        const payload: AuditCompletePayload = {
          result: outcome.result,
          ruleMetadata: outcome.ruleMetadata,
          auditId: outcome.saved?.auditId ?? null,
          ...(outcome.saveError && { saveError: outcome.saveError }),
        };
        getWindow()?.webContents.send(IPC_CHANNELS.AUDIT_COMPLETE, payload);
      })
      .catch(() => {
        // The session has already put the failure into the state stream,
        // including whether it was a cancellation.
        const state = auditSession.getState();
        if (state.error) {
          getWindow()?.webContents.send(IPC_CHANNELS.AUDIT_ERROR, state.error);
        }
      });

    return { started: true };
  };

  ipcMain.handle(IPC_CHANNELS.AUDIT_RUN, (_event, args: AuditRunArgs) => follow(() => auditSession.start(args)));
  ipcMain.handle(IPC_CHANNELS.AUDIT_RESUME, (_event, auditId: string) => follow(() => auditSession.resume(auditId)));

  ipcMain.handle(IPC_CHANNELS.AUDIT_CANCEL, (): boolean => auditSession.cancel());

  ipcMain.handle(IPC_CHANNELS.AUDIT_GET_STATE, () => auditSession.getState());

  ipcMain.handle(IPC_CHANNELS.AUDIT_SAVE, (_event, runId: string): AuditSaveResult => {
    try {
      const saved = auditSession.persist(runId);
      return saved
        ? { auditId: saved.auditId }
        : { auditId: null, error: 'It was already saved, or the app no longer holds it.' };
    } catch (error) {
      return { auditId: null, error: error instanceof Error ? error.message : String(error) };
    }
  });

  // The result held in memory: a run that was not saved has nothing else
  ipcMain.handle(IPC_CHANNELS.AUDIT_EXPORT, async (_event, runId: string, format: ReportFormat): Promise<string | null> => {
    const outcome = auditSession.getResult(runId);
    if (!outcome) throw new Error('The app no longer holds this result. Finished runs are kept for 15 minutes, or until the next one.');
    return saveReport(runId, format, outcome.result, () => [renderJsonReport(withFixFirst(outcome.result))]);
  });
}
