/**
 * The head of a screen: what it is, of which audit, and what can be done here.
 *
 *   <AuditHead title="All pages" domain="shop.test" facts="Dec 31, 2026, 09:33 AM · 1,148 pages" action={<ExportCsv … />} />
 */

import type { ReactNode } from 'react';

export function AuditHead({ title, domain, facts, action, children }: { title: string; /** Undefined while it is read */ domain?: string; facts?: ReactNode; /** At the right of the title */ action?: ReactNode; /** Under the facts: how the audit ended, how to go on with it */ children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start gap-x-4 gap-y-3 pb-5">
      {/* On a phone the action has a line of its own, and the facts two, before they are read as after */}
      <div className="mr-auto min-w-0 max-sm:w-full">
        <h1 data-title={domain ? `${title} · ${domain}` : title} className="text-xl leading-7 font-semibold tracking-[-0.01em]">
          {title}
        </h1>
        <p className="mt-0.5 min-h-4 max-sm:min-h-8 figure text-xs text-[var(--color-text-muted)] [overflow-wrap:anywhere]">{facts && <>{domain} · {facts}</>}</p>
        {children}
      </div>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </header>
  );
}
