/** The controls of the source viewer: what to show, what to compare it with, search, and the way through the changes */

import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { sharesMinute } from '@core/shared/shared-minute.js';
import { getReads } from '../../lib/api-client.js';
import { formatDate } from '../../lib/format.js';
import type { PageVersion } from '../../../electron/shared/ipc-types.js';
import { Menu } from '../Menu.js';
import { count } from '../compare/words.js';

export type SourceView = 'text' | 'html' | 'rendered';

const VIEWS: ReadonlyArray<{ view: SourceView; label: string; title: string }> = [
  { view: 'text', label: 'Page text', title: 'What a visitor reads' },
  { view: 'html', label: 'HTML', title: 'The HTML the server sent' },
  { view: 'rendered', label: 'Rendered HTML', title: 'The page after a browser ran its scripts' },
];

export function ViewTabs({ view, hasRendered, panelId, onView }: { view: SourceView; /** Null while it is not known */ hasRendered: boolean | null; panelId: string; onView: (view: SourceView) => void }) {
  const tabs = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const at = VIEWS.findIndex((one) => one.view === view);
    const next = { ArrowRight: (at + 1) % VIEWS.length, ArrowLeft: (at + VIEWS.length - 1) % VIEWS.length, Home: 0, End: VIEWS.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onView(VIEWS[next]!.view);
    tabs.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <div ref={tabs} role="tablist" aria-label="What to show" className="segmented" onKeyDown={onKeyDown}>
      {VIEWS.map((one) => (
        <button
          key={one.view}
          type="button"
          role="tab"
          id={`${panelId}-${one.view}`}
          aria-selected={one.view === view}
          aria-controls={panelId}
          tabIndex={one.view === view ? 0 : -1}
          title={one.title}
          className={`segment ${one.view === view ? 'segment-active' : ''}`}
          onClick={() => onView(one.view)}
        >
          {one.label}
          {one.view === 'rendered' && hasRendered === false && <span className="src-absent">not stored</span>}
        </button>
      ))}
    </div>
  );
}

/** "Dec 18", with the year when it is not this one, the time when two of the audits are of one day, and its seconds when they are of one minute */
export function shortDate(iso: string, all: readonly string[], now = new Date()): string {
  const date = new Date(iso);
  const day = (value: string) => new Date(value).toDateString();
  const alone = all.filter((one) => day(one) === day(iso)).length < 2;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
    ...(!alone && { hour: '2-digit', minute: '2-digit' }),
    ...(sharesMinute(iso, all) && { second: '2-digit' }),
  });
}

export function ComparePicker({
  auditId,
  versions,
  compared,
  comparing,
  onCompare,
}: {
  auditId: string;
  versions: readonly PageVersion[];
  compared: { auditId: string; startedAt: string } | null;
  comparing: boolean;
  /** Null leaves the comparison */
  onCompare: (auditId: string | null) => void;
}) {
  const own = versions.find((version) => version.auditId === auditId);
  const others = versions.filter((version) => version.auditId !== auditId);
  if (others.length === 0 && !comparing) return <span className="src-muted text-[13px]">No other audit has this page’s HTML to compare with</span>;
  const dates = [...versions.map((version) => version.startedAt), ...(compared && !versions.some((version) => version.auditId === compared.auditId) ? [compared.startedAt] : [])];
  const button = (
    <>
      {comparing && compared ? (
        <span>
          Compare with <b className="font-semibold">{shortDate(compared.startedAt, dates)}</b>
        </span>
      ) : (
        'Compare with'
      )}
      <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
        <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    </>
  );
  return (
    <div className="src-compare" data-on={comparing || undefined}>
      {others.length > 0 ? (
        <Menu
          label={comparing && compared ? `Compare with ${shortDate(compared.startedAt, dates)}, now with the crawl of ${formatDate(compared.startedAt, dates)}. Choose another crawl` : 'Compare with another crawl'}
          align="left"
          {...(others.length > 12 && { filter: 'Find a crawl' })}
          button={button}
          items={others.map((version) => ({
            id: version.auditId,
            label: formatDate(version.startedAt, dates),
            hint: [version.hash === own?.hash && 'same file', version.status !== 'completed' && version.status, version.auditId].filter(Boolean).join(' · '),
            checked: comparing && version.auditId === compared?.auditId,
            onSelect: () => onCompare(version.auditId),
          }))}
        />
      ) : (
        <span className="btn">{button}</span>
      )}
      {comparing && (
        <button type="button" className="btn btn-icon" aria-label="Stop comparing" title="Stop comparing" onClick={() => onCompare(null)}>
          <span aria-hidden="true">✕</span>
        </button>
      )}
    </div>
  );
}

export function SourceSearch({
  value,
  field,
  at,
  total,
  busy,
  onSearch,
  onStep,
}: {
  value: string;
  field: RefObject<HTMLInputElement | null>;
  /** The match the reader is at, from 1 */
  at: number;
  total: number;
  /** Still looking */
  busy: boolean;
  onSearch: (text: string) => void;
  onStep: (by: 1 | -1) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => onSearch(text), 150);
    return () => clearTimeout(timer);
  });
  const waiting = text !== value;
  return (
    <div role="search" aria-label="Search this page’s source" className="src-search">
      <input
        ref={field}
        type="text"
        spellCheck={false}
        autoComplete="off"
        className="field"
        aria-label="Search in this page"
        placeholder="Search"
        title="Search in this page ( / )"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (waiting) onSearch(text);
            else onStep(event.shiftKey ? -1 : 1);
          } else if (event.key === 'Escape' && text !== '') {
            // The first Escape is the search's, the next one may close what the viewer stands in
            event.preventDefault();
            event.stopPropagation();
            setText('');
            onSearch('');
          }
        }}
      />
      <span role="status" className="figure src-count">
        {value.trim() === '' || waiting || busy ? '' : total === 0 ? 'No match' : `${count(at)} of ${count(total)}`}
      </span>
      {value.trim() !== '' && (
        <>
          <button type="button" className="btn btn-icon" aria-label="Previous match" title="Previous match (Shift+Enter)" disabled={total === 0} onClick={() => onStep(-1)}>
            <span aria-hidden="true">↑</span>
          </button>
          <button type="button" className="btn btn-icon" aria-label="Next match" title="Next match (Enter)" disabled={total === 0} onClick={() => onStep(1)}>
            <span aria-hidden="true">↓</span>
          </button>
        </>
      )}
    </div>
  );
}

export function ChangeSteps({ at, total, onStep }: { at: number; total: number; onStep: (by: 1 | -1) => void }) {
  return (
    <div role="group" aria-label="Changes" className="src-steps">
      <span role="status" className="figure src-count">
        <span className="sr-only">Change </span>
        {count(at)} of {count(total)}
      </span>
      <div className="src-joined">
        <button type="button" className="btn btn-icon" aria-label="Previous change" title="Previous change (P)" aria-keyshortcuts="p" onClick={() => onStep(-1)}>
          <span aria-hidden="true">↑</span>
        </button>
        <button type="button" className="btn" aria-label="Next change" title="Next change (N)" aria-keyshortcuts="n" onClick={() => onStep(1)}>
          <span aria-hidden="true">↓</span>
          <span>
            Next<span className="src-wide"> change</span>
          </span>
        </button>
      </div>
    </div>
  );
}

export interface Copied {
  auditId: string;
  url: string;
  document: 'source' | 'rendered';
  startedAt: string;
}

/** Copies a stored page's whole HTML: the page on screen, or either side of a comparison */
export function CopyHtml({ versions }: { versions: readonly Copied[] }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = window.setTimeout(() => setState('idle'), 1500);
    return () => window.clearTimeout(timer);
  }, [state]);
  const copy = async ({ auditId, url, document }: Copied) => {
    try {
      const page = await getReads().getPageHtml({ auditId, url, document });
      if (!page) throw new Error('not stored');
      await navigator.clipboard.writeText(page.html);
      setState('done');
    } catch {
      setState('failed');
    }
  };
  const label = state === 'done' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy the whole HTML';
  const status = (
    <span className="sr-only" role="status">
      {state === 'idle' ? '' : label}
    </span>
  );
  if (versions.length === 1) {
    return (
      <>
        <button type="button" className="src-action" onClick={() => void copy(versions[0]!)}>
          {label}
        </button>
        {status}
      </>
    );
  }
  return (
    <>
      <Menu
        label="Copy the whole HTML"
        className="src-action"
        button={label}
        items={versions.map((version, i) => ({ id: version.auditId, label: `${i === 0 ? 'Before' : 'After'}, ${formatDate(version.startedAt, versions.map((one) => one.startedAt))}`, onSelect: () => void copy(version) }))}
      />
      {status}
    </>
  );
}
