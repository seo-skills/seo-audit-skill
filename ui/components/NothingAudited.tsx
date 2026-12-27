/**
 * An audit that ended before it had a page. Nothing was measured, so it has no
 * score, no grade and no fixes, and an empty queue is not one with nothing to
 * fix. It says how it ended and what can be done now.
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AuditDetail, AuditSummaryDto } from '../../electron/shared/ipc-types.js';
import { formatDate } from '../lib/format.js';
import { rerunHref } from '../lib/audit-state.js';
import { AuditBar } from './site-views/AuditNav.js';
import { SiteSection } from './SiteSection.js';
import { UrlWords } from './UrlText.js';

/** Its score is a number nothing stands behind */
export const nothingAudited = ({ status, pagesAudited }: Pick<AuditSummaryDto, 'status' | 'pagesAudited'>): boolean => status !== 'running' && pagesAudited === 0;

/** In place of what a view of the audit would list */
export const NoPages = ({ auditId }: { auditId: string }) => (
  <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
    No pages were audited, so there is nothing to list here.{' '}
    <Link to={`/audits/${auditId}`} className="underline underline-offset-[3px]">
      How it ended
    </Link>
  </p>
);

const ENDED = {
  interrupted: 'The run was stopped before the first page was audited.',
  failed: 'The run failed before the first page was audited.',
  other: 'The run ended without a page it could audit.',
} as const;

export function NothingAudited({ detail, actions, resume, children }: { detail: AuditDetail; /** Export and the menu of the report */ actions?: ReactNode; /** The button that goes on with the run, when it can */ resume?: ReactNode; children?: ReactNode }) {
  const { audit, result } = detail;
  // The usual one of an interrupted run speaks of the scores of its pages
  const warnings = (result.warnings ?? []).filter((warning) => !/\bafter 0 pages\b/.test(warning));
  const run = result.run ? result : { ...result, ...(audit.run && { run: audit.run }) };
  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6 pb-10">
      <AuditBar auditId={audit.auditId} domain={audit.domain} current="report">
        {actions}
        <Link to={rerunHref(audit.startUrl, run, false, audit.auditId)} className="btn btn-primary">
          Run again
        </Link>
      </AuditBar>
      {children}
      <header className="pt-1 pb-5">
        <h1 data-title={`${audit.domain} · no pages audited`} className="text-xl leading-7 font-semibold [overflow-wrap:anywhere]">
          {audit.domain}
        </h1>
        <p className="mt-1 figure text-xs text-[var(--color-text-muted)] [overflow-wrap:anywhere]">
          <UrlWords url={audit.startUrl} /> · {formatDate(audit.startedAt)} · 0 pages
        </p>
      </header>
      <section aria-labelledby="nothing-audited" className="tbl p-6">
        <h2 id="nothing-audited" className="text-base leading-6 font-semibold">No pages were audited</h2>
        <p className="mt-1 text-[13px] text-[var(--color-text-secondary)] max-w-[72ch]">
          {ENDED[audit.status === 'interrupted' || audit.status === 'failed' ? audit.status : 'other']} Nothing was measured, so there is no score and there are no fixes.
        </p>
        {warnings.length > 0 && (
          <ul className="mt-2 text-[13px] text-[var(--color-text-secondary)] max-w-[72ch] space-y-1 [overflow-wrap:anywhere]">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
        {resume}
      </section>
      <div className="pt-10 empty:hidden">
        <SiteSection result={result} />
      </div>
    </div>
  );
}
