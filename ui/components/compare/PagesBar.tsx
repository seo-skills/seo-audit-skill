/**
 * What the pages of the later audit are, next to the earlier one: the same,
 * changed, or new. The parts add up to its pages, and each part that has a list
 * opens it with as many rows.
 */

import { getReads } from '../../lib/api-client.js';
import { useAsync } from '../../lib/hooks.js';
import { CHANGE_KINDS, type ChangeKind, type PageChange, type PageChangeQuery } from '../../../src/storage/audits-db/crawl-diff-model.js';
import type { CrawlChanges } from '../../../electron/shared/ipc-types.js';
import { Distribution, PAGES, type ChartPart } from '../charts/index.js';
import { formatDate } from '../../lib/format.js';
import { CHANGED_PAGES, ToPages } from './ToPages.js';
import { pagesOf } from './Measured.js';
import { Section, count } from './words.js';
import './compare.css';

/** What the list of pages is asked for each part; the address names them `urls=both` and `urls=same` */
export const PAGES_OF: Readonly<Record<'both' | 'same', PageChangeQuery>> = {
  both: { notKinds: ['new', 'not-seen'] },
  same: { unchanged: true, notKinds: CHANGE_KINDS.map(({ kind }) => kind) },
};

export interface PageParts {
  same: number;
  changed: number;
  added: number;
  /** Asked for again, and gave no answer */
  unanswered: number;
  /** Pages of the earlier audit that the later one did not ask for */
  missing: number;
  /** The list of the same pages has as many rows; it also has addresses of the earlier audit alone that were never pages */
  sameListed: boolean;
}

type Read = (query: PageChangeQuery) => Promise<{ total: number; pages: PageChange[] } | null>;

/**
 * Counted with the lists themselves, so a number cannot say another thing than
 * its list. Null when the parts do not add up to the later audit's pages: no
 * bar is better than a wrong one.
 */
export async function pageParts({ before, after, both, kinds }: CrawlChanges['pages'], read: Read): Promise<PageParts | null> {
  const [changedList, sameList] = await Promise.all([read({ ...PAGES_OF.both, limit: 1 }), read({ ...PAGES_OF.same, limit: 1 })]);
  if (!changedList || !sameList) return null;
  const alone = before - both;
  // Among the pages "not seen", those that were asked for again stand first
  let unanswered = alone === 0 ? kinds['not-seen'] : 0;
  if (alone > 0) {
    let [from, to] = [0, kinds['not-seen']];
    for (let at = 0; from < to; at = (from + to) >> 1) {
      const page = (await read({ kinds: ['not-seen'], limit: 1, offset: at }))?.pages[0];
      if (!page) return null;
      if (page.presence === 'both') from = at + 1;
      else to = at;
    }
    unanswered = from;
  }
  const missing = kinds['not-seen'] - unanswered;
  const neverPages = alone - missing;
  const same = sameList.total - neverPages;
  if (same < 0 || neverPages < 0 || same + changedList.total + kinds.new + unanswered !== after) return null;
  return { same, changed: changedList.total, added: kinds.new, unanswered, missing, sameListed: neverPages === 0 };
}

/** What the parts count when files are among them */
const URLS = ['URL', 'URLs'] as const;

/** The list with these filters. By its place, because a link of a chart is a visit of its own and would start at the top. */
const listed = (filters: string) => `?${filters}#${CHANGED_PAGES}`;

/** What the change was, for the kinds that are about the page itself */
const ASIDE: ReadonlySet<ChangeKind> = new Set(['new', 'not-seen', 'issues-appeared', 'issues-resolved']);

export function PagesBar({ changes, earlier, audited }: { changes: CrawlChanges; /** When the earlier audit ran */ earlier: string; /** The pages the later audit says it has, which leaves out files */ audited: number }) {
  const { currentAuditId, previousAuditId, pages, sameHtml } = changes;
  const parts = useAsync(() => pageParts(pages, (query) => getReads().comparePages(currentAuditId, previousAuditId, query)), [currentAuditId, previousAuditId, pages]);
  const bar = parts.data;
  const shown: ChartPart[] = bar
    ? [
        { id: 'same', label: 'Same', value: bar.same, tone: 'neutral', to: bar.sameListed ? listed('urls=same') : null },
        { id: 'changed', label: 'Changed', value: bar.changed, tone: 'neutral', to: listed('urls=both') },
        { id: 'new', label: 'New', value: bar.added, tone: 'neutral', to: listed('kind=new') },
        ...(bar.unanswered > 0 ? [{ id: 'unanswered', label: 'No answer this time', value: bar.unanswered, tone: 'neutral' as const, to: bar.missing === 0 ? listed('kind=not-seen') : null }] : []),
      ]
    : [];
  const kinds = CHANGE_KINDS.filter(({ kind }) => !ASIDE.has(kind) && pages.kinds[kind] > 0);
  const files = pages.after - audited;
  return (
    <Section plain title="Pages">
      {bar ? (
        <Distribution label={files > 0 ? 'URLs of the later audit' : 'Pages of the later audit'} unit={files > 0 ? URLS : PAGES} height={24} parts={shown.map((part) => (part.value === 0 ? { ...part, to: null } : part))} />
      ) : (
        <p className="text-[13px] text-[var(--color-text-secondary)]">
          {parts.loading ? 'Counting the pages…' : `${count(pages.before)} before, ${count(pages.after)} after, ${count(pages.both)} of them in both.`}
        </p>
      )}
      {bar && files > 0 && (
        <p className="mt-2 text-[13px] text-[var(--color-text-secondary)]">
          These are {count(pages.after)} addresses: {count(audited)} {audited === 1 ? 'page' : 'pages'}, and {count(files)} {files === 1 ? 'file that is' : 'files that are'} not HTML.
        </p>
      )}
      {bar && bar.changed > 0 && (
        <p className="mt-2 text-[13px] text-[var(--color-text-secondary)]">
          Changed counts {files > 0 ? 'an address' : 'a page'} when anything read of it differs, its issues and numbers too
          {sameHtml.pages > 0 && (
            <>
              . Among them are the <ToPages search="?html=same">{pagesOf(sameHtml.pages)}</ToPages> whose HTML is the same
            </>
          )}
          .
        </p>
      )}
      {bar && bar.missing > 0 && (
        <p className="mt-2 text-sm">
          {bar.unanswered === 0 ? <ToPages search="?kind=not-seen">{missingWords(bar.missing, earlier)}</ToPages> : missingWords(bar.missing, earlier)}
        </p>
      )}
      {kinds.length > 0 && (
        <p className="mt-1 text-[13px] text-[var(--color-text-secondary)]">
          Changed:{' '}
          {kinds.map(({ kind, label, hint }, index) => (
            <span key={kind} title={hint}>
              {index > 0 && ', '}
              <ToPages search={`?kind=${kind}`}>
                {label} <span className="figure">{count(pages.kinds[kind])}</span>
              </ToPages>
            </span>
          ))}
        </p>
      )}
    </Section>
  );
}

const missingWords = (missing: number, earlier: string) => `${count(missing)} ${missing === 1 ? 'page' : 'pages'} of ${formatDate(earlier)} ${missing === 1 ? 'was' : 'were'} not crawled this time`;
