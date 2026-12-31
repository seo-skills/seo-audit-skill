/**
 * The pages that changed: one row each, filtered by kind of change, by rule and
 * by URL. The filters live in the address, so coming back from a page keeps them. It is
 * the content of the closed row "Pages that changed".
 *
 * URLs only one of the crawls asked for come after the pages that did change
 * when there are many of them: a crawl that went further has hundreds, and they
 * stood in front. They can also be left out.
 */

import { Link, useSearchParams, type LinkProps } from 'react-router-dom';
import { getReads } from '../../lib/api-client.js';
import { useAsync } from '../../lib/hooks.js';
import { CHANGE_KINDS, ISSUE_CHANGES, addressesDiffer, isChangeKind, issueChangeLabel, ownIssues, type ChangeKind, type IssueChange, type PageChange, type PageChangeQuery } from '../../../src/storage/audits-db/crawl-diff-model.js';
import type { CrawlChanges } from '../../../electron/shared/ipc-types.js';
import { Paged } from '../Pager.js';
import { SearchField } from '../SearchField.js';
import { UrlWords } from '../UrlText.js';
import { ReadProblem } from '../site-views/AuditScreen.js';
import { ExportRows } from './ExportRows.js';
import { MEASURED_MARK } from './Measured.js';
import { PAGES_OF } from './PagesBar.js';
import { Addresses, FactValue, count, metricValue, pagePlace } from './words.js';
import { usePanel, usePanelList } from '../page-panel/usePanel.js';
import { issueNameOf } from '../../lib/fixes.js';

const PER_PAGE = 50;

/** Where the list starts, for moving through it */
const LIST = 'changed-pages-list';

const PARTS = { both: 'Changed, in both audits', same: 'The same in both audits' } as const;
const isPart = (value: string | null): value is keyof typeof PARTS => value !== null && Object.hasOwn(PARTS, value);

/** The parameters of the address that are this list's: with one of them the row is open */
export const LIST_PARAMS = ['kind', 'rule', 'issue', 'html', 'q', 'all', 'from', 'urls'] as const;

/** More of them than this go to the end of the list */
const FEW = 20;

/** The kinds that say which crawl asked for a URL, not what became of the page, when they would crowd out the rest */
export function crowding(kinds: Record<ChangeKind, number>): ChangeKind[] {
  return (['new', 'not-seen'] as const).filter((kind) => kinds[kind] > FEW);
}

export function ChangedPages({ changes, pageLimits }: { changes: CrawlChanges; /** The page limits of the two crawls, when they differ */ pageLimits?: { previous: string; current: string } }) {
  const { currentAuditId, previousAuditId, pages } = changes;
  const [params, setParams] = useSearchParams();
  const kinds = (params.get('kind') ?? '').split(',').filter(isChangeKind);
  const rule = params.get('rule') ?? '';
  // What became of that check's issue; it says nothing without the check
  const issue = rule ? ISSUE_CHANGES.find(({ change }) => change === params.get('issue')) : undefined;
  // Where something differs though the HTML of the page does not
  const sameHtml = params.get('html') === 'same';
  const search = params.get('q') ?? '';
  const all = params.get('all') === '1';
  const crowd = crowding(pages.kinds);
  // Asking for a kind, a check or a URL is asking for all of it
  // One part of the pages bar, for as long as no kind or check is asked for
  const urls = params.get('urls');
  const part = kinds.length === 0 && !rule && !sameHtml && !all && isPart(urls) ? urls : null;
  const atEnd = part || all || kinds.length > 0 || rule || sameHtml || search ? [] : crowd;
  const leaveOut = atEnd.length > 0 && urls === 'changed';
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

  const query: PageChangeQuery = {
    ...(kinds.length > 0 && { kinds }),
    ...(atEnd.length > 0 && (leaveOut ? { notKinds: atEnd } : { lastKinds: atEnd })),
    ...(rule && { ruleId: rule }),
    ...(issue && { issue: issue.change }),
    ...(sameHtml && { sameHtml }),
    ...(search && { search }),
    unchanged: all,
    ...(part && PAGES_OF[part]),
  };
  const listed = useAsync(
    () =>
      getReads().comparePages(currentAuditId, previousAuditId, {
        ...query,
        limit: PER_PAGE,
        offset,
      }),
    [currentAuditId, previousAuditId, kinds.join(), rule, issue, sameHtml, part, search, all, atEnd.join(), leaveOut, offset]
  );
  const total = listed.data?.total ?? 0;
  const panel = usePanel();
  const onScreen = listed.loading ? [] : (listed.data?.pages ?? []).map((page) => page.url);
  usePanelList({
    key: `${currentAuditId} ${previousAuditId} ${JSON.stringify(query)}`,
    urls: onScreen,
    offset,
    total,
    perPage: PER_PAGE,
    // Only the ends of a slice ask for this; a page that is not on the screen has no place that is cheap to find
    place: async (url) => {
      const at = onScreen.indexOf(url);
      if (at < 0) return { total, position: null, previous: null, next: null };
      const beside = async (index: number) =>
        index < 0 || index >= total ? null : (await getReads().comparePages(currentAuditId, previousAuditId, { ...query, limit: 1, offset: index }))?.pages[0]?.url ?? null;
      return { total, position: offset + at, previous: onScreen[at - 1] ?? (await beside(offset + at - 1)), next: onScreen[at + 1] ?? (await beside(offset + at + 1)) };
    },
  });
  const rows = listed.data?.pages ?? [];
  const chosen = changes.issues.find((issue) => issue.ruleId === rule);
  const ruleName = chosen ? issueNameOf(chosen) : rule;
  const toggle = (kind: ChangeKind) =>
    // A kind is asked for among all the pages, not within a part of them
    set({ urls: part ? null : urls, kind: (kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind]).join(',') });

  return (
    <div id={LIST}>
      <p className="mb-4 text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">
        {count(pages.changed)} {pages.changed === 1 ? 'URL' : 'URLs'} changed. {count(pages.both)} are in both audits: {count(pages.before)} before, {count(pages.after)} after.
      </p>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="segmented" role="group" aria-label="Which pages">
          {[false, true].map((value) => (
            <button
              key={String(value)}
              type="button"
              aria-pressed={!part && all === value}
              onClick={() => set({ all: value ? '1' : null, urls: part ? null : urls })}
              className={`segment ${!part && all === value ? 'segment-active' : ''}`}
            >
              {value ? 'All pages' : 'Only changed'}
            </button>
          ))}
        </div>
        <SearchField value={search} onChange={(q) => set({ q })} placeholder="Find in URL" label="Find pages by URL" />
        {rule && (
          <button type="button" className="btn max-w-full" onClick={() => set({ rule: null, issue: null })} aria-label={`Issue ${ruleName}: stop filtering by it`}>
            <span className="shrink-0 text-[var(--color-text-muted)]">Issue</span>{' '}
            <span className="min-w-0 truncate max-w-[40ch]">{ruleName}</span>
            <span aria-hidden="true">×</span>
          </button>
        )}
        {issue && (
          <button type="button" className="btn max-w-full" onClick={() => set({ issue: null })} aria-label={`${issue.label}: show all pages of ${ruleName}, not only these`}>
            <span className="min-w-0 truncate max-w-[40ch]">{issue.label}</span>
            <span aria-hidden="true">×</span>
          </button>
        )}
        {sameHtml && (
          <button type="button" className="btn max-w-full" onClick={() => set({ html: null })} aria-label="Same HTML, measured differently: stop showing only these">
            <span>Same HTML, measured differently</span>
            <span aria-hidden="true">×</span>
          </button>
        )}
        {part && (
          <button type="button" className="btn max-w-full" onClick={() => set({ urls: null })} aria-label={`${PARTS[part]}: stop showing only these`}>
            <span>{PARTS[part]}</span>
            <span aria-hidden="true">×</span>
          </button>
        )}
        <div className="ml-auto">
          <ExportRows changes={changes} rows="pages" query={query} label="Export CSV of these pages" disabled={total === 0} />
        </div>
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

      {atEnd.length > 0 && (
        <p className="mb-4 text-[13px] text-[var(--color-text-secondary)]">
          {atEnd.map((kind) => `${count(pages.kinds[kind])} ${kind === 'new' ? 'new URLs' : 'URLs not crawled this time'}`).join(' and ')}{' '}
          {leaveOut ? 'are left out of this list' : 'are at the end of this list, after the pages that changed'}
          {pageLimits && `: the page limit went from ${pageLimits.previous} to ${pageLimits.current}, so most of them say how far the crawl went, not what changed on the site`}.{' '}
          <button type="button" className="underline underline-offset-[3px]" onClick={() => set({ urls: leaveOut ? null : 'changed' })}>
            {leaveOut ? 'List them too' : 'Leave them out'}
          </button>
        </p>
      )}

      {listed.error ? (
        <ReadProblem action="Try again" onAction={listed.reload}>
          The pages could not be read: {listed.error}
        </ReadProblem>
      ) : rows.length === 0 ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
          {listed.loading ? 'Reading the pages…' : total > 0 ? 'The list ends before this place.' : kinds.length > 0 || rule || sameHtml || search || part ? 'No page matches these filters.' : 'No page changed between these two audits.'}
          {!listed.loading && total > 0 && (
            <>
              {' '}
              <button type="button" className="underline underline-offset-[3px]" onClick={() => set({ from: null })}>
                Go to its start
              </button>
            </>
          )}
        </p>
      ) : (
        <Paged offset={offset} shown={rows.length} total={total} size={PER_PAGE} top={LIST} onMove={(to) => set({ from: String(to) })}>
          <div id="changed-pages-table" className="table-sticky" aria-busy={listed.loading}>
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
                  <PageRow key={page.url} page={page} link={panel.to(page.url) as LinkProps} current={page.url === panel.address?.url} rule={rule ? { id: rule, name: ruleName } : undefined} />
                ))}
              </tbody>
            </table>
          </div>
        </Paged>
      )}
    </div>
  );
}

/** Only a fix is green, and only what got worse red */
const ISSUE_COLORS: Partial<Record<IssueChange, string>> = {
  resolved: 'var(--color-pass)',
  appeared: 'var(--color-fail)',
  'new-page': 'var(--color-fail)',
  'broken-page': 'var(--color-fail)',
  worse: 'var(--color-fail)',
};

/** One changed page. Its issues are counted here and named on its own view. */
export function PageRow({ page, link, current = false, rule }: { page: PageChange; /** Opens it */ link: LinkProps; /** It is open in the panel */ current?: boolean; /** The check the list is filtered by: the row says what became of it here */ rule?: { id: string; name: string } }) {
  const issue = rule && page.issues.find(({ ruleId }) => ruleId === rule.id);
  const place = pagePlace(page);
  const of = (change: IssueChange) => ownIssues(page.issues).filter((issue) => issue.change === change);
  // No colour where only the measurement moved them
  const color = (issues: PageChange['issues'], one: string) => (issues.every(({ sameHtml }) => sameHtml) ? undefined : one);
  const appeared = of('appeared');
  const resolved = of('resolved');
  const edited = page.kinds.includes('content') && !page.facts.some((fact) => fact.fact === 'words');
  const nothing = !place && page.facts.length === 0 && page.metrics.length === 0 && !edited;
  return (
    <tr aria-current={current || undefined} className="row-link hover:bg-[var(--color-bg-hover)]">
      <td className="[overflow-wrap:anywhere]">
        <Link {...link} data-page={page.url} className="row-link-target font-mono underline-offset-[3px] hover:underline">
          <UrlWords url={page.url} />
        </Link>
      </td>
      <td className="[overflow-wrap:anywhere]">
        <ul className="space-y-1">
          {rule && (
            <li>
              <span className="text-[var(--color-text-muted)]">{rule.name}: </span>
              <span className="font-medium" style={issue && !issue.sameHtml && ISSUE_COLORS[issue.change] ? { color: ISSUE_COLORS[issue.change] } : undefined}>
                {issueChangeLabel(issue?.change ?? 'stayed', page, issue)}
              </span>
              {issue?.sameHtml && MEASURED_MARK}
            </li>
          )}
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
              {fact.sameHtml && MEASURED_MARK}
            </li>
          ))}
          {edited && <li>{page.sameHtml ? 'Main content read differently, not edited' : 'Main content edited'}</li>}
          {page.metrics.map((metric) => (
            <li key={metric.metric}>
              <span className="text-[var(--color-text-muted)]">{metric.label}: </span>
              <span className="figure">
                {metricValue(metric.before, metric.unit)} → {metricValue(metric.after, metric.unit)}
              </span>
              {metric.sameHtml && MEASURED_MARK}
            </li>
          ))}
          {ownIssues(page.issues).filter(addressesDiffer).map(({ ruleId, addresses }) => (
            <li key={ruleId}>
              <span className="font-mono text-xs text-[var(--color-text-muted)]">{ruleId}</span>
              <Addresses change={addresses!} most={3} />
            </li>
          ))}
          {nothing && !rule && !page.kinds.includes('issues-addresses') && (
            <li className="text-[var(--color-text-muted)]">
              {page.kinds.length === 0 ? 'Nothing' : 'Only its issues'}
            </li>
          )}
        </ul>
      </td>
      <Figure value={appeared.length} color={color(appeared, 'var(--color-fail)')} />
      <Figure value={resolved.length} color={color(resolved, 'var(--color-pass)')} />
    </tr>
  );
}

function Figure({ value, color }: { value: number; color?: string }) {
  return (
    <td className="num figure" style={{ color: value === 0 ? 'var(--color-text-muted)' : color }}>
      {value === 0 ? '–' : count(value)}
    </td>
  );
}
