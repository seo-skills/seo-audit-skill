/**
 * An audit whose crawl is still going. It has no scores yet, so it is not drawn
 * as a report: a comparison would read as a site that got worse, and an empty
 * fix queue as one with nothing to fix. The page reads the audit again every
 * few seconds and becomes the report when the run ends.
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AuditMetaDto } from '../../electron/shared/ipc-types.js';
import { formatDate } from '../lib/format.js';
import { pagesHref } from '../lib/page-links.js';
import { isThisRun, runProgress } from '../lib/run-progress.js';
import { useAuditStore } from '../stores/audit-store.js';
import { Agent } from './Logo.js';

export function RunningAudit({ audit, more, children }: { audit: AuditMetaDto; more: ReactNode; children?: ReactNode }) {
  const run = useAuditStore((state) => state.run);
  const here = isThisRun(run, audit.auditId);
  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6">
      <div className="flex flex-wrap items-center gap-2 py-4">
        <Link to={`/?domain=${encodeURIComponent(audit.domain)}`} className="text-[13px] text-[var(--color-text-muted)] hover:text-[var(--color-text)] mr-auto">
          ← {audit.domain} history
        </Link>
        {audit.pagesAudited > 0 && (
          <Link to={pagesHref(audit.auditId)} className="btn btn-ghost">
            Pages so far
          </Link>
        )}
        {more}
        {here && (
          <Link to="/run" className="btn btn-primary">
            Watch this run
          </Link>
        )}
      </div>
      {children}
      <header className="pt-1 pb-10">
        <h1 data-title={`${audit.domain} · running`} className="text-xl leading-7 font-semibold [overflow-wrap:anywhere]">
          {audit.domain}
        </h1>
        <p className="mt-1 figure text-xs text-[var(--color-text-muted)] [overflow-wrap:anywhere]">
          {audit.startUrl} · started {formatDate(audit.startedAt)}
        </p>
        <div className="mt-8 flex items-center gap-2.5">
          <Agent state="crawling" size={40} label="SEOmator agent, crawling" />
          <span className="agent-say" aria-live="polite">
            {here
              ? `Still running: ${runProgress(run).sentence}.`
              : `Still running: ${audit.pagesAudited.toLocaleString()} ${audit.pagesAudited === 1 ? 'page' : 'pages'} scored so far.`}
          </span>
        </div>
        <p className="mt-4 text-[13px] text-[var(--color-text-secondary)] max-w-[64ch]">
          There is no score yet: part of a site is not the site.{' '}
          {here ? '' : 'This run was started in another window or in a terminal. '}
          The report opens here by itself when the run ends.
        </p>
      </header>
    </div>
  );
}
