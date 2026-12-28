/**
 * The configuration the next run reads: which file, what it sets, and why a
 * run would be refused. In the desktop app the file is chosen here; the
 * dashboard's is the folder's own, or the one `serve --config` names.
 */
import { useCallback, useEffect, useState } from 'react';
import type { ProjectSettingsDto } from '../../electron/shared/ipc-types.js';
import { getReads, getRuns } from '../lib/api-client.js';

/** Settings named before "and N more" */
const NAMED = 6;

/**
 * @param again - The audit "Run again" came from, to hear what it used and this run would not
 */
export function useProjectSettings(again: string | null) {
  const [project, setProject] = useState<ProjectSettingsDto | null>(null);
  const [reads, setReads] = useState(0);
  const reload = useCallback(() => setReads((count) => count + 1), []);
  useEffect(() => {
    let gone = false;
    getReads()
      .getProjectSettings(again ?? undefined)
      .then((settings) => {
        if (!gone) setProject(settings);
      })
      // The run itself says what is wrong with its configuration
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [again, reads]);
  // The file is edited in another window, and read when a run starts
  useEffect(() => {
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);
  return { project, reload };
}

/** "a, b and 3 more" */
export function named(settings: readonly string[], most = NAMED): string {
  // One too many is named rather than counted
  const shown = settings.length <= most + 1 ? settings : settings.slice(0, most);
  const more = settings.length - shown.length;
  return shown.join(', ') + (more > 0 ? ` and ${more} more` : '');
}

export function ProjectSettings({ project, onChange }: { project: ProjectSettingsDto; onChange: () => void }) {
  const { configFile } = getRuns();
  const [failure, setFailure] = useState<string | null>(null);
  const act = async (change: () => Promise<unknown>) => {
    setFailure(null);
    try {
      await change();
      onChange();
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : 'The file could not be remembered.');
    }
  };
  const { file, settings } = project;
  return (
    <section id="project-settings" aria-label="Project settings" className="text-[13px] [overflow-wrap:anywhere]">
      <div className="label mb-2">Project settings</div>
      <p className={file ? 'figure text-xs' : 'text-[var(--color-text-secondary)]'}>
        {file ?? (settings.length > 0 ? 'From the settings files' : 'None: every check on its defaults')}
      </p>
      {settings.length > 0 && <p className="mt-1 figure text-xs text-[var(--color-text-muted)]" title={settings.join('\n')}>{named(settings)}</p>}
      {failure && <p role="alert" className="mt-2 text-[var(--color-fail)]">{failure}</p>}
      {configFile ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => void act(configFile.choose)}>
            {file ? 'Choose another file…' : 'Choose a seomator.toml…'}
          </button>
          {file && (
            <button type="button" className="btn btn-ghost" onClick={() => void act(configFile.clear)}>
              Stop using it
            </button>
          )}
        </div>
      ) : (
        !file && (
          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
            Start the dashboard with <code className="figure whitespace-nowrap">--config</code>, or in the folder of a seomator.toml.
          </p>
        )
      )}
    </section>
  );
}

/**
 * The settings in use, in the form itself: a file that changes the result, or one
 * that refuses the run, is not left behind a button. Nothing when there are none.
 */
export function ProjectInUse({ project }: { project: ProjectSettingsDto | null }) {
  if (!project) return null;
  const { file, settings, warnings, problem } = project;
  if (!file && settings.length === 0 && !problem && warnings.length === 0) return null;
  return (
    <div id="project-in-use" className="mt-3 text-xs [overflow-wrap:anywhere]">
      {(file || settings.length > 0) && (
        <p className="text-[var(--color-text-secondary)]" title={settings.join('\n') || undefined}>
          Project settings: <span className="figure">{file ?? 'from the settings files'}</span>
          {settings.length > 0 && <span className="figure text-[var(--color-text-muted)]"> · {named(settings)}</span>}
        </p>
      )}
      {problem && (
        <p role="alert" className="mt-1 text-[13px] whitespace-pre-line text-[var(--color-fail)]">
          {problem}
        </p>
      )}
      {warnings.map((warning) => (
        <p key={warning} className="mt-1 text-[var(--color-text-secondary)]">{warning}</p>
      ))}
    </div>
  );
}

/** Said where the options are, before the run: two scores under other settings do not compare */
export function LostSettings({ project }: { project: ProjectSettingsDto | null }) {
  const lost = project?.lost ?? [];
  if (lost.length === 0) return null;
  return (
    <div id="lost-settings" role="status" className="mb-6 p-3 border border-[var(--color-border)] bg-[var(--color-bg-elevated)] text-[13px] max-w-[72ch] [overflow-wrap:anywhere]">
      <p className="font-medium">
        The audit you are repeating used {lost.length === 1 ? 'a setting' : `${lost.length} settings`} this run will not apply.
      </p>
      <p className="mt-1 figure text-xs text-[var(--color-text-secondary)]">{named(lost, 12)}</p>
      <p className="mt-1 text-[var(--color-text-secondary)]">
        {getRuns().configFile ? 'Choose its seomator.toml under ⋯ in the toolbar' : <>Start the dashboard with its file (<code className="figure text-xs whitespace-nowrap">seomator serve --config &lt;file&gt;</code>)</>}, or
        read the difference between the two scores with that in mind.
      </p>
    </div>
  );
}
