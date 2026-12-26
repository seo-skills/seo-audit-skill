/** What the views of an audit share: the bar with the other views, the heading, and the audit's checks to choose from */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { getReads } from '../../lib/api-client.js';
import { useAsync, type AsyncState } from '../../lib/hooks.js';
import { formatDate } from '../../lib/format.js';
import type { HistoryAudit, RuleHistoryDto } from '../../../electron/shared/ipc-types.js';
import { PageError, readFailure } from '../PageError.js';
import { AuditNav, type AuditView } from './AuditNav.js';

/** A check as this audit ran it */
export interface AuditCheck {
  ruleId: string;
  ruleName: string;
  categoryId: string;
  advisory: boolean;
  fail: number;
  warn: number;
  /** Pages it took a reading on */
  checked: number;
}

export interface AuditHead {
  domain: string;
  audit: HistoryAudit;
  checks: AuditCheck[];
}

export function headOf(history: RuleHistoryDto): AuditHead {
  return {
    domain: history.domain,
    audit: history.audits.at(-1)!,
    checks: history.rules.map(({ ruleId, ruleName, categoryId, advisory, ...rule }) => ({
      ruleId, ruleName, categoryId, advisory,
      fail: rule.fail.at(-1) ?? 0, warn: rule.warn.at(-1) ?? 0, checked: rule.checked.at(-1) ?? 0,
    })),
  };
}

/** The audit and its checks, without the report: a history of one audit has both */
export const useAuditHead = (auditId: string): AsyncState<AuditHead | null> =>
  useAsync(async () => {
    const history = await getReads().getRuleHistory({ auditId, limit: 1 });
    return history && headOf(history);
  }, [auditId]);

export function AuditScreen({
  auditId,
  view,
  title,
  head,
  action,
  children,
}: {
  auditId: string;
  view: AuditView;
  title: string;
  head: AsyncState<AuditHead | null>;
  /** At the right of the heading */
  action?: ReactNode;
  children: ReactNode;
}) {
  const failure = readFailure(head) ?? (!head.loading && !head.data ? 'not-found' : null);
  if (failure) {
    return (
      <PageError
        kind={failure}
        {...(failure === 'read-failed' && { title: 'The audit could not be read', message: head.error! })}
        onRetry={head.reload}
      />
    );
  }
  const { audit, domain } = head.data ?? {};
  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6 pb-10">
      <div className="flex flex-wrap items-center gap-2 py-4">
        <Link to={domain ? `/?domain=${encodeURIComponent(domain)}` : '/'} className="text-[13px] text-[var(--color-text-muted)] hover:text-[var(--color-text)] mr-auto">
          ← {domain && `${domain} `}history
        </Link>
        <AuditNav auditId={auditId} current={view} crawl={audit?.crawl ?? true} />
      </div>
      <header className="flex flex-wrap items-end gap-x-4 gap-y-3 pt-1 pb-5">
        <div className="mr-auto min-w-0">
          <h1 data-title={domain ? `${title} · ${domain}` : title} className="text-xl leading-7 font-semibold">
            {title}
          </h1>
          <p className="mt-1 min-h-4 figure text-xs text-[var(--color-text-muted)] [overflow-wrap:anywhere]">
            {audit && `${domain} · ${formatDate(audit.startedAt)} · ${audit.pages.toLocaleString('en-US')} ${audit.pages === 1 ? 'page' : 'pages'}`}
          </p>
        </div>
        {action}
      </header>
      {children}
    </div>
  );
}

/** What the API says about an audit whose answer is not the whole one */
export function Notice({ children }: { children: ReactNode }) {
  return <p className="mb-4 text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">{children}</p>;
}

/** A read that failed inside a view that stays */
export function ReadProblem({ children, action, onAction }: { children: ReactNode; action: string; onAction: () => void }) {
  return (
    <p role="alert" className="tbl p-4 text-[13px]" style={{ color: 'var(--color-fail)' }}>
      {children}{' '}
      <button type="button" className="underline underline-offset-[3px]" onClick={onAction}>
        {action}
      </button>
    </p>
  );
}
