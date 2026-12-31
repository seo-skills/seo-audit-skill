/** How the compare screens write a page's facts and numbers. */

import type { ReactNode } from 'react';
import type { MetricUnit } from '../../../src/pages/page-metrics.js';
import { UrlWords } from '../UrlText.js';
import { answerNow, type AddressChange, type FactChange, type PageChange, type PageComparison } from '../../../src/storage/audits-db/crawl-diff-model.js';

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

/** The broken addresses that came and went on an issue. Only a new one is red; one that went is no fix of the issue, so it is not green */
export function Addresses({ change: { added, gone, addedUnnamed = 0, goneUnnamed = 0, unknown }, most = Infinity }: { change: AddressChange; most?: number }) {
  const list = (label: string, urls: readonly string[], color: string) =>
    urls.length > 0 && (
      <li style={{ color }}>
        {label}:{' '}
        {urls.slice(0, most).map((url, index) => (
          <span key={url} className="font-mono text-xs [overflow-wrap:anywhere]">
            {index > 0 && ', '}
            <UrlWords url={url} />
          </span>
        ))}
        {urls.length > most && ` and ${count(urls.length - most)} more`}
      </li>
    );
  const unnamed = (label: string, more: number, named: readonly string[], color: string) =>
    more > 0 && (
      <li style={{ color }}>
        {label}: at least {count(more)}
        {named.length > 0 && ' more'}, which ones is not stored
      </li>
    );
  const some = added.length + gone.length + addedUnnamed + goneUnnamed > 0;
  if (!some && !unknown) return null;
  return (
    <ul className="mt-0.5 space-y-0.5">
      {list('Broken now', added, 'var(--color-fail)')}
      {unnamed('Broken now', addedUnnamed, added, 'var(--color-fail)')}
      {list('No longer', gone, 'var(--color-text-secondary)')}
      {unnamed('No longer', goneUnnamed, gone, 'var(--color-text-secondary)')}
      {unknown && (
        <li className="text-[var(--color-text-muted)]">
          Not known of {some ? 'the others' : 'its addresses'} whether they are the same: {unknown}
        </li>
      )}
    </ul>
  );
}

/** What became of the page itself, when it is not simply in both crawls. Only an address that answers an error is a failure; one that redirects is not. */
export function pagePlace(page: PageComparison | PageChange): { text: string; broke: boolean } | null {
  if (page.presence === 'new') return { text: 'New URL', broke: false };
  if (page.presence === 'not-requested') return { text: 'Not crawled this time', broke: false };
  if (page.kinds.includes('gone')) {
    const now = answerNow(page);
    return { text: now ? `The address now ${now}` : 'No longer a page', broke: !now?.startsWith('redirects to') };
  }
  if (page.kinds.includes('not-seen')) return { text: 'No answer this time', broke: false };
  return null;
}

export function Section({ id, title, aside, note, plain = false, children }: { /** Where a jump on the page lands */ id?: string; title: ReactNode; /** Beside the title */ aside?: ReactNode; note?: ReactNode; /** Without a line over it */ plain?: boolean; children: ReactNode }) {
  return (
    <section id={id} className={plain ? 'mt-10 min-w-0' : 'border-t border-[var(--color-border)] pt-6 mt-10'}>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-xl leading-7 font-semibold tracking-[-0.01em]">{title}</h2>
        {aside && <span className="text-sm text-[var(--color-text-secondary)]">{aside}</span>}
      </div>
      {note && <p className="mt-1 text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}
