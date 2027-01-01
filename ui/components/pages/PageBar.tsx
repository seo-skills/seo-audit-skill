/** The page list's bar: the audit's own numbers, read once the list is on the screen */

import { getReads } from '../../lib/api-client.js';
import { useAsync } from '../../lib/hooks.js';
import { PAGE_BARS, filteredBy, pageBarOf, pageBarParts, type PageBar as Bar } from '../../lib/page-bars.js';
import { comparedOf, unlikeHint } from '../../lib/site-reports.js';
import { rowUnit } from '../../lib/url-counts.js';
import type { useAddress } from '../../lib/useAddress.js';
import { ListBar } from '../site-views/ListBar.js';

const LABELS: Record<Bar, string> = { status: 'Pages by status', search: 'Pages by whether a search can show them', depth: 'Pages by clicks from the start page' };

export function PageBar({ auditId, address: [params, setParams], ready }: { auditId: string; address: ReturnType<typeof useAddress>; /** The list came: its rows do not wait for these numbers */ ready: boolean }) {
  const read = useAsync(async () => (ready ? getReads().getSiteReports(auditId, { sections: ['pages', 'indexability'] }) : undefined), [auditId, ready]);
  const bar = pageBarOf(params);
  const parts = read.data ? (pageBarParts(read.data, bar, (filters) => filteredBy(params, filters)) ?? []) : undefined;
  return (
    <ListBar
      label={LABELS[bar]}
      unit={rowUnit(read.data?.urls)}
      parts={parts}
      hint={read.data && parts?.some(({ change }) => change) ? unlikeHint(comparedOf(read.data)) : undefined}
      by={{
        label: 'Draw the bar by',
        value: bar,
        options: Object.entries(PAGE_BARS).map(([value, label]) => ({ value: value as Bar, label })),
        onChange: (next) => setParams({ bar: next === 'status' ? null : next }),
      }}
    >
      {read.error && !read.loading ? (
        <p className="text-[13px] text-[var(--color-text-secondary)]">
          The numbers for the bar could not be read.{' '}
          <button type="button" className="underline underline-offset-[3px]" onClick={read.reload}>
            Try again
          </button>
        </p>
      ) : undefined}
    </ListBar>
  );
}
