/**
 * What became of the last run, above the form: stopped, failed, finished but
 * not stored. A run that was stored has its own page, so it shows nothing here.
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { RunState } from '../../electron/shared/ipc-types.js';
import { Status, type StatusKind } from './Status.js';

interface RunNoticesProps {
  run: RunState;
  saving: boolean;
  /** Why the last press of Save did not store it */
  saveFailure: string | null;
  /** Why the last export was not written */
  exportFailure?: string | null;
  /** Where to download an unsaved run; null where the host writes the file itself */
  exportUrl: string | null;
  /** Writes an unsaved run to a file the person chooses, in place of `exportUrl` */
  onExport?: () => void;
  onSave: () => void;
  /** Continue the interrupted crawl this run left behind */
  onResume: (auditId: string) => void;
  onDismiss: () => void;
}

export function RunNotices({ run, saving, saveFailure, exportFailure, exportUrl, onExport, onSave, onResume, onDismiss }: RunNoticesProps) {
  const { auditId } = run;
  const kept = auditId && (
    <>
      {run.resumable && (
        <button type="button" onClick={() => onResume(auditId)} className="btn">
          Resume
        </button>
      )}
      <Link to={`/audits/${auditId}`} className="btn">
        Open what was audited
      </Link>
    </>
  );
  const keptNote = `The pages scored until then are in your history, as an interrupted audit.${
    run.resumable ? ' Resume goes on from the pages already fetched.' : ''
  }`;

  if (run.status === 'cancelled') {
    return (
      <Notice
        status="warn"
        title="Audit stopped"
        actions={<>{kept}<button type="button" onClick={onDismiss} className="btn">Dismiss</button></>}
      >
        {auditId ? keptNote : 'Nothing was saved.'}
      </Notice>
    );
  }

  if (run.status === 'error' && run.error) {
    return (
      <Notice
        status="fail"
        title="Audit failed"
        actions={<>{kept}<button type="button" onClick={onDismiss} className="btn">Dismiss</button></>}
      >
        {run.error.message}
        {run.error.hint && <span className="block mt-1 text-[var(--color-text-muted)]">{run.error.hint}</span>}
        {auditId && <span className="block mt-1">{keptNote}</span>}
      </Notice>
    );
  }

  if (run.status === 'complete' && run.runId && !run.auditId) {
    return (
      <Notice
        status="warn"
        title={run.saveError ? 'This audit finished but could not be saved' : 'This audit finished and was not saved'}
        actions={
          <>
            {/* The result exists now: it can be kept as a file while the
                reason a save failed is worked out */}
            {exportUrl ? (
              <a href={exportUrl} className="btn">Export HTML</a>
            ) : (
              onExport && <button type="button" onClick={onExport} className="btn">Export HTML</button>
            )}
            <button type="button" onClick={onSave} disabled={saving} className="btn">
              {saving ? 'Saving…' : run.saveError ? 'Retry save' : 'Save to history'}
            </button>
          </>
        }
      >
        {run.overallScore !== null && (
          <>
            Score <span className="figure font-medium text-[var(--color-text)]">{run.overallScore}</span>/100.{' '}
          </>
        )}
        {run.saveError && `${run.saveError} `}
        It is held for 15 minutes, or until the next run.
        {[saveFailure, exportFailure].map(
          (failure) => failure && <span key={failure} className="block mt-1" style={{ color: 'var(--color-fail)' }}>{failure}</span>
        )}
      </Notice>
    );
  }

  return null;
}

function Notice({ status, title, actions, children }: { status: StatusKind; title: string; actions: ReactNode; children: ReactNode }) {
  return (
    <div role={status === 'fail' ? 'alert' : 'status'} className="tbl mt-6 px-4 py-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 max-w-[72ch] text-[13px] [overflow-wrap:anywhere]">
        <p className="font-medium text-sm">
          <Status status={status} word={title} />
        </p>
        <div className="mt-1 text-[var(--color-text-secondary)]">{children}</div>
      </div>
      <div className="flex items-center gap-2">{actions}</div>
    </div>
  );
}
