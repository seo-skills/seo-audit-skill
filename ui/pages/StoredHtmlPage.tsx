/**
 * A page as one audit stored it: its text, its HTML, or the rendered DOM, to
 * read, search and copy. Lines are read a slice at a time, so a page of
 * megabytes opens as fast as a small one.
 */

import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { useAddress } from '../lib/useAddress.js';
import { PageError } from '../components/PageError.js';
import { SearchField } from '../components/SearchField.js';
import { Segmented } from '../components/Segmented.js';
import { PageHeader } from '../components/page/PageHeader.js';
import { count, metricValue } from '../components/compare/words.js';
import type { DiffCell, PageLinesDto } from '../../electron/shared/ipc-types.js';

const LINES = 1000;

export function StoredHtmlPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useAddress();
  const url = params.get('url') ?? '';
  const view = params.get('view') === 'text' ? 'text' : 'html';
  const document = params.get('document') === 'rendered' ? 'rendered' : 'source';
  const search = params.get('q') ?? '';

  const status = useAsync(() => getReads().getHtmlStatus({ auditId: id, url }), [id, url]);
  const first = useAsync(() => getReads().getPageLines({ auditId: id, url, view, document, search, from: 0, count: LINES }), [id, url, view, document, search]);

  if (!url) return <PageError kind="not-found" message="This address names no page." />;
  if (first.serverGone) return <PageError kind="server-gone" onRetry={first.reload} />;
  if (first.stale) return <PageError kind="stale-session" />;
  if (first.error) return <PageError kind="read-failed" title="The stored page could not be read" message={first.error} onRetry={first.reload} />;

  const page = first.data;
  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6 py-4">
      <PageHeader auditId={id} url={url} current="html" />
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Segmented
          label="What to show"
          value={view}
          options={[
            { value: 'html', label: 'HTML source' },
            { value: 'text', label: 'Text' },
          ]}
          onChange={(next) => setParams({ view: next === 'html' ? null : next })}
        />
        {(document === 'rendered' || (status.data?.renderedPages ?? 0) > 0) && (
          <Segmented
            label="Which document"
            value={document}
            options={[
              { value: 'source', label: 'As served', title: 'The HTML the server sent' },
              { value: 'rendered', label: 'Rendered', title: 'The page after a browser ran its scripts' },
            ]}
            onChange={(next) => setParams({ document: next === 'source' ? null : next })}
          />
        )}
        <SearchField value={search} onChange={(q) => setParams({ q })} placeholder="Find in this page" label="Show only lines that hold this text" />
        {page && 'lines' in page && <CopyHtml auditId={id} url={url} document={document} />}
      </div>
      {first.loading && !page ? (
        <p className="text-[13px] text-[var(--color-text-muted)]">Reading the stored page…</p>
      ) : !page ? (
        <p className="text-[13px] text-[var(--color-text-muted)]">This audit is no longer stored.</p>
      ) : 'unavailable' in page ? (
        <p className="text-[13px]">{page.unavailable}</p>
      ) : (
        <div aria-busy={first.loading}>
          <PageLinesView key={[id, page.url, page.view, page.kind, search].join()} first={page} search={search} />
        </div>
      )}
    </div>
  );
}

export function PageLinesView({ first, search }: { first: PageLinesDto; search: string }) {
  const [more, setMore] = useState<DiffCell[]>([]);
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const lines = [...first.lines, ...more];
  const left = first.total - lines.length;
  const unit = first.view === 'text' ? ['block of text', 'blocks of text'] : ['line', 'lines'];

  const load = async () => {
    setReading(true);
    setFailed(null);
    try {
      const next = await getReads().getPageLines({
        auditId: first.auditId,
        url: first.url,
        view: first.view,
        document: first.kind,
        search,
        from: lines.length,
        count: LINES,
      });
      if (next && 'lines' in next) setMore((old) => [...old, ...next.lines]);
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : 'The lines could not be read.');
    } finally {
      setReading(false);
    }
  };

  const chunks: DiffCell[][] = [];
  for (let i = 0; i < lines.length; i += 100) chunks.push(lines.slice(i, i + 100));
  return (
    <>
      <p className="mb-3 figure text-xs text-[var(--color-text-muted)]">
        {count(first.total)} {first.total === 1 ? unit[0] : unit[1]}
        {search && ` with “${search}”`} · {metricValue(first.rawBytes, 'bytes')}, stored in {metricValue(first.storedBytes, 'bytes')}
      </p>
      {lines.length === 0 ? (
        <p className="text-[13px] text-[var(--color-text-muted)]">{search ? 'No line of this page holds that text.' : 'This page has nothing in it.'}</p>
      ) : (
        <div className="diff" data-view={first.view}>
          {chunks.map((chunk, i) => (
            <div key={i} className="diff-chunk" style={{ containIntrinsicBlockSize: `auto ${chunk.length * 28}px` }}>
              {chunk.map((line, j) => (
                <div key={j} className="diff-row is-single">
                  <div className="diff-cell">
                    <span className="diff-line">{first.view === 'text' ? (line.tag ?? '') : count(line.line)}</span>
                    <span />
                    <span className="diff-text text-[var(--color-text)]">
                      <Marked text={line.text} search={search} />
                      {line.clipped ? <span className="text-[var(--color-text-muted)]"> ({count(line.clipped)} characters left out)</span> : null}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {failed && (
        <p role="alert" className="mt-2 text-[13px]" style={{ color: 'var(--color-fail)' }}>
          {failed}
        </p>
      )}
      {left > 0 && (
        <div className="mt-3 flex items-center gap-3 text-[13px]">
          <span className="figure text-[var(--color-text-muted)]">{count(left)} more</span>
          <button type="button" className="btn" disabled={reading} onClick={() => void load()}>
            {reading ? 'Reading…' : `Show ${count(Math.min(left, LINES))} more`}
          </button>
        </div>
      )}
    </>
  );
}

/** The searched text marked where a line holds it */
function Marked({ text, search }: { text: string; search: string }) {
  if (!search) return <>{text}</>;
  const parts: Array<string | { hit: string }> = [];
  const lower = text.toLocaleLowerCase();
  const wanted = search.toLocaleLowerCase();
  // Lower-casing can change a string's length (İ); then the places no longer match, so nothing is marked
  if (lower.length !== text.length) return <>{text}</>;
  let at = 0;
  for (let hit = lower.indexOf(wanted); hit >= 0; hit = lower.indexOf(wanted, at)) {
    parts.push(text.slice(at, hit), { hit: text.slice(hit, hit + wanted.length) });
    at = hit + wanted.length;
  }
  parts.push(text.slice(at));
  return <>{parts.map((part, i) => (typeof part === 'string' ? part : <mark key={i}>{part.hit}</mark>))}</>;
}

function CopyHtml({ auditId, url, document }: { auditId: string; url: string; document: 'source' | 'rendered' }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = window.setTimeout(() => setState('idle'), 1500);
    return () => window.clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    try {
      const page = await getReads().getPageHtml({ auditId, url, document });
      if (!page) throw new Error('not stored');
      await navigator.clipboard.writeText(page.html);
      setState('done');
    } catch {
      setState('failed');
    }
  };
  return (
    <button type="button" className="btn md:ml-auto" aria-live="polite" onClick={() => void copy()}>
      {state === 'done' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy the whole HTML'}
    </button>
  );
}
