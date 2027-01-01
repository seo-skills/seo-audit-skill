/**
 * Home: what happened to my sites.
 *
 * One ledger of audits, with a Site menu in its header: picking a site
 * narrows the list and opens that site's trend. Beside it the same history by
 * site: one row for each, with its last score and its trend. The menu replaced a wall of
 * site cards above the table, which pushed the audits down and gave every site
 * the same weight however often it was audited. There is no separate
 * "history" screen — history is the home screen.
 */

import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getHost, getReads } from '../lib/api-client.js';
import { useAsync, usePolling, useRefreshOnFocus } from '../lib/hooks.js';
import { useEntryState } from '../lib/useEntryState.js';
import { useAuditStore } from '../stores/audit-store.js';
import { Menu } from '../components/Menu.js';
import { TrendChart } from '../components/TrendChart.js';
import { AuditList } from '../components/AuditList.js';
import { SiteList } from '../components/SiteList.js';
import { Segmented } from '../components/Segmented.js';
import { nothingAudited } from '../components/NothingAudited.js';
import { UpdateLine } from '../components/UpdateLine.js';
import { PageError } from '../components/PageError.js';
import type { DomainSummary } from '../../electron/shared/ipc-types.js';
import emptyArtLight from '../assets/audit-history-empty-light.webp';
import emptyArtDark from '../assets/audit-history-empty-dark.webp';

/** Audits shown at first, and added by each "Show older" */
const PER_STEP = 50;
/** The most one read of the list may ask for */
const MAX_READ = 200;
/** How often the list is read again while an audit in it is still running */
const RUNNING_REFRESH_MS = 3000;

export function HomePage() {
  const [params, setParams] = useSearchParams();
  const domain = params.get('domain');
  // A site that is picked is a list of its audits
  const view = params.get('view') === 'sites' && !domain ? 'sites' : 'audits';
  const reads = getReads();
  const [reloadNonce, setReloadNonce] = useState(0);

  const domains = useAsync(() => reads.listDomains(), [reloadNonce]);
  // How far down the list the reader went is part of the place Back returns to
  const [shown, setShown] = useEntryState(`audits-shown ${domain ?? ''}`, PER_STEP);
  const audits = useAsync(async () => {
    const of = domain ? { domain } : {};
    const parts = await Promise.all(
      Array.from({ length: Math.ceil(shown / MAX_READ) }, (_, i) =>
        reads.listAudits({ ...of, status: 'all', limit: Math.min(MAX_READ, shown - i * MAX_READ), offset: i * MAX_READ })
      )
    );
    return { domain, rows: parts.flat(), total: await reads.countAudits(domain ?? undefined) };
  }, [domain, reloadNonce, shown]);
  const trend = useAsync(
    () => (domain ? reads.getScoreTrend({ domain, limit: 20 }) : Promise.resolve([])),
    [domain, reloadNonce]
  );

  // An audit finished by a CLI run in another terminal should appear when the
  // user comes back to this window.
  const refresh = useCallback(() => setReloadNonce((n) => n + 1), []);
  useRefreshOnFocus(refresh);

  // While something runs, here or in a terminal, the list keeps up with it;
  // when this app's own run ends, its row gets its score at once
  const runStatus = useAuditStore((state) => state.run.status);
  usePolling(audits.reload, RUNNING_REFRESH_MS, runStatus === 'running' || (audits.data?.rows.some((audit) => audit.status === 'running') ?? false));
  useEffect(() => {
    if (runStatus !== 'running' && runStatus !== 'idle') refresh();
  }, [runStatus, refresh]);

  const selectDomain = useCallback(
    (next: string | null) => {
      setParams(next ? { domain: next } : {}, { replace: true });
    },
    [setParams]
  );

  if (domains.serverGone || audits.serverGone) {
    return <PageError kind="server-gone" onRetry={refresh} />;
  }

  // A restarted server mints a new token; this tab still holds the old cookie.
  // Retrying the same fetch can never succeed — only a reload picks the new one
  // up, because the cookie is set on the document response.
  if (domains.stale || audits.stale) {
    return <PageError kind="stale-session" />;
  }

  // A failed read is not an empty database. Without this branch the page told a
  // user whose read had failed that they had no audits yet and invited them to
  // run their first one — while the audits they already had sat unread.
  if (audits.error && audits.data?.domain !== domain) {
    return <PageError kind="read-failed" message={`The audits are still stored; reading them failed (${audits.error}). Retrying often works. If it does not, another process may be holding the database.`} onRetry={refresh} />;
  }

  // Another site's rows are not shown under this one's name while it loads
  const list = audits.data?.domain === domain ? audits.data : null;
  const rows = list?.rows ?? [];
  const total = list?.total ?? 0;
  const hasAudits = rows.length > 0 || (domains.data?.length ?? 0) > 0;

  // Filtering to a domain with no audits is not the same as having none at all,
  // and telling someone to run their first audit when they have twelve of
  // another site reads as if the dashboard lost them.
  const filteredEmpty = Boolean(domain) && !audits.loading && rows.length === 0;

  const sites = domains.data ?? [];

  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 py-6 md:px-6 space-y-6">
      {/* The header has no room for it here */}
      <UpdateLine className="lg:hidden" />
      {/* The chart owns the threshold. Duplicating it here hid the section
          entirely below three points, so the message explaining why there is
          no trend yet could never be seen. */}
      {domain && (trend.data?.length ?? 0) > 0 && (
        <section
          className="p-5 rounded-xl border"
          style={{ borderColor: 'var(--color-border)', backgroundColor: 'var(--color-bg-elevated)' }}
          aria-labelledby="trend-heading"
        >
          <h2 id="trend-heading" className="text-base font-semibold mb-2" style={{ color: 'var(--color-text)' }}>
            {domain}
          </h2>
          <TrendChart points={trend.data ?? []} />
        </section>
      )}

      <section aria-labelledby="audits-heading">
        {/* As high as with the controls, which come with the list: two rows on a phone */}
        <div className="flex flex-wrap content-start items-center gap-x-4 gap-y-2 max-sm:min-h-[78px] mb-3">
          <h1 id="audits-heading" className="py-[5px] text-xl leading-7 font-semibold tracking-[-0.01em] mr-auto [overflow-wrap:anywhere]" style={{ color: 'var(--color-text)' }}>
            {domain ? `Audits of ${domain}` : 'History'}
          </h1>
          {view === 'audits' && rows.length > 0 && rows.length < total && (
            <span className="figure text-xs text-[var(--color-text-muted)]">
              {rows.length.toLocaleString('en-US')} of {total.toLocaleString('en-US')} audits
            </span>
          )}
          {sites.length > 0 && (
            <Segmented
              label="History by"
              value={view}
              options={[
                { value: 'audits', label: list ? `Audits ${total.toLocaleString('en-US')}` : 'Audits' },
                { value: 'sites', label: `Sites ${sites.length.toLocaleString('en-US')}` },
              ]}
              onChange={(next) => next !== view && setParams(next === 'sites' ? { view: 'sites' } : {}, { replace: true })}
            />
          )}
          {sites.length > 1 && (
            <Menu
              label={`Site ${domain ?? 'All sites'}`}
              filter={sites.length > 10 ? 'Find a site' : undefined}
              button={
                <>
                  <span className="text-[var(--color-text-muted)]">Site</span>{' '}
                  <span>{domain ?? 'All sites'}</span>
                  <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
                    <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
                  </svg>
                </>
              }
              items={[
                { label: 'All sites', hint: `${sites.length}`, checked: domain === null, onSelect: () => selectDomain(null) },
                ...sites.map((site) => ({
                  label: site.domain,
                  hint: siteMenuHint(site),
                  checked: domain === site.domain,
                  onSelect: () => selectDomain(site.domain),
                })),
              ]}
            />
          )}
        </div>

        {filteredEmpty ? (
          <NoAuditsForDomain domain={domain!} onClear={() => selectDomain(null)} />
        ) : !audits.loading && !hasAudits ? (
          <EmptyHistory />
        ) : view === 'sites' && sites.length > 0 ? (
          <SiteList sites={sites} />
        ) : (
          <>
            <AuditList audits={rows} loading={audits.loading && !list} linkTo={(auditId) => `/audits/${auditId}`} />
            {rows.length < total && (
              <button type="button" className="btn mt-3" disabled={audits.loading} onClick={() => setShown(shown + PER_STEP)}>
                Show {Math.min(PER_STEP, total - rows.length)} older
              </button>
            )}
          </>
        )}
      </section>
    </div>
  );
}

/**
 * A site's hint in the Site menu: its latest score and how it moved since the
 * audit before. Across a change of scoring model, or of how much was read, the move is not the site's
 * alone, and the menu has no colour to say so, so it says what changed
 * in place of ▲ or ▼. The versions are left to the trend the site opens:
 * "scoring model not recorded → 4" left a domain three letters wide.
 */
export function siteMenuHint(
  site: Pick<DomainSummary, 'latest' | 'scoreDelta' | 'scoringModelChanged'>
): string {
  if (nothingAudited(site.latest)) return 'no pages audited';
  const score = String(site.latest.overallScore);
  if (site.scoringModelChanged) return `${score} · scoring model changed`;
  if (!site.scoreDelta) return score;
  if (site.latest.coverageDiffers) return `${score} · read far more or fewer pages`;
  return `${score} ${site.scoreDelta > 0 ? '▲' : '▼'}${Math.abs(site.scoreDelta)}`;
}

/**
 * What the dashboard says before anything has been audited.
 *
 * The art is the house image style's section-background variant: the agent
 * scanning a site, with the history it will leave below it, all in the left
 * third. Its ground is the page colour in each theme and its edges fade out
 * (`.art-fade`), so it sits on the page without a frame, and the copy takes the
 * empty grid on the right. On a narrow
 * window the copy moves below the picture instead of covering the agent.
 */
function EmptyHistory() {
  return (
    <div className="relative">
      <img
        src={emptyArtLight}
        alt=""
        loading="lazy"
        width={1600}
        height={900}
        className="art-light art-fade block w-full h-auto"
      />
      <img
        src={emptyArtDark}
        alt=""
        loading="lazy"
        width={1600}
        height={900}
        className="art-dark art-fade block w-full h-auto"
      />
      <div className="md:absolute md:inset-y-0 md:left-[38%] md:right-6 flex flex-col justify-center py-6 md:py-0">
        <p className="text-xl font-semibold mb-1" style={{ color: 'var(--color-text)' }}>
          No audits yet
        </p>
        <p className="text-sm mb-4" style={{ color: 'var(--color-text-secondary)' }}>
          Every audit you run is stored here automatically.
        </p>
        <Link to="/run" className="btn btn-primary self-start">
          Run your first audit
        </Link>
        {/* The desktop app does not come with the CLI */}
        {getHost() === 'web' && (
          <>
            <p className="text-xs mt-4 mb-2" style={{ color: 'var(--color-text-muted)' }}>
              Or from the terminal, then come back to this page:
            </p>
            <code
              className="self-start figure text-xs px-3 py-2 rounded-[4px]"
              style={{ backgroundColor: 'var(--color-bg-hover)', color: 'var(--color-text)' }}
            >
              seomator audit https://example.com
            </code>
          </>
        )}
      </div>
    </div>
  );
}

/** The filter matched nothing — which is not the same as having no history */
function NoAuditsForDomain({ domain, onClear }: { domain: string; onClear: () => void }) {
  return (
    <div
      className="rounded-xl border border-dashed p-10 text-center"
      style={{ borderColor: 'var(--color-border)' }}
    >
      <p className="text-base font-medium mb-1" style={{ color: 'var(--color-text)' }}>
        No audits of {domain}
      </p>
      <p className="text-sm mb-4" style={{ color: 'var(--color-text-secondary)' }}>
        Your other sites are still here.
      </p>
      <button
        type="button"
        onClick={onClear}
        className="px-3 py-1.5 text-sm rounded-md font-medium border"
        style={{ borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
      >
        Show all sites
      </button>
    </div>
  );
}
