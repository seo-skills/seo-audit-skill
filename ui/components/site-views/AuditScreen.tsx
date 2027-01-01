/** What the views of an audit share: a place in its menu, the heading, and the audit's checks to choose from */

import type { ReactNode } from 'react';
import { getReads } from '../../lib/api-client.js';
import { useAsync, type AsyncState } from '../../lib/hooks.js';
import { formatDate } from '../../lib/format.js';
import type { HistoryAudit, RuleHistoryDto } from '../../../electron/shared/ipc-types.js';
import { NoPages, nothingAudited } from '../NothingAudited.js';
import { PageError, readFailure } from '../PageError.js';
import { AuditHead as ScreenHead } from '../shell/AuditHead.js';
import type { AuditView } from '../shell/AuditMenu.js';
import { useAuditMenu } from '../shell/AuditShell.js';

/** The heading of a view: what it is, of which audit, and its export */
export { ScreenHead };

/** A check as this audit ran it */
export interface AuditCheck {
  ruleId: string;
  ruleName: string;
  /** What it is called as an issue */
  issueName?: string;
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
    checks: history.rules.map(({ ruleId, ruleName, issueName, categoryId, advisory, ...rule }) => ({
      ruleId, ruleName, issueName, categoryId, advisory,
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
  wide = false,
  children,
}: {
  auditId: string;
  view: AuditView;
  title: string;
  head: AsyncState<AuditHead | null>;
  /** At the right of the heading */
  action?: ReactNode;
  /** A table of many columns: as wide as the window */
  wide?: boolean;
  children: ReactNode;
}) {
  const { audit, domain } = head.data ?? {};
  useAuditMenu({ auditId, domain, current: view, crawl: audit?.crawl });
  const failure = readFailure(head) ?? (!head.loading && !head.data ? 'not-found' : null);
  if (failure) {
    return (
      <PageError
        kind={failure}
        {...(failure === 'read-failed' && { title: 'The audit could not be read', message: head.error! })}
        onRetry={failure === 'not-found' ? undefined : head.reload}
      />
    );
  }
  // The history of the site's checks goes on without it
  const empty = view !== 'history' && audit !== undefined && nothingAudited({ status: audit.status, pagesAudited: audit.pages });
  return (
    <div className={`audit-page ${wide ? 'is-wide' : ''}`}>
      <ScreenHead title={title} domain={domain} facts={audit && `${formatDate(audit.startedAt)} · ${audit.pages.toLocaleString('en-US')} ${audit.pages === 1 ? 'page' : 'pages'}`} action={!empty && action} />
      {empty ? <NoPages auditId={auditId} /> : children}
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
