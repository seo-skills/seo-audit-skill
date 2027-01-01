/**
 * Running an audit, and watching it happen.
 *
 * Two phases with different shapes: a crawl discovers pages (an unknown total
 * that grows), then every page is scored (a known total). Showing one bar for
 * both is what made the old display sit at 0% and then jump to done.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAudit } from '../hooks/useAudit.js';
import { useAppInfo } from '../hooks/useAppInfo.js';
import { getHost, getRuns } from '../lib/api-client.js';
import { AuditAgain } from '../components/AuditAgain.js';
import { AuditRunner } from '../components/AuditRunner.js';
import { ProgressStream } from '../components/ProgressStream.js';
import { Agent } from '../components/Logo.js';
import { focusAddress } from '../components/Shortcuts.js';
import { LostSettings, useProjectSettings } from '../components/ProjectSettings.js';
import { RunNotices } from '../components/RunNotices.js';
import { withoutCrawlDelay } from '../lib/run-waits.js';
import { rerunOptions } from '../lib/audit-state.js';
import type { AuditRunArgs } from '../../electron/shared/ipc-types.js';

export function RunPage() {
  const { status, run, runAudit, resumeAudit, cancel, saveRun, reset } = useAudit();
  const appInfo = useAppInfo();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { project, reload } = useProjectSettings(params.get('again'));
  // Which run this page watched start. Only that one earns the automatic
  // hand-off to its result: without this, returning to /run after an audit
  // finished bounced straight back to it, so a second audit could never be
  // started.
  const [watching, setWatching] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailure, setSaveFailure] = useState<string | null>(null);
  const [exportFailure, setExportFailure] = useState<string | null>(null);

  useEffect(() => {
    if (status === 'running' && run.runId && run.runId !== watching) {
      setWatching(run.runId);
    }
  }, [status, run.runId, watching]);

  // A finished run belongs in the history, so send the user to the audit they
  // just produced rather than leaving them on a form with a stale result.
  useEffect(() => {
    if (status !== 'complete' || !run.auditId || run.runId !== watching) return;
    setWatching(null);
    // The report greets a fresh run once (the agent's alert or delighted state)
    void navigate(`/audits/${run.auditId}`, { replace: true, state: { fromRun: true } });
  }, [status, run.auditId, run.runId, watching, navigate]);

  // Until the report is there the run stays on the screen: the form in between was a flash that moved everything
  const handingOver = status === 'complete' && run.auditId !== null && run.runId === watching;

  // Back at the form after a run that failed or was stopped, the keyboard
  // continues at the address: the Stop button it was on is gone
  const was = useRef(status);
  useEffect(() => {
    if (was.current !== status && (status === 'error' || status === 'cancelled')) document.getElementById('audit-url')?.focus();
    was.current = status;
  }, [status]);

  // Come here with `/`, the reader is about to type
  const { state: arrival } = useLocation();
  const toAddress = (arrival as { address?: boolean } | null)?.address === true;
  useEffect(() => {
    if (toAddress) focusAddress();
  }, [toAddress]);

  const handleRun = useCallback(
    (url: string, options: Omit<AuditRunArgs, 'url'>) => {
      void runAudit(url, options);
    },
    [runAudit]
  );

  // One run at a time: the new one starts when the state says the old one stopped
  const [restart, setRestart] = useState<AuditRunArgs | null>(null);
  const restartWithoutDelay = () => {
    if (!run.url || !run.args) return;
    setRestart({ ...withoutCrawlDelay(run.args), url: run.url });
    void cancel();
  };
  useEffect(() => {
    if (!restart || status === 'running') return;
    setRestart(null);
    // It may have finished or failed first, and then that is the news
    if (status !== 'cancelled') return;
    const { url, ...options } = restart;
    void runAudit(url, options);
  }, [restart, status, runAudit]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    setSaveFailure(null);
    try {
      const auditId = await saveRun();
      setWatching(null);
      if (auditId) void navigate(`/audits/${auditId}`);
    } catch (cause) {
      setSaveFailure(cause instanceof Error ? cause.message : 'The audit could not be saved.');
    } finally {
      setSaving(false);
    }
  }, [saveRun, navigate]);

  const { exportFile, exportUrl } = getRuns();
  const handleExport = useCallback(async () => {
    setExportFailure(null);
    try {
      if (run.runId) await exportFile?.(run.runId, 'html');
    } catch (cause) {
      setExportFailure(cause instanceof Error ? cause.message : 'The export failed.');
    }
  }, [exportFile, run.runId]);

  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6">
      {/* Above the form: under it, the message was a screen away from the
          button that caused it */}
      {!handingOver && <RunNotices
        run={run}
        saving={saving}
        saveFailure={saveFailure}
        exportFailure={exportFailure}
        exportUrl={run.runId ? exportUrl(run.runId, 'html') : null}
        onExport={exportFile ? () => void handleExport() : undefined}
        onSave={() => void handleSave()}
        onResume={(auditId) => void resumeAudit(auditId)}
        onDismiss={reset}
      />}

      {status === 'running' || handingOver ? (
        <section aria-busy="true" className="border-b border-[var(--color-border)]">
          <ProgressStream run={run} onStop={() => void cancel()} onRestartWithoutDelay={restartWithoutDelay} />
        </section>
      ) : (
        <section>
          <AuditRunner
            // Another link to the form is another run to fill in
            key={params.toString()}
            isRunning={false}
            capabilities={appInfo?.capabilities ?? null}
            categories={appInfo?.categories ?? null}
            project={project}
            onProjectChange={reload}
            initialUrl={params.get('url') ?? run.url ?? undefined}
            // "Run again" and the render hint carry the stored run options
            initialOptions={{
              ...rerunOptions(params),
              // A run that did not finish leaves its hosts in the form: they
              // are of one site, so the form does not remember them itself
              ...(status !== 'complete' && !params.has('url') && run.args?.hosts && { hosts: run.args.hosts }),
              ...(status !== 'complete' && !params.has('url') && run.args?.excludeHosts && { excludeHosts: run.args.excludeHosts }),
            }}
            header={
              <>
                {/* The toolbar's "New audit" already names the page; the
                    heading stays for screen readers and the agent leads */}
                <h1 className="sr-only">Run an audit</h1>
                <div className="flex items-center gap-2.5 mb-5">
                  <Agent state="idle" size={40} />
                  <span className="agent-say">
                    {appInfo
                      ? `${appInfo.ruleCount} checks across ${appInfo.categoryCount} categories${getHost() === 'web' ? ', saved to your history' : ''}.`
                      : 'Waiting for a URL.'}
                  </span>
                </div>
                <LostSettings project={project} />
              </>
            }
            onRun={handleRun}
            onCancel={() => void cancel()}
          />
          <AuditAgain capabilities={appInfo?.capabilities ?? null} onRun={handleRun} />
        </section>
      )}
    </div>
  );
}
