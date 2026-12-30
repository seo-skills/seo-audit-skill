/**
 * Reads what the viewer shows: a page's source from one audit, or what
 * changed in it since another.
 *
 * The whole page comes in one answer, unfolded: folding, searching and
 * stepping through the changes then need no server, and a match in a folded
 * part is found. A page alone comes in slices, the first small enough to be
 * on screen at once.
 */
import { useEffect, useState } from 'react';
import { getReads } from '../../lib/api-client.js';
import { useAsync, type AsyncState } from '../../lib/hooks.js';
import { formatDate } from '../../lib/format.js';
import type { DiffCell, DiffRow, PageLinesDto, PageVersion, StoredPageDiff } from '../../../electron/shared/ipc-types.js';

/** In place of an audit id: the last crawl before this one that has the page's HTML */
export const PREVIOUS_CRAWL = 'previous';

const FIRST_LINES = 1500;
const MORE_LINES = 5000;

export interface SourceQuery {
  auditId: string;
  url: string;
  /** Null: the page alone */
  compareAuditId: string | null;
  document: 'source' | 'rendered';
  /** As text or as HTML */
  as: 'text' | 'html';
  /** Show also what a build changes by itself */
  raw: boolean;
}

/** Why there is no comparison, and what to do about it */
export interface Reason {
  text: string;
  todo: string;
}

export type SourceContent =
  | { kind: 'diff'; answer: StoredPageDiff }
  /** One version; with `reason` where a comparison was asked for */
  | { kind: 'page'; page: PageLinesDto; startedAt: string | null; reason: Reason | null }
  | { kind: 'none'; reason: Reason };

export interface SourceData {
  query: SourceQuery;
  /** The audits that have this document of the page, newest first */
  versions: PageVersion[];
  /** This audit stored the page's rendered DOM */
  rendered: boolean;
  content: SourceContent;
  /** The other audit of a comparison, also when it has nothing to compare */
  compared: { auditId: string; startedAt: string } | null;
}

/** What is known about the side of a comparison that has no HTML */
export interface MissingSide {
  side: Pick<StoredPageDiff['after'], 'startedAt' | 'html'>;
  removedReason: 'newer-crawls' | 'size-limit' | null;
  /** The audit knows this page, though it has no HTML of it */
  known: boolean;
  which: 'before' | 'after';
  /** When the audits named beside it ran */
  shown?: readonly string[];
  document: 'source' | 'rendered';
}

const PICK = 'Choose another audit under Compare with.';

export function whyMissing({ side, removedReason, known, which, shown, document }: MissingSide): Reason {
  const audit = `the audit of ${formatDate(side.startedAt, shown)}`;
  if (side.html === 'removed') {
    const why = removedReason === 'size-limit' ? 'stored HTML had reached its size limit' : 'newer audits of the site took its place';
    return { text: `The HTML of ${audit} is no longer stored: ${why}.`, todo: `${PICK} The storage settings say how many keep their HTML.` };
  }
  if (side.html === 'not-stored') return { text: `No HTML was stored with ${audit}.`, todo: PICK };
  if (!known) {
    return which === 'before'
      ? { text: `This page is not in ${audit}: it is new, or that audit did not reach it.`, todo: 'There is nothing to compare it with, so this is the page as it is now.' }
      : { text: `This page is not in ${audit}: it is gone, or that audit did not reach it.`, todo: 'This is the page as it was before.' };
  }
  if (document === 'rendered') {
    return { text: `The rendered page was not stored with ${audit}.`, todo: 'It is stored on audits that open pages in a browser. Compare the HTML, or choose another audit.' };
  }
  return { text: `There is no HTML of this page from ${audit}: it did not answer with a page, or storing stopped before it.`, todo: PICK };
}

const FIRST_CRAWL: Reason = {
  text: 'There is no earlier audit of this site to compare with.',
  todo: 'Audit the site again: the next audit is compared with this one.',
};

async function readPage(query: SourceQuery, auditId: string, url: string, startedAt: string | null, reason: Reason | null): Promise<SourceContent> {
  const reads = getReads();
  const page = await reads.getPageLines({ auditId, url, view: query.as, document: query.document, rich: true, from: 0, count: FIRST_LINES });
  if (page && 'lines' in page) return { kind: 'page', page, startedAt, reason };
  if (!page) return { kind: 'none', reason: { text: 'This audit is no longer stored.', todo: 'Go back to the history and open another.' } };
  if (reason) return { kind: 'none', reason };
  const [status, known] = await Promise.all([reads.getHtmlStatus({ auditId }), reads.getPageDetail(auditId, url)]);
  if (query.document === 'rendered' && status?.state !== 'removed' && status?.state !== 'not-stored') {
    return {
      kind: 'none',
      reason: {
        text: 'This audit did not store the rendered page.',
        todo: 'Audit with “Core Web Vitals and the rendered page” on (in the terminal: --render), and the page after its scripts ran is kept too.',
      },
    };
  }
  if (!known) return { kind: 'none', reason: { text: 'This audit has nothing on this page.', todo: 'It did not reach the address, or the address is written another way. The audit’s page list has the ones it knows.' } };
  const { text } = whyMissing({ side: { startedAt: known.audit.startedAt, html: status?.state ?? 'not-stored' }, removedReason: status?.removedReason ?? null, known: true, which: 'after', document: query.document });
  return { kind: 'none', reason: { text, todo: 'What the checks found is still there. Audit the page again to store its HTML.' } };
}

export async function readSource(query: SourceQuery): Promise<SourceData> {
  const { auditId, url, document, compareAuditId, raw, as } = query;
  const reads = getReads();
  const [source, rendered] = await Promise.all([reads.getHtmlStatus({ auditId, url }), reads.getHtmlStatus({ auditId, url, document: 'rendered' })]);
  const versions = (document === 'rendered' ? rendered : source)?.versions ?? [];
  const data = (content: SourceContent, compared: SourceData['compared'] = null): SourceData => ({
    query,
    compared,
    versions,
    rendered: rendered?.versions?.some((version) => version.auditId === auditId) ?? false,
    content,
  });
  const startedAt = (id: string | null) => versions.find((version) => version.auditId === id)?.startedAt ?? '';
  if (compareAuditId === null) return data(await readPage(query, auditId, url, startedAt(auditId) || null, null));

  // "Before" is always the older of the two, whichever one was opened
  const against = compareAuditId === PREVIOUS_CRAWL ? undefined : compareAuditId;
  const swapped = against !== undefined && startedAt(auditId) !== '' && startedAt(against) > startedAt(auditId);
  const [newer, older] = swapped ? [against, auditId] : [auditId, against];
  const answer = await reads.diffPage({ auditId: newer, url, view: as, raw, document, rich: as === 'text', whole: true, ...(older !== undefined && { against: older }) });
  if (!answer) return data({ kind: 'none', reason: { text: 'One of these audits is no longer stored.', todo: PICK } });
  const { before, after } = answer;
  const other = after.auditId === auditId ? before : after;
  const compared = other && { auditId: other.auditId, startedAt: other.startedAt };
  if (answer.diff) return data({ kind: 'diff', answer }, compared);

  const [lost, there] = after.url === null ? [after, before] : [before, after];
  if (!lost) return data(await readPage(query, after.auditId, url, after.startedAt, FIRST_CRAWL));
  const [status, known] = await Promise.all([reads.getHtmlStatus({ auditId: lost.auditId }), reads.getPageDetail(lost.auditId, url)]);
  const reason = whyMissing({ side: lost, shown: [...versions, ...(there ? [there] : [])].map((version) => version.startedAt), removedReason: status?.removedReason ?? null, known: known !== null, which: there !== null && lost.startedAt > there.startedAt ? 'after' : 'before', document });
  if (!there?.url) return data({ kind: 'none', reason }, compared);
  return data(await readPage(query, there.auditId, there.url, there.startedAt, reason), compared);
}

const asRow = (cell: DiffCell): DiffRow => ({ type: 'same', after: cell });
const NO_ROWS: DiffRow[] = [];

export interface Source extends AsyncState<SourceData> {
  rows: DiffRow[];
  /** Rows the page has, read or not */
  total: number;
}

export function useSource(query: SourceQuery): Source {
  const { auditId, url, compareAuditId, document, as, raw } = query;
  const read = useAsync(() => readSource(query), [auditId, url, compareAuditId, document, as, raw]);
  const content = read.data?.content;
  const [rest, setRest] = useState<{ of: SourceContent; rows: DiffRow[] } | null>(null);

  useEffect(() => {
    if (content?.kind !== 'page') return;
    const { page } = content;
    let stopped = false;
    void (async () => {
      let rows = page.lines.map(asRow);
      while (rows.length < page.total && !stopped) {
        const next = await getReads()
          .getPageLines({ auditId: page.auditId, url: page.url, view: page.view, document: page.kind, rich: true, from: rows.length, count: MORE_LINES })
          .catch(() => null);
        if (stopped || !next || !('lines' in next) || next.lines.length === 0) break;
        rows = [...rows, ...next.lines.map(asRow)];
        setRest({ of: content, rows });
      }
    })();
    return () => {
      stopped = true;
    };
  }, [content]);

  const [first, setFirst] = useState<{ of: SourceContent | undefined; rows: DiffRow[] }>({ of: undefined, rows: NO_ROWS });
  let shown = first;
  if (first.of !== content) {
    shown = {
      of: content,
      rows: content?.kind === 'diff' ? (content.answer.diff!.hunks[0]?.rows ?? NO_ROWS) : content?.kind === 'page' ? content.page.lines.map(asRow) : NO_ROWS,
    };
    setFirst(shown);
  }
  const rows = rest && rest.of === content ? rest.rows : shown.rows;
  return { ...read, rows, total: content?.kind === 'page' ? content.page.total : rows.length };
}
