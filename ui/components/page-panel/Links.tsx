/** Links in and Links out: every link to the page or on it, from the crawl's own list, filtered and sorted by the server */

import { useState } from 'react';
import { getReads } from '../../lib/api-client.js';
import { LINK_PREFIX } from '../../lib/panel-address.js';
import { usePageRead } from '../../lib/usePageRead.js';
import { LINK_CHECKS, LINK_PLACEMENTS, LINK_RELS, LINK_SCOPES, LINK_TYPES, checkLinkQuery, type LinkCounts, type LinkQuery, type LinkRow } from '../../../src/storage/audits-db/links-model.js';
import type { AuditLinksDto, PageDetailDto } from '../../../electron/shared/ipc-types.js';
import { ExportCsv } from '../ExportCsv.js';
import { Paged } from '../Pager.js';
import { SearchField } from '../SearchField.js';
import { Segmented } from '../Segmented.js';
import { Caret } from '../Caret.js';
import { UrlList, UrlWords } from '../UrlText.js';
import { count } from '../compare/words.js';
import type { Panel } from './usePanel.js';
import { LINK, Muted, PageAddress, Sentence, pending } from './parts.js';

const PER_PAGE = 100;
const TABLE = 'panel-links';

export const TYPE_WORDS = { link: 'Text', image: 'Image', canonical: 'Canonical', redirect: 'Redirect' } as const;
export const CHECK_WORDS = { ok: 'Works', broken: 'Broken', unverified: 'Not verified', 'not-checked': 'Not checked', redirect: 'Redirects' } as const;
export const WHERE_WORDS = { content: 'Content', navigation: 'Navigation' } as const;

/** The address's `l.` parameters as the query the server runs; what cannot be asked is left out */
export function linkQueryOf(params: URLSearchParams, direction: 'in' | 'out'): LinkQuery & { offset: number; limit: number } {
  const one = (name: string) => params.get(LINK_PREFIX + name) ?? undefined;
  const of = <T extends string>(name: string, allowed: readonly T[]) => allowed.find((value) => value === one(name));
  const query: LinkQuery = {
    direction,
    ...(direction === 'out' && { scope: of('scope', LINK_SCOPES), check: of('check', [...LINK_CHECKS, 'redirect'] as const) }),
    rel: of('rel', LINK_RELS),
    type: of('type', LINK_TYPES),
    placement: of('place', LINK_PLACEMENTS),
    status: one('status'),
    search: one('q'),
    sort: one('sort') as LinkQuery['sort'],
    ...(one('self') === '1' && { self: true }),
  };
  try {
    checkLinkQuery(query);
  } catch {
    // A mistyped status or order in the address: the list without them
    delete query.status;
    delete query.sort;
  }
  return { ...(Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined)) as LinkQuery), limit: PER_PAGE, offset: Math.max(0, Number.parseInt(one('from') ?? '0', 10) || 0) };
}

/** Counts an audit can add to a page's links: what its list has beside them, and what arrives another way */
export type LinkTotals = LinkCounts &
  Partial<Record<'canonicals' | 'redirects' | 'repeated' | 'listed' | 'listedBroken', number>> & { viaRedirects?: { links: number; pages: number } };

const n = (value: number, word: string) => `${count(value)} ${value === 1 ? word : `${word}s`}`;

/** `530 links from 132 pages`: the two numbers of a page's links in, in the same words wherever they stand */
export const linksFrom = ({ links, pages }: Pick<LinkCounts, 'links' | 'pages'>): string => `${n(links, 'link')} from ${n(pages, 'page')}`;

/**
 * How many rows a page's list has when nothing filters it: its links, and the
 * canonicals and redirects listed with them. The menu, the "All" tab and the
 * pager all say this number; the sentence says what it is made of.
 */
export const listedLinks = ({ links, canonicals = 0, redirects = 0, listed = links + canonicals + redirects }: LinkTotals): number => listed;

/** Says what the number on the tab and the pager adds up to, where that is more than the links. `self`: the page's links to itself are in the list. */
function listHas({ links, canonicals = 0, redirects = 0, self: own }: LinkTotals, self: boolean): string | false {
  const itself = self ? own : 0;
  if (links === 0 ? itself === 0 : canonicals + redirects + itself === 0) return false;
  const parts = [links > 0 && n(links, 'link'), canonicals > 0 && n(canonicals, 'canonical'), redirects > 0 && n(redirects, 'redirect'), itself > 0 && `${n(itself, 'link')} to itself`].filter(Boolean);
  if (parts.length === 1) return `The list has ${parts[0]}.`;
  return `The list has all ${count(links + canonicals + redirects + itself)}: ${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}.`;
}

/** What a page leads to beside its links */
function alsoOut(totals: LinkTotals, self: boolean): string {
  const { canonicals = 0, redirects = 0 } = totals;
  return [
    canonicals > 0 && 'It names another address as its canonical.',
    redirects > 0 && 'Its own URL redirects.',
    listHas(totals, self),
  ].filter(Boolean).map((one) => ` ${one}`).join('');
}

/** What reaches a page beside the links counted; each only when there is some */
function alsoIn(totals: LinkTotals, self: boolean): string {
  const { canonicals = 0, redirects = 0, viaRedirects, repeated = 0 } = totals;
  return [
    canonicals > 0 && `${n(canonicals, 'page')} ${canonicals === 1 ? 'names this one as its' : 'name this one as their'} canonical.`,
    redirects > 0 && `${n(redirects, 'URL')} ${redirects === 1 ? 'redirects' : 'redirect'} here.`,
    listHas(totals, self),
    viaRedirects && viaRedirects.links > 0 && `Not in the list: ${count(viaRedirects.links)} more ${viaRedirects.links === 1 ? 'link' : 'links'} from ${n(viaRedirects.pages, 'page')}, to a URL that redirects here.`,
    repeated > 0 &&
      (repeated === 1
        ? '1 link is left out as a copy: the crawl read the page it is on again, through a URL that redirects there.'
        : `${count(repeated)} links are left out as copies: the crawl read the pages they are on again, through URLs that redirect there.`),
  ].filter(Boolean).map((one) => ` ${one}`).join('');
}

/** What a page's links come to, in a sentence. `self`: the list has those to itself too. */
export function linkSentence(direction: 'in' | 'out', counts: LinkTotals, self = false): string {
  if (counts.links === 0) return direction === 'in' ? `No other page of this crawl links here.${alsoIn(counts, self)}` : `This page has no link to another page.${alsoOut(counts, self)}`;
  const rel = counts.nofollow > 0 ? ` ${count(counts.nofollow)} ${counts.nofollow === 1 ? 'is' : 'are'} nofollow.` : '';
  if (direction === 'in') return `${linksFrom(counts)}.${rel}${alsoIn(counts, self)}`;
  const checks = [
    counts.redirected > 0 && `${count(counts.redirected)} redirect`,
    counts.unverified > 0 && `${count(counts.unverified)} could not be verified`,
    counts.notChecked > 0 && `${count(counts.notChecked)} ${counts.notChecked === 1 ? 'was' : 'were'} not checked`,
  ].filter(Boolean);
  return `${n(counts.links, 'link')} to ${n(counts.pages, 'address').replace('addresss', 'addresses')}: ${count(counts.internal)} on this site, ${count(counts.external)} on others.${rel}${checks.length > 0 ? ` ${checks.join(', ')}.` : ''}${alsoOut(counts, self)}`;
}

export function Links({ auditId, url, direction, panel, page }: { auditId: string; url: string; direction: 'in' | 'out'; panel: Panel; page: PageDetailDto['page'] }) {
  const query = linkQueryOf(panel.params, direction);
  const read = usePageRead(`${auditId} ${url} ${JSON.stringify(query)}`, () => getReads().listLinks(auditId, url, query));
  // While another slice is read, the one on the screen stays: only its rows are about to change
  const [last, setLast] = useState<{ of: string; data: AuditLinksDto } | null>(null);
  const of = `${auditId} ${url} ${direction}`;
  if (read.data && last?.data !== read.data) setLast({ of, data: read.data });
  const data = read.data ?? (read.data === undefined && last?.of === of && !read.error ? last.data : read.data);

  if (data === null) return <Sentence>This audit neither requested this address nor found a link to it.</Sentence>;
  if (data === undefined) return <>{pending(read, 'The links')}</>;
  return <LinksView data={data} query={query} panel={panel} page={page} busy={read.loading} auditId={auditId} />;
}

export function LinksView({ data, query, panel, page, busy = false, auditId }: { data: AuditLinksDto; query: ReturnType<typeof linkQueryOf>; panel: Panel; page: PageDetailDto['page']; busy?: boolean; auditId: string }) {
  const { direction, rows, total, notice, url } = data;
  const counts: LinkTotals | null = data.counts;
  const out = direction === 'out';
  const [filters, setFilters] = useState(false);
  if (!data.stored || !counts) {
    const known = out
      ? page?.outlinks != null && `The crawl counted ${count(page.outlinks)} ${page.outlinks === 1 ? 'page' : 'pages'} of the site linked from here${page.externalLinks != null ? `, and ${count(page.externalLinks)} ${page.externalLinks === 1 ? 'link' : 'links'} to other sites` : ''}.`
      : page?.inlinks != null && `The crawl counted ${count(page.inlinks)} ${page.inlinks === 1 ? 'page' : 'pages'} of the site linking here.`;
    return (
      <div className="space-y-2">
        <Sentence>{notice}</Sentence>
        {known && <Sentence>{known}</Sentence>}
      </div>
    );
  }

  /** Any change but a move through the list starts it over */
  const set = (next: Record<string, string | null>) => panel.set(Object.fromEntries(Object.entries({ from: null, ...next }).map(([key, value]) => [LINK_PREFIX + key, value])));
  const filtered = Boolean(query.scope || query.check || query.rel || query.type || query.placement || query.status || query.search);
  const picked = [query.scope, query.check, query.rel, query.type, query.placement, query.status, query.self].filter(Boolean).length;
  const clear = () => set({ scope: null, check: null, rel: null, type: null, place: null, status: null, q: null });
  const { limit: _slice, offset: _from, ...whole } = query;
  const head = (sort: 'url' | 'anchor' | 'type' | 'status', label: string, width: string) => {
    const on = query.sort?.replace('-', '') === sort;
    const down = query.sort?.startsWith('-') === true;
    return (
      <th scope="col" className={width} aria-sort={on ? (down ? 'descending' : 'ascending') : undefined}>
        <button type="button" className="tbl-sort" onClick={() => set({ sort: !on ? sort : down ? null : `-${sort}` })}>
          {label}
          {on && <span aria-hidden="true">{down ? '↓' : '↑'}</span>}
        </button>
      </th>
    );
  };

  return (
    <>
      {notice && <div className="mb-3"><Sentence>{notice}</Sentence></div>}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        {out && (
          <Segmented
            label="Which links"
            value={query.check === 'broken' ? 'broken' : 'all'}
            options={[
              { value: 'all', label: `All ${count(listedLinks(counts) + (query.self ? counts.self : 0))}` },
              { value: 'broken', label: `Broken ${count(counts.listedBroken ?? counts.broken)}` },
            ]}
            onChange={(value) => set({ check: value === 'broken' ? 'broken' : null })}
          />
        )}
        <SearchField value={query.search ?? ''} onChange={(q) => set({ q })} placeholder="Find in URL or anchor" label="Find links by URL or anchor text" />
        <div className="ml-auto">
          <ExportCsv label="Export CSV of these links" disabled={total === 0} save={(delimiter) => getReads().exportLinks(auditId, url, whole, delimiter)} />
        </div>
      </div>
      {/* On a narrow screen the filters would fill it before the first link: they are behind a button there */}
      <button type="button" className="btn mb-3 md:hidden" aria-expanded={filters} onClick={() => setFilters(!filters)}>
        Filters
        {picked > 0 && <span className="figure opacity-70">{picked}</span>}
        <Caret />
      </button>
      <div className={`${filters ? 'flex' : 'hidden md:flex'} flex-wrap items-center gap-2 mb-3`}>
        {out && <Pick label="Where it leads" any="This site and others" value={query.scope} options={{ internal: 'This site', external: 'Other sites' }} onPick={(scope) => set({ scope })} />}
        {out && <Pick label="What came of the check" any="Any check" value={query.check} options={CHECK_WORDS} onPick={(check) => set({ check })} />}
        <Pick label="Rel" any="Any rel" value={query.rel} options={{ followed: 'Followed', nofollow: 'Nofollow', sponsored: 'Sponsored', ugc: 'UGC' }} onPick={(rel) => set({ rel })} />
        <Pick label="Kind of link" any="Any kind" value={query.type} options={TYPE_WORDS} onPick={(type) => set({ type })} />
        <Pick label="Place on the page" any="Anywhere on the page" value={query.placement} options={WHERE_WORDS} onPick={(place) => set({ place })} />
        <Pick
          label={out ? 'Status of the linked address' : 'Status of the page it is on'}
          any="Any status"
          value={query.status}
          options={{ '2xx': '2xx', '3xx': '3xx', '4xx': '4xx', '5xx': '5xx', ...(query.status && { [query.status]: query.status }) }}
          onPick={(status) => set({ status })}
        />
        {counts.self > 0 && (
          <label className="flex items-center gap-2 text-[13px] min-h-6">
            <input type="checkbox" checked={query.self === true} onChange={(event) => set({ self: event.target.checked ? '1' : null })} />
            With {count(counts.self)} to itself
          </label>
        )}
        {filtered && (
          <button type="button" className="btn btn-ghost" onClick={clear}>
            Clear filters
          </button>
        )}
      </div>
      <p className="mb-2 text-[13px] text-[var(--color-text-secondary)]" aria-live="polite">
        {linkSentence(direction, counts, query.self)}
        {filtered && ` ${count(total)} ${total === 1 ? 'matches' : 'match'} these filters.`}
      </p>
      {rows.length === 0 ? (
        (filtered || query.offset > 0) && (
          <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
            {total > 0 ? 'The list ends before this place. ' : 'No link matches these filters. '}
            <button type="button" className={LINK} onClick={total > 0 ? () => set({}) : clear}>
              {total > 0 ? 'Go to its start' : 'Clear filters'}
            </button>
          </p>
        )
      ) : (
        <Paged offset={query.offset} shown={rows.length} total={total} size={PER_PAGE} top={TABLE} onMove={(to) => set({ from: to > 0 ? String(to) : null })}>
          <UrlList id={TABLE} className="table-sticky links-box" aria-busy={busy} urls={rows.map(({ source, target }) => (out ? target : source).url)} withHost={hostOf(url)}>
            <table className="tbl tbl-links text-[13px]">
              <thead>
                <tr>
                  {head('url', out ? 'To' : 'From page', 'w-[33%]')}
                  {head('anchor', 'Anchor text', '')}
                  <th scope="col" className="w-[90px]">Where</th>
                  <th scope="col" className="w-[78px]">Rel</th>
                  {head('type', 'Kind', 'w-[62px]')}
                  {head('status', 'Status', 'w-[84px]')}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <Row key={`${query.offset + i}`} row={row} out={out} panel={panel} />
                ))}
              </tbody>
            </table>
          </UrlList>
        </Paged>
      )}
    </>
  );
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

export function Pick({ label, any, value, options, onPick }: { label: string; any: string; value: string | undefined; options: Record<string, string>; onPick: (value: string | null) => void }) {
  return (
    <select className="field panel-pick" aria-label={label} value={value ?? ''} onChange={(event) => onPick(event.target.value || null)}>
      <option value="">{any}</option>
      {Object.entries(options).map(([key, text]) => (
        <option key={key} value={key}>
          {text}
        </option>
      ))}
    </select>
  );
}

export const relWords = ({ nofollow, sponsored, ugc }: LinkRow): string => [nofollow && 'nofollow', sponsored && 'sponsored', ugc && 'ugc'].filter(Boolean).join(' ');

function Row({ row, out, panel }: { row: LinkRow; out: boolean; panel: Panel }) {
  const { source, target, anchor, type } = row;
  const end = out ? target : source;
  const rel = relWords(row);
  const bad = (source.status ?? 0) >= 400;
  return (
    <tr>
      <td data-cell="wide">
        <PageAddress url={end.url} page={out ? target.page : source.url} panel={panel} />
        {end.redirectsTo && (
          <div className="mt-0.5 text-xs text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">redirects to <UrlWords url={end.redirectsTo} /></div>
        )}
      </td>
      <td data-cell="wide" className="break-words">{anchor || <Muted>{noText(type)}</Muted>}</td>
      <td className="text-[var(--color-text-secondary)]">{type === 'canonical' || type === 'redirect' ? '–' : WHERE_WORDS[row.placement]}</td>
      <td className="text-[var(--color-text-secondary)]">{rel || 'followed'}</td>
      <td className="text-[var(--color-text-secondary)]">{TYPE_WORDS[type]}</td>
      <td data-cell="first" className="[overflow-wrap:anywhere]">
        {out ? <Outcome target={target} /> : <span className="figure" style={bad ? { color: 'var(--color-fail)' } : undefined}>{source.status ?? '–'}</span>}
      </td>
    </tr>
  );
}

/** What stands where a link has no text */
export const noText = (type: LinkRow['type']): string => (type === 'image' ? 'image without alt text' : type === 'link' ? 'no text' : '–');

/** What a linked address answered, and why where the status does not say */
export function Outcome({ target: { check, status, reason } }: { target: LinkRow['target'] }) {
  return (
    <>
      <span className="figure" style={check === 'broken' ? { color: 'var(--color-fail)' } : undefined}>{status ?? ''}</span>
      {check !== 'ok' && <span className="text-[var(--color-text-secondary)]">{status !== null && ' '}{CHECK_WORDS[check]}</span>}
      {reason && reason !== `HTTP ${status}` && <div className="text-xs text-[var(--color-text-secondary)]">{reason}</div>}
    </>
  );
}
