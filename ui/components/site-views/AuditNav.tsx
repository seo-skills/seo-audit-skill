/**
 * How a screen that draws its own heading joins the audit's menu: it says
 * whose audit it is, and what stands at the right of its heading. A new screen
 * uses `AuditScreen`, or `useAuditMenu` with `AuditHead`.
 */

import type { ReactNode } from 'react';
import type { AuditView } from '../shell/AuditMenu.js';
import { useAuditMenu } from '../shell/AuditShell.js';

export type { AuditView };

export function AuditBar({ auditId, domain, current, crawl, children }: { auditId: string; /** Undefined while it is read */ domain: string | undefined; current: AuditView | null; /** The audit read more than one page */ crawl?: boolean; children?: ReactNode }) {
  useAuditMenu({ auditId, domain, current, crawl });
  return children ? <div className="audit-actions">{children}</div> : null;
}
