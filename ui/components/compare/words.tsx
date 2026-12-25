/** How the compare screens write a page's facts and numbers. */

import type { ReactNode } from 'react';
import type { MetricUnit } from '../../../src/page-metrics.js';
import {
  CHANGE_KINDS,
  type ChangeKind,
  type FactChange,
  type Presence,
} from '../../../src/storage/audits-db/crawl-diff-model.js';

export const kindLabel = (kind: ChangeKind): string => CHANGE_KINDS.find((k) => k.kind === kind)!.label;

export const count = (value: number): string => value.toLocaleString('en-US');

const UNITS: Partial<Record<MetricUnit, string>> = { ms: ' ms', seconds: ' s', days: ' days', px: ' px', percent: '%' };

export function metricValue(value: number | null, unit: MetricUnit): string {
  if (value === null) return 'not measured';
  if (unit === 'bytes' && Math.abs(value) >= 1024) return `${(value / 1024).toLocaleString('en-US', { maximumFractionDigits: 1 })} KB`;
  return `${value.toLocaleString('en-US', { maximumFractionDigits: 3 })}${unit === 'bytes' ? ' B' : UNITS[unit] ?? ''}`;
}

/** One side of a fact: the page has none, or its value and the reason for it */
export function FactValue({ fact, side }: { fact: FactChange; side: 'before' | 'after' }) {
  const value = fact[side];
  const reason = side === 'before' ? fact.beforeReason : fact.afterReason;
  return (
    <>
      {value === null ? (
        <span className="text-[var(--color-text-muted)]">none</span>
      ) : (
        <span className={typeof value === 'number' ? 'figure' : undefined}>{typeof value === 'number' && fact.fact === 'words' ? count(value) : value}</span>
      )}
      {reason && <span className="text-[var(--color-text-muted)]"> ({reason})</span>}
    </>
  );
}

/** What became of the page itself, when it is not simply in both crawls. Only a page that broke is a failure. */
export function pagePlace(page: { presence: Presence; kinds: readonly ChangeKind[] }): { text: string; broke: boolean } | null {
  if (page.presence === 'new') return { text: 'New URL', broke: false };
  if (page.presence === 'not-requested') return { text: 'Not crawled this time', broke: false };
  if (page.kinds.includes('gone')) return { text: 'No longer a page', broke: true };
  if (page.kinds.includes('not-seen')) return { text: 'No answer this time', broke: false };
  return null;
}

/** The address of one page's view in a comparison */
export const pageViewHref = (auditId: string, previousAuditId: string, url: string): string =>
  `/compare/${auditId}/${previousAuditId}/page?url=${encodeURIComponent(url)}`;

export function Section({ title, note, children }: { title: ReactNode; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-[var(--color-border)] pt-6 mt-10">
      <h2 className="text-xl leading-7 font-semibold tracking-[-0.01em]">{title}</h2>
      {note && <p className="mt-1 text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}
