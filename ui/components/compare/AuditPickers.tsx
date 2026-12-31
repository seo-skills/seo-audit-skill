/** Picks the two audits a comparison is of: any two stored audits of the site. */

import { useNavigate } from 'react-router-dom';
import { getReads } from '../../lib/api-client.js';
import { useAsync } from '../../lib/hooks.js';
import { formatDate } from '../../lib/format.js';
import { Menu } from '../Menu.js';
import type { AuditSummaryDto } from '../../../electron/shared/ipc-types.js';
import { nothingAudited } from '../NothingAudited.js';
import { count } from './words.js';

const itemOf = (audit: AuditSummaryDto, all: AuditSummaryDto[] | null) => ({
  id: audit.auditId,
  label: formatDate(audit.startedAt, all?.map((one) => one.startedAt)),
  hint: `${nothingAudited(audit) ? '' : `${audit.overallScore} · `}${count(audit.pagesAudited)} ${audit.pagesAudited === 1 ? 'page' : 'pages'}${audit.status === 'interrupted' ? ' · interrupted' : ''}`,
});

/** The site's other audits, for one with none of its kind before it; nothing when it is the only one */
export function PickEarlier({ auditId }: { auditId: string }) {
  const navigate = useNavigate();
  const audits = useAsync(async () => {
    const own = (await getReads().getAuditDetail(auditId))?.audit.domain;
    return own === undefined ? [] : (await getReads().listAudits({ domain: own, limit: 200 })).filter((audit) => audit.auditId !== auditId);
  }, [auditId]);
  if (!audits.data?.length) return null;
  return (
    <Menu
      label="Compare with another audit"
      align="left"
      button={<span>Compare with another audit</span>}
      items={audits.data.map((audit) => ({ ...itemOf(audit, audits.data), onSelect: () => navigate(`/compare/${auditId}/${audit.auditId}`, { replace: true }) }))}
    />
  );
}

export function AuditPickers({ current, previous }: { current: AuditSummaryDto; previous: AuditSummaryDto }) {
  const navigate = useNavigate();
  const audits = useAsync(() => getReads().listAudits({ domain: current.domain, status: 'all', limit: 200 }), [current.domain]);
  // Another pair is the same screen shown differently: Back still leads to the audit it was opened from
  const go = (after: string, before: string) => navigate(`/compare/${after}/${before}`, { replace: true });

  const picker = (side: 'Before' | 'After', chosen: AuditSummaryDto, other: AuditSummaryDto, pick: (id: string) => void) => (
    <Menu
      label={`${side} ${formatDate(chosen.startedAt, [other.startedAt])}`}
      align="left"
      button={
        <>
          <span className="text-[var(--color-text-muted)]">{side}</span>{' '}
          <span>{formatDate(chosen.startedAt, [other.startedAt])}</span>
          <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
            <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </>
      }
      items={(audits.data ?? [chosen]).filter((audit) => audit.status !== 'running').map((audit) => ({
        ...itemOf(audit, audits.data),
        checked: audit.auditId === chosen.auditId,
        disabled: audit.auditId === other.auditId,
        onSelect: () => pick(audit.auditId),
      }))}
    />
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      {picker('Before', previous, current, (id) => go(current.auditId, id))}
      <span aria-hidden="true" className="text-[var(--color-text-muted)]">→</span>
      {picker('After', current, previous, (id) => go(id, previous.auditId))}
    </div>
  );
}
