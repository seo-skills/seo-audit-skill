/**
 * The head of a report, whatever became of its audit: "Report", the facts of
 * the audit in one line, and what can be done with it at the right. The site's
 * name and Compare are in the menu beside it; the tab still has the name.
 *
 *   <ReportHead title={`${domain} · 82`} facts={<>…</>} actions={<>…</>}>{how it ended}</ReportHead>
 */

import type { ReactNode } from 'react';
import { openRow } from './charts/index.js';
import './report.css';

export function ReportHead({ title, facts, actions, children }: { /** For the browser's tab */ title: string; facts: ReactNode; actions: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start gap-x-6 gap-y-3 pb-4 border-b border-[var(--color-border)]">
      <div className="min-w-0 flex-[1_1_320px]">
        <h1 data-title={title} className="text-xl leading-7 font-semibold tracking-[-0.01em]">
          Report
        </h1>
        <p className="mt-0.5 figure text-xs text-[var(--color-text-muted)] [overflow-wrap:anywhere]">{facts}</p>
        {children}
      </div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </header>
  );
}

/** Leads to a closed row further down, and opens it. Not a plain link, for the reason `JumpLink` gives. */
export function RowLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a
      href={`#${to}`}
      className="report-hit report-link"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        openRow(to);
      }}
    >
      {children}
    </a>
  );
}
