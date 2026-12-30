/**
 * The groups of duplicates one page is in, for a screen about that page. It
 * reads on its own: mount `<PageDuplicates auditId={…} url={…} />`, or take
 * `usePageDuplicates` where only the number is wanted (a tab's count).
 */

import { Link } from 'react-router-dom';
import { getReads } from '../../lib/api-client.js';
import { useAsync } from '../../lib/hooks.js';
import { KIND_LABELS, STATE_WORDS } from '../../lib/duplicates.js';
import { duplicatesHref } from '../../lib/site-view-links.js';
import type { AuditDuplicatesDto } from '../../../electron/shared/ipc-types.js';
import { Status } from '../Status.js';
import { count } from '../compare/words.js';

/** A page is in one group of a kind at most, so all of them are read */
export const usePageDuplicates = (auditId: string, url: string) => useAsync(() => getReads().listDuplicates(auditId, { url, members: 1 }), [auditId, url]);

export function PageDuplicates({ auditId, url }: { auditId: string; url: string }) {
  const read = usePageDuplicates(auditId, url);
  if (read.error) {
    return (
      <p role="alert" className="text-[13px]" style={{ color: 'var(--color-fail)' }}>
        The groups of duplicates could not be read: {read.error}{' '}
        <button type="button" className="underline underline-offset-[3px]" onClick={read.reload}>
          Try again
        </button>
      </p>
    );
  }
  return read.data && <PageGroups answer={read.data} url={url} />;
}

export function PageGroups({ answer, url }: { answer: AuditDuplicatesDto; url: string }) {
  const untold = answer.kinds.filter(({ unavailable }) => unavailable !== null);
  if (answer.groups.length === 0) {
    return (
      <p className="text-[13px] text-[var(--color-text-secondary)]">
        {answer.stored ? 'No other page of this audit is a duplicate of it' : 'Whether other pages are duplicates of it is not known'}
        {untold.length > 0 && answer.stored && `, as far as is known: not told for ${untold.map(({ label }) => label.toLowerCase()).join(', ')}`}.
      </p>
    );
  }
  return (
    <ul className="tbl text-[13px]">
      {answer.groups.map((group) => (
        <li key={group.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 border-b border-[var(--color-border)] last:border-b-0">
          <Link to={duplicatesHref(answer.auditId, { url, open: group.id })} className="font-medium underline underline-offset-[3px]">
            {KIND_LABELS[group.kind]} as {count(group.size - 1)} other {group.size === 2 ? 'page' : 'pages'}
          </Link>
          <Status status={STATE_WORDS[group.state].shape} word={STATE_WORDS[group.state].label} />
          {group.value && <span className="basis-full text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">{group.value}</span>}
        </li>
      ))}
    </ul>
  );
}
