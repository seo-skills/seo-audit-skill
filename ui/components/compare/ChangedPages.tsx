/**
 * The pages that changed: one row each, filtered by kind of change, by rule and
 * by URL. The filters live in the address, so coming back from a page keeps them.
 */

import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getReads } from '../../lib/api-client.js';
import { useAsync } from '../../lib/hooks.js';
import { CHANGE_KINDS, isChangeKind, type ChangeKind, type PageChange } from '../../../src/storage/audits-db/crawl-diff-model.js';
import type { CrawlChanges } from '../../../electron/shared/ipc-types.js';
import { FactValue, Section, count, kindLabel, metricValue, pagePlace, pageViewHref } from './words.js';

const PER_PAGE = 50;

export function ChangedPages({ changes }: { changes: CrawlChanges }) {
  const { currentAuditId, previousAuditId, pages } = changes;
  const [params, setParams] = useSearchParams();
  const kinds = (params.get('kind') ?? '').split(',').filter(isChangeKind);
  const rule = params.get('rule') ?? '';
  const search = params.get('q') ?? '';
  const all = params.get('all') === '1';
  const offset = Math.max(0, Number.parseInt(params.get('from') ?? '0', 10) || 0);

  /** Change some filters; any change but a move through the list starts it over */
  const set = (next: Record<string, string | null>) =>
    setParams(
      (old) => {
        const updated = new URLSearchParams(old);
        for (const [key, value] of Object.entries({ from: null, ...next })) {
          if (value) updated.set(key, value);
          else updated.delete(key);
        }
        return updated;
      },
      { replace: true, preventScrollReset: true }
    );

  const [text, setText] = useState(search);
  useEffect(() => setText(search), [search]);
  useEffect(() => {
    if (text === search) return;
    const timer = setTimeout(() => set({ q: text }), 250);
    return () => clearTimeout(timer);
  });

  const listed = useAsync(
    () =>
      getReads().comparePages(currentAuditId, previousAuditId, {
        ...(kinds.length > 0 && { kinds }),
        ...(rule && { ruleId: rule }),
        ...(search && { search }),
        unchanged: all,
        limit: PER_PAGE,
        offset,
      }),
    [currentAuditId, previousAuditId, kinds.join(), rule, search, all, offset]
  );
  const total = listed.data?.total ?? 0;
  const rows = listed.data?.pages ?? [];
  const toggle = (kind: ChangeKind) =>
    set({ kind: (kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind]).join(',') });

  return (
    <Section
      title="Pages that changed"
      note={`${count(pages.changed)} ${pages.changed === 1 ? 'URL' : 'URLs'} changed. ${count(pages.both)} are in both audits: ${count(pages.before)} before, ${count(pages.after)} after.`}
    >
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="segmented" role="group" aria-label="Which pages">
          {[false, true].map((value) => (
            <button
              key={String(value)}
              type="button"
              aria-pressed={all === value}
              onClick={() => set({ all: value ? '1' : null })}
              className={`segment ${all === value ? 'segment-active' : ''}`}
            >
              {value ? 'All pages' : 'Only changed'}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Filter by URL"
          aria-label="Filter pages by URL"
          className="h-9 w-64 max-w-full px-3 rounded-[4px] border border-[var(--color-border-strong)] bg-[var(--color-bg-elevated)] font-mono text-[13px] focus:outline-none focus:border-[var(--color-text)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-text)_12%,transparent)] placeholder:text-[var(--color-text-muted)]"
        />
        {rule && (
          <button type="button" className="btn" onClick={() => set({ rule: null })} aria-label={`Stop filtering by ${rule}`}>
            <span className="text-[var(--color-text-muted)]">Issue</span>
            <span className="font-mono">{rule}</span>
            <span aria-hidden="true">×</span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5 mb-4" role="group" aria-label="Kind of change">
        {CHANGE_KINDS.filter(({ kind }) => pages.kinds[kind] > 0 || kinds.includes(kind)).map(({ kind, label, hint }) => {
          const on = kinds.includes(kind);
          return (
            <button
              key={kind}
              type="button"
              title={hint}
              aria-pressed={on}
              onClick={() => toggle(kind)}
              className="btn"
              style={on ? { backgroundColor: 'var(--color-accent)', borderColor: 'var(--color-accent)', color: 'var(--color-on-accent)' } : undefined}
            >
              {label}
              <span className="figure opacity-70">{count(pages.kinds[kind])}</span>
            </button>
          );
        })}
      </div>

      {listed.error ? (
        <p role="alert" className="text-[13px]" style={{ color: 'var(--color-fail)' }}>
          The pages could not be read: {listed.error}{' '}
          <button type="button" className="underline underline-offset-[3px]" onClick={listed.reload}>
            Try again
          </button>
        </p>
      ) : rows.length === 0 ? (
        <p className="text-[13px] text-[var(--color-text-muted)]">
          {listed.loading ? 'Reading the pages…' : kinds.length > 0 || rule || search ? 'No page matches these filters.' : 'No page changed between these two audits.'}
        </p>
      ) : (
        <div className="overflow-x-auto" aria-busy={listed.loading}>
          <table className="tbl text-[13px] min-w-[720px]">
            <thead>
              <tr>
                <th scope="col" className="w-[36%]">Page</th>
                <th scope="col">What changed</th>
                <th scope="col" className="num">Appeared</th>
                <th scope="col" className="num">Resolved</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((page) => (
                <PageRow key={page.url} page={page} href={pageViewHref(currentAuditId, previousAuditId, page.url)} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > PER_PAGE && (
        <div className="flex items-center gap-2 mt-3 text-[13px]">
          <span className="figure text-[var(--color-text-muted)] mr-auto">
            {count(offset + 1)}–{count(offset + rows.length)} of {count(total)}
          </span>
          <button type="button" className="btn" disabled={offset === 0} onClick={() => set({ from: String(Math.max(0, offset - PER_PAGE)) })}>
            Previous
          </button>
          <button type="button" className="btn" disabled={offset + rows.length >= total} onClick={() => set({ from: String(offset + PER_PAGE) })}>
            Next
          </button>
        </div>
      )}
    </Section>
  );
}

/** One changed page. Its issues are counted here and named on its own view. */
export function PageRow({ page, href }: { page: PageChange; href: string }) {
  const place = pagePlace(page);
  const of = (...changes: string[]) => page.issues.filter((issue) => changes.includes(issue.change)).length;
  const appeared = of('appeared');
  const resolved = of('resolved');
  const edited = page.kinds.includes('content') && !page.facts.some((fact) => fact.fact === 'words');
  const nothing = !place && page.facts.length === 0 && page.metrics.length === 0 && !edited;
  return (
    <tr className="row-link hover:bg-[var(--color-bg-hover)]">
      <td className="[overflow-wrap:anywhere]">
        <Link to={href} className="row-link-target font-mono underline-offset-[3px] hover:underline">
          {page.url}
        </Link>
      </td>
      <td className="[overflow-wrap:anywhere]">
        <ul className="space-y-1">
          {place && (
            <li style={place.broke ? { color: 'var(--color-fail)' } : { color: 'var(--color-text-secondary)' }}>
              {place.text}
              {page.presence === 'new' && page.statusAfter !== null && <span className="figure"> · {page.statusAfter}</span>}
            </li>
          )}
          {page.facts.map((fact) => (
            <li key={fact.fact}>
              <span className="text-[var(--color-text-muted)]">{fact.label}: </span>
              <FactValue fact={fact} side="before" /> → <FactValue fact={fact} side="after" />
            </li>
          ))}
          {edited && <li>Main content edited</li>}
          {page.metrics.map((metric) => (
            <li key={metric.metric}>
              <span className="text-[var(--color-text-muted)]">{metric.label}: </span>
              <span className="figure">
                {metricValue(metric.before, metric.unit)} → {metricValue(metric.after, metric.unit)}
              </span>
            </li>
          ))}
          {nothing && (
            <li className="text-[var(--color-text-muted)]">
              {page.kinds.length === 0 ? 'Nothing' : `Only its issues: ${page.kinds.map((kind) => kindLabel(kind).toLowerCase()).join(', ')}`}
            </li>
          )}
        </ul>
      </td>
      <Figure value={appeared} color="var(--color-fail)" />
      <Figure value={resolved} color="var(--color-pass)" />
    </tr>
  );
}

export function Figure({ value, color }: { value: number; color?: string }) {
  return (
    <td className="num figure" style={{ color: value === 0 ? 'var(--color-text-muted)' : color }}>
      {value === 0 ? '–' : count(value)}
    </td>
  );
}
