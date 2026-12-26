/**
 * The failures a page can hit that are not the page's fault: the server
 * stopped, the thing being asked for is not there, or the read itself failed.
 *
 * `read-failed` matters because without it a failed read renders as an empty
 * database — the user is told they have no audits and invited to run their
 * first one, when in fact the ones they have could not be loaded.
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AsyncState } from '../lib/hooks.js';

type Kind = 'server-gone' | 'not-found' | 'read-failed' | 'stale-session';

interface PageErrorProps {
  kind: Kind;
  /** Overrides the heading; some "not found" cases are not failures */
  title?: string;
  message?: string;
  onRetry?: () => void;
  /** Where to go instead of the history: the screen the reader came from, or what to do next */
  links?: Array<{ to: string; label: string }>;
  /** What else can be done here, before the links */
  actions?: ReactNode;
}

const WORDS: Record<Kind, { title: string; message: string }> = {
  'stale-session': {
    title: 'The dashboard was restarted',
    message: 'It is running, but this tab is holding the previous session. Reloading reconnects it.',
  },
  'server-gone': {
    title: 'The dashboard server stopped',
    message: 'Start it again with `seomator serve`, then retry.',
  },
  'read-failed': {
    title: 'Could not load your audits',
    message: 'The database is there but the read failed. Retrying often works; if it does not, the file may be locked by another process.',
  },
  'not-found': {
    title: 'Not found',
    message: 'This audit is not in the database. It may have been deleted.',
  },
};

/**
 * What to say about a read that did not come back, or null when it did. Only a
 * read that answered "there is no such thing" is "not found": a database that
 * is locked still has the audit.
 */
export function readFailure(read: Pick<AsyncState<unknown>, 'serverGone' | 'stale' | 'error' | 'notFound'>): Kind | null {
  if (read.serverGone) return 'server-gone';
  if (read.stale) return 'stale-session';
  if (read.error) return read.notFound ? 'not-found' : 'read-failed';
  return null;
}

export function PageError({ kind, title, message, onRetry, links, actions }: PageErrorProps) {
  return (
    <div className="max-w-[var(--content-max-width)] mx-auto p-6">
      <div className="tbl p-8 text-center" role="alert">
        <h1 className="text-base font-medium mb-1">{title ?? WORDS[kind].title}</h1>
        <p className="text-sm mb-4 mx-auto max-w-[64ch] text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">{message ?? WORDS[kind].message}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {kind === 'stale-session' ? (
            <button type="button" onClick={() => window.location.reload()} className="btn btn-primary">
              Reload
            </button>
          ) : (
            onRetry && (
              <button type="button" onClick={onRetry} className="btn btn-primary">
                Retry
              </button>
            )
          )}
          {actions}
          {links?.map(({ to, label }) => (
            <Link key={to} to={to} className="btn">
              {label}
            </Link>
          ))}
          <Link to="/" className="btn">
            Back to history
          </Link>
        </div>
      </div>
    </div>
  );
}
