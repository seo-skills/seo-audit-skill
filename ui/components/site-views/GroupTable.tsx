/** Duplicate groups, a row each; one opens in place to the pages in it */

import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { getReads } from '../../lib/api-client.js';
import { useAsync } from '../../lib/hooks.js';
import { useEntryState } from '../../lib/useEntryState.js';
import { pageHref } from '../../lib/page-links.js';
import { KIND_LABELS, MEMBERS_PER_PAGE, OUTSIDE_WORDS, STATE_WORDS, competingWords } from '../../lib/duplicates.js';
import { percent } from '../../lib/folder-tree.js';
import { pageField } from '../../../src/storage/audits-db/page-explorer-model.js';
import { pageValue } from '../../lib/page-list.js';
import type { DuplicateGroup, DuplicateMember } from '../../../electron/shared/ipc-types.js';
import { Pager } from '../Pager.js';
import { Status } from '../Status.js';
import { UrlWords } from '../UrlText.js';
import { count } from '../compare/words.js';

export function GroupTable({ auditId, groups, open, onOpen, busy = false }: { auditId: string; groups: readonly DuplicateGroup[]; open: string | null; onOpen: (id: string | null) => void; busy?: boolean }) {
  return (
    <div className="table-sticky" aria-busy={busy}>
      <table id="groups" className="tbl text-[13px] min-w-[760px] scroll-mt-[calc(var(--header-height)+16px)]">
        <thead>
          <tr>
            <th scope="col" className="w-[190px]">What is the same</th>
            <th scope="col">Group</th>
            <th scope="col" className="num">Pages</th>
            <th scope="col" className="w-[190px]">State</th>
            <th className="w-8" aria-hidden="true"></th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => {
            const isOpen = open === group.id;
            const words = competingWords(group);
            return (
              <Fragment key={group.id}>
                <tr
                  className="cursor-pointer hover:bg-[var(--color-bg-hover)]"
                  style={isOpen ? { borderBottom: 0 } : undefined}
                  onClick={(event) => {
                    if (!(event.target as HTMLElement).closest('a') && !window.getSelection()?.toString()) onOpen(isOpen ? null : group.id);
                  }}
                >
                  <td className="text-[var(--color-text-secondary)]">
                    {KIND_LABELS[group.kind]}
                    {group.kind === 'near' && group.identical && <span className="block text-[var(--color-text-muted)]">and the very same text</span>}
                  </td>
                  <td className="[overflow-wrap:anywhere]">
                    <button
                      type="button"
                      id={`group-${group.id}`}
                      className="text-left font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
                      aria-expanded={isOpen}
                    >
                      {group.value ?? <span className="font-mono text-xs font-normal">{group.members[0] && <UrlWords url={group.members[0].url} />}</span>}
                    </button>
                    {group.value === null && group.size > 1 && <span className="block text-[var(--color-text-muted)]">and {count(group.size - 1)} more</span>}
                    {group.state === 'canonicalised' && group.canonicalTarget && (
                      <span className="block font-mono text-xs text-[var(--color-text-muted)]">
                        <span aria-label="canonical">→</span> <UrlWords url={group.canonicalTarget} />
                      </span>
                    )}
                  </td>
                  <td className="num figure">{count(group.size)}</td>
                  <td title={STATE_WORDS[group.state].hint}>
                    <Status status={STATE_WORDS[group.state].shape} word={STATE_WORDS[group.state].label} />
                    {words && <span className="block text-[var(--color-text-muted)]">{words}</span>}
                  </td>
                  <td className="text-[var(--color-text-muted)]" aria-hidden="true">
                    <svg viewBox="0 0 10 10" width="10" height="10" className="inline-block" style={{ transform: isOpen ? 'rotate(90deg)' : undefined, transition: 'transform 160ms cubic-bezier(0.23, 1, 0.32, 1)' }}>
                      <path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    </svg>
                  </td>
                </tr>
                {isOpen && (
                  <tr>
                    <td colSpan={5} className="bg-[var(--color-bg)]">
                      <GroupMembers auditId={auditId} group={group} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function GroupMembers({ auditId, group }: { auditId: string; group: DuplicateGroup }) {
  const [offset, setOffset] = useEntryState(`members ${group.id}`, 0);
  const read = useAsync(async () => {
    const answer = await getReads().listDuplicates(auditId, { group: group.id, members: MEMBERS_PER_PAGE, memberOffset: offset });
    return answer?.groups[0]?.members ?? [];
  }, [auditId, group.id, offset]);
  if (read.error) {
    return (
      <p role="alert" className="text-[13px]" style={{ color: 'var(--color-fail)' }}>
        Its pages could not be read: {read.error}{' '}
        <button type="button" className="underline underline-offset-[3px]" onClick={read.reload}>
          Try again
        </button>
      </p>
    );
  }
  if (!read.data) return <p className="text-[13px] text-[var(--color-text-secondary)]">Reading its pages…</p>;
  return (
    <div id={`members-${group.id}`} className="py-1 scroll-mt-[calc(var(--header-height)+48px)]">
      {group.kind === 'near' && group.size > 2 && (
        <p className="mb-2 text-[13px] text-[var(--color-text-secondary)]">
          Its pages are linked one through the other, so two of them need not be alike. Similarity is to the closest page of the group.
        </p>
      )}
      <MemberTable auditId={auditId} members={read.data} near={group.kind === 'near'} />
      <Pager offset={offset} shown={read.data.length} total={group.size} size={MEMBERS_PER_PAGE} top={`members-${group.id}`} onMove={setOffset} />
    </div>
  );
}

const STATUS = pageField('status')!;
const INDEXABILITY = pageField('indexability')!;

export function MemberTable({ auditId, members, near }: { auditId: string; members: readonly DuplicateMember[]; near: boolean }) {
  return (
    <table className="tbl text-[13px]">
      <thead>
        <tr>
          <th scope="col">Page</th>
          <th scope="col" className="num">Status</th>
          <th scope="col">Indexability</th>
          <th scope="col">Canonical</th>
          {near && <th scope="col" className="num">Similarity</th>}
          <th scope="col" className="num">Inlinks</th>
        </tr>
      </thead>
      <tbody>
        {members.map((page) => (
          <tr key={page.url}>
            <td className="min-w-[240px] [overflow-wrap:anywhere]">
              <Link to={pageHref(auditId, page.url)} className="font-mono text-xs hover:underline underline-offset-[3px]">
                <UrlWords url={page.url} />
              </Link>
              {page.redirectsHere > 0 && (
                <span className="block text-[var(--color-text-muted)]">
                  {count(page.redirectsHere)} {page.redirectsHere === 1 ? 'URL redirects' : 'URLs redirect'} here
                </span>
              )}
            </td>
            <td className="num figure">{pageValue(page.statusCode, STATUS) ?? <None />}</td>
            <td>
              {pageValue(page.indexability, INDEXABILITY) ?? <None />}
              {page.outside === 'paginated' && <span className="block text-[var(--color-text-muted)]">{OUTSIDE_WORDS.paginated}</span>}
            </td>
            <td className="[overflow-wrap:anywhere] max-w-[320px]">
              {page.canonical === null ? (
                page.indexability === null ? <None /> : <span className="text-[var(--color-text-muted)]">none</span>
              ) : page.canonical === page.url ? (
                <span className="text-[var(--color-text-muted)]">itself</span>
              ) : (
                <Link to={pageHref(auditId, page.canonical)} className="font-mono text-xs hover:underline underline-offset-[3px]">
                  <UrlWords url={page.canonical} />
                </Link>
              )}
            </td>
            {near && <td className="num figure">{page.similarity === null ? <None /> : percent(page.similarity)}</td>}
            <td className="num figure">{page.inlinks === null ? <None /> : count(page.inlinks)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const None = () => (
  <span className="text-[var(--color-text-muted)]" title="Not stored">
    –
  </span>
);
