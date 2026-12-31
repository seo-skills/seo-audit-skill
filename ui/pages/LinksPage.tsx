/**
 * Every link of one audit: one by one, by the URL they lead to, or by their
 * text. A number in one list opens the links it counts in another. All of it
 * is in the address, so other screens can lead to any of these lists.
 */

import { useEffect, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { useAddress } from '../lib/useAddress.js';
import { readableUrl } from '../lib/url-display.js';
import { LINKS_PER_PAGE, LINK_FILTERS, allLinksAddress, checkParts, countSentences, nextLinkSort, plural } from '../lib/all-links.js';
import type { LinkCheck, LinkList } from '../../src/storage/audits-db/links-model.js';
import type { AllLinksDto } from '../../electron/shared/ipc-types.js';
import { AuditScreen, Notice, ReadProblem, useAuditHead } from '../components/site-views/AuditScreen.js';
import { LINKS_TABLE, LinksTable } from '../components/site-views/LinksTable.js';
import { PanelHost } from '../components/page-panel/PagePanel.js';
import { usePanel } from '../components/page-panel/usePanel.js';
import { CHECK_WORDS, Pick, TYPE_WORDS, WHERE_WORDS } from '../components/page-panel/Links.js';
import { Caret } from '../components/Caret.js';
import { ExportCsv } from '../components/ExportCsv.js';
import { Pager } from '../components/Pager.js';
import { SearchField } from '../components/SearchField.js';
import { Popover } from '../components/Popover.js';
import { ListBar } from '../components/site-views/ListBar.js';
import { count } from '../components/compare/words.js';

/** What a row of each list is, and what its search reads */
const LISTS: Record<LinkList, { label: string; row: string; find: string; read: string; title: string }> = {
  links: { label: 'Links', row: 'link', find: 'Find in URLs or text', read: 'Find links by either URL or their text', title: 'Each link, with the page it is on' },
  targets: { label: 'Linked URLs', row: 'linked URL', find: 'Find in URL', read: 'Find linked URLs', title: 'Each URL that is linked, with how many links and pages' },
  anchors: { label: 'Anchor texts', row: 'anchor text', find: 'Find in text', read: 'Find anchor texts', title: 'Each text links have, with how many links, pages and URLs' },
};
const CHECKS: ReadonlyArray<LinkCheck | 'redirect'> = ['broken', 'redirect', 'unverified', 'not-checked', 'ok'];

export function LinksPage() {
  const { id = '' } = useParams();
  return (
    <PanelHost auditId={id} back="Links">
      <LinksScreen auditId={id} />
    </PanelHost>
  );
}

function LinksScreen({ auditId }: { auditId: string }) {
  const [params] = useAddress();
  const { query, offset } = allLinksAddress(params);
  const head = useAuditHead(auditId);
  const read = useAsync(() => getReads().listAllLinks(auditId, { ...query, limit: LINKS_PER_PAGE, offset }), [auditId, JSON.stringify(query), offset]);
  useFocusBack();

  return (
    <AuditScreen
      auditId={auditId}
      view="links"
      title="All links"
      head={head}
      wide
      action={
        <ExportCsv
          label={`Export CSV of these ${LISTS[query.list].row}s`}
          disabled={!read.data || read.data.total === 0}
          save={(delimiter) => getReads().exportAllLinks(auditId, query, delimiter)}
        />
      }
    >
      {read.error ? (
        <ReadProblem action="Try again" onAction={read.reload}>
          The links could not be read: {read.error}
        </ReadProblem>
      ) : read.data ? (
        <LinksView auditId={auditId} answer={read.data} domain={head.data?.domain ?? ''} busy={read.loading} />
      ) : (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">Reading the links…</p>
      )}
    </AuditScreen>
  );
}

/** A page closed: the address it was opened from has the focus again. A page is on many rows, so its name alone does not say which. */
function useFocusBack(): void {
  const { address } = usePanel();
  const open = address !== null;
  const from = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const remember = ({ target }: Event) => {
      const link = target instanceof Element ? target.closest<HTMLElement>(`#${LINKS_TABLE} a`) : null;
      if (link) from.current = link;
    };
    document.addEventListener('click', remember, true);
    return () => document.removeEventListener('click', remember, true);
  }, []);
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open && from.current?.isConnected) from.current.focus({ preventScroll: true });
    was.current = open;
  }, [open]);
}

export function LinksView({ auditId, answer, domain, busy = false }: { auditId: string; answer: AllLinksDto; domain: string; busy?: boolean }) {
  const [params, setParams] = useAddress();
  const { query, offset } = allLinksAddress(params);
  const { list, checks, counts, total, rows } = answer;
  if (!answer.stored || !checks || !counts) return <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">{answer.notice}</p>;

  /** Any change but a move through the list starts it over */
  const set = (next: Parameters<typeof setParams>[0]) => setParams({ from: null, ...next });
  const clear = () => set(Object.fromEntries(LINK_FILTERS.map((name) => [name, null])));
  const picked = [query.scope, query.type, query.rel, query.placement, query.status, query.self, query.repeated].filter(Boolean).length;
  const narrowed = LINK_FILTERS.some((name) => query[name] !== undefined);
  const words = LISTS[list];
  const pager = { offset, shown: rows.length, total, size: LINKS_PER_PAGE, top: LINKS_TABLE, onMove: (to: number) => setParams({ from: to > 0 ? String(to) : null }) };
  const picks: ReadonlyArray<{ name: 'scope' | 'rel' | 'type' | 'placement' | 'status'; label: string; any: string; options: Record<string, string> }> = [
    { name: 'scope', label: 'Where it leads', any: 'This site and others', options: { internal: 'This site', external: 'Other sites' } },
    { name: 'rel', label: 'Rel', any: 'Any rel', options: { followed: 'Followed', nofollow: 'Nofollow', sponsored: 'Sponsored', ugc: 'UGC' } },
    { name: 'type', label: 'Kind of link', any: 'Text and image links', options: TYPE_WORDS },
    { name: 'placement', label: 'Place on the page', any: 'Anywhere on the page', options: WHERE_WORDS },
    { name: 'status', label: 'Status of the linked URL', any: 'Any status', options: { '2xx': '2xx', '3xx': '3xx', '4xx': '4xx', '5xx': '5xx', ...(query.status && { [query.status]: query.status }) } },
  ];

  return (
    <>
      {answer.notice && <Notice>{answer.notice}</Notice>}
      <p className="mb-3 text-[13px] leading-5 text-[var(--color-text-secondary)]">{countSentences(counts, query)}</p>
      <ListBar
        label={`${words.label} by what came of the check`}
        unit={[words.row, `${words.row}s`]}
        // The links of one text can be both broken and not: the texts by check are no parts of one whole
        parts={list === 'anchors' ? null : checkParts(params, query, checks)}
        by={{
          label: 'List the links as',
          value: query.list,
          options: (Object.keys(LISTS) as LinkList[]).map((value) => ({ value, label: LISTS[value].label, title: LISTS[value].title })),
          // Each list has its own order, and searches what it shows
          onChange: (value) => set({ list: value === 'links' ? null : value, sort: null }),
        }}
      />

      <div className="list-tools">
        <SearchField value={query.search ?? ''} onChange={(search) => set({ search })} placeholder={LISTS[query.list].find} label={LISTS[query.list].read} />
        <Pick
          label="What came of the check"
          any={`Any check ${count(checks.all)}`}
          value={query.check}
          options={Object.fromEntries(CHECKS.filter((one) => checks[one] > 0 || query.check === one).map((one) => [one, `${CHECK_WORDS[one]} ${count(checks[one])}`]))}
          onPick={(check) => set({ check })}
        />
        <Popover label="Filter the links" button={<>Filters{picked > 0 && <> <span className="figure text-[var(--color-text-muted)]">{picked}</span></>}<Caret /></>} width={320}>
          {() => (
            <div className="p-3 grid gap-3">
              {picks.map(({ name, label, any, options }) => (
                <label key={name} className="grid gap-1">
                  <span className="label">{label}</span>
                  <Pick label={label} any={any} value={query[name]} options={options} onPick={(value) => set({ [name]: value })} />
                </label>
              ))}
              {(counts.self > 0 || query.self) && <Include label={`With ${count(counts.self)} to the page itself`} on={query.self} onChange={(on) => set({ self: on ? '1' : null })} />}
              {(counts.repeated > 0 || query.repeated) && (
                <Include label={`With ${count(counts.repeated)} read twice`} title="Links read again on a URL that only redirects to the page they are on" on={query.repeated} onChange={(on) => set({ repeated: on ? '1' : null })} />
              )}
            </div>
          )}
        </Popover>
        {rows.length > 0 && <Pager {...pager} />}
      </div>

      {narrowed && (
        <div className="flex flex-wrap items-center gap-1.5 mb-3" role="group" aria-label="Only these links">
          {query.target && <Chip words={`To ${readableUrl(query.target)}`} title={query.target} onRemove={() => set({ target: null })} />}
          {query.anchor && <Chip words={`Text is “${query.anchor}”`} title={query.anchor} onRemove={() => set({ anchor: null })} />}
          {query.withoutAnchor && <Chip words="Without a text" onRemove={() => set({ withoutAnchor: null })} />}
          {query.check && <Chip words={`Check: ${CHECK_WORDS[query.check]}`} onRemove={() => set({ check: null })} />}
          {picks.map(({ name, label, options }) => query[name] && <Chip key={name} words={`${label}: ${options[query[name]]}`} onRemove={() => set({ [name]: null })} />)}
          {query.self && <Chip words="With those to the page itself" onRemove={() => set({ self: null })} />}
          {query.repeated && <Chip words="With those read twice" onRemove={() => set({ repeated: null })} />}
          <button type="button" className="btn btn-ghost" onClick={clear}>
            Clear filters
          </button>
        </div>
      )}
      <p className={narrowed || list !== 'links' ? 'mb-3 text-[13px] text-[var(--color-text-secondary)]' : 'sr-only'} aria-live="polite">
        {plural(total, words.row)}
        {list !== 'links' && total > 0 && ` with ${plural(answer.links, 'link')}`}
        {narrowed && ` ${total === 1 ? 'matches' : 'match'} these filters`}.
        {answer.list === 'anchors' && !query.search && answer.withoutAnchor.links > 0 && ` ${plural(answer.withoutAnchor.links, 'more link')} ${answer.withoutAnchor.links === 1 ? 'has' : 'have'} no text.`}
      </p>

      {rows.length === 0 && !(list === 'anchors' && total === 0 && answer.withoutAnchor.links > 0) ? (
        <p className="tbl p-4 text-[13px] text-[var(--color-text-secondary)]">
          {total > 0 ? 'The list ends before this place. ' : narrowed ? `No ${words.row} matches these filters. ` : 'There is nothing to list.'}
          {(total > 0 || narrowed) && (
            <button type="button" className="underline underline-offset-[3px]" onClick={total > 0 ? () => set({}) : clear}>
              {total > 0 ? 'Go to its start' : 'Clear filters'}
            </button>
          )}
        </p>
      ) : (
        <>
          <LinksTable auditId={auditId} answer={answer} query={query} domain={domain} first={offset === 0} busy={busy} onSort={(column) => set({ sort: nextLinkSort(column, query.sort) })} />
          <Pager {...pager} />
        </>
      )}
    </>
  );
}

const Include = ({ label, title, on = false, onChange }: { label: string; title?: string; on?: boolean; onChange: (on: boolean) => void }) => (
  <label className="inline-flex items-center gap-2 px-1 min-h-8 text-[13px] cursor-pointer" title={title}>
    <input type="checkbox" className="accent-[var(--color-accent)]" checked={on} onChange={(event) => onChange(event.target.checked)} />
    {label}
  </label>
);

const Chip = ({ words, title, onRemove }: { words: string; title?: string; onRemove: () => void }) => (
  <button type="button" className="btn max-w-full" aria-label={`Remove the filter: ${words}`} title={title} onClick={onRemove}>
    <span className="truncate leading-normal">{words}</span>
    <span aria-hidden="true">×</span>
  </button>
);
