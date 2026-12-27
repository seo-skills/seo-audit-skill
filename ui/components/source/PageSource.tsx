/**
 * A page's stored source: its text, its HTML or its rendered HTML, alone or
 * beside another crawl of it, with a search and a way through the changes.
 *
 * It fills the height its parent gives it and scrolls inside. Which view and
 * which comparison is the parent's to keep (`onChange`); what is searched and
 * whether build noise is shown it keeps itself, and reports with `onSettings`.
 */
import './source.css';
import { type CSSProperties, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PageError, readFailure } from '../PageError.js';
import { Segmented } from '../Segmented.js';
import { count, metricValue } from '../compare/words.js';
import { formatDate } from '../../lib/format.js';
import type { DiffChange, DiffRow } from '../../../electron/shared/ipc-types.js';
import { onFind } from './find-target.js';
import {
  DRAWN,
  changeInView,
  changeOfRow,
  findMatches,
  itemAt,
  listItems,
  matchMarks,
  noiseOf,
  shownRows,
  stepChange,
  stripMarks,
  summaryOf,
  unitsOf,
  lineParts,
  type Item,
  type Range,
} from './model.js';
import { PositionStrip } from './PositionStrip.js';
import { SourceRow, type Layout } from './SourceRow.js';
import { ChangeSteps, ComparePicker, CopyHtml, SourceSearch, ViewTabs, shortDate, type Copied, type SourceView } from './SourceTools.js';
import { PREVIOUS_CRAWL, useSource, type Reason, type Source, type SourceContent } from './useSource.js';
import { useVirtualRows } from './useVirtualRows.js';

export { PREVIOUS_CRAWL };
export type { SourceView };

export interface SourceState {
  compareAuditId: string | null;
  view: SourceView;
}

export interface SourceSettings {
  /** Show also what a build changes by itself */
  raw: boolean;
  query: string;
  /** The rendered page as HTML or as the text in it */
  renderedAs: 'html' | 'text';
}

export interface PageSourceProps {
  auditId: string;
  url: string;
  /** Null or left out: the page alone. `PREVIOUS_CRAWL`: the last crawl before this one that has the page. */
  compareAuditId?: string | null | undefined;
  view?: SourceView;
  onChange?: (state: SourceState) => void;
  /** It has the full width of the window */
  expanded?: boolean;
  /** Where search and noise start, for a parent that keeps them in the address */
  settings?: Partial<SourceSettings>;
  onSettings?: (settings: SourceSettings) => void;
}

/** Narrower than this, two columns are harder to read than one above the other */
const BESIDE = { text: 600, html: 760 };
/** The width drawn for before it is measured */
const ASSUMED = { panel: 680, expanded: 1200 };
export const HEAD = 37;
/** Under this width a side has no room for its date and "before" on one line */
const NARROW = 480;
const HEAD_NARROW = 54;
const STRIP = 24;

export function PageSource({ auditId, url, compareAuditId = null, view = 'text', onChange, expanded = false, settings: given, onSettings }: PageSourceProps) {
  const [settings, setSettings] = useState<SourceSettings>({ raw: false, query: '', renderedAs: 'html', ...given });
  const change = (next: Partial<SourceSettings>) => {
    const all = { ...settings, ...next };
    setSettings(all);
    onSettings?.(all);
  };
  const as = view === 'rendered' ? settings.renderedAs : view;
  const source = useSource({ auditId, url, compareAuditId, document: view === 'rendered' ? 'rendered' : 'source', as, raw: settings.raw });
  return (
    <SourceViewer
      auditId={auditId}
      url={url}
      source={source}
      view={view}
      comparing={compareAuditId !== null}
      settings={settings}
      expanded={expanded}
      onSettings={change}
      onState={(next) => onChange?.({ compareAuditId, view, ...next })}
    />
  );
}

/** What the reader opened and where they are, in one answer; another answer starts anew */
interface Reading {
  of: SourceContent | undefined;
  opened: Range[];
  /** Everything unfolded */
  all: boolean;
  /** Rows whose very long lines are drawn whole */
  long: ReadonlySet<number>;
  /** Only the rows with a match */
  only: boolean;
  /** The change and the match they are at, from 1 and from 0 */
  change: number;
  hit: number;
}

const NO_CHANGES: DiffChange[] = [];
const NO_PARTS: ReturnType<typeof lineParts> = { of: [], split: false, letters: 1 };

export function SourceViewer({
  auditId,
  url,
  source,
  view,
  comparing,
  settings,
  expanded = false,
  onSettings,
  onState,
}: {
  auditId: string;
  url: string;
  source: Source;
  view: SourceView;
  comparing: boolean;
  settings: SourceSettings;
  expanded?: boolean;
  onSettings: (next: Partial<SourceSettings>) => void;
  onState: (next: Partial<SourceState>) => void;
}) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [width, setWidth] = useState(expanded ? ASSUMED.expanded : ASSUMED.panel);
  useLayoutEffect(() => {
    if (!root.current) return;
    const measure = () => root.current && setWidth(Math.round(root.current.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(root.current);
    return () => watch.disconnect();
  }, []);

  // Another page's answer is not shown under this page's address, not even while its own is read
  const data = source.data && source.data.query.auditId === auditId && source.data.query.url === url ? source.data : null;
  const content = data?.content;
  const diff = content?.kind === 'diff' ? content.answer.diff! : null;
  const as = data?.query.as ?? 'text';
  const { rows } = source;
  const changes = diff?.changes ?? NO_CHANGES;

  const [reading, setReading] = useState<Reading>(() => fresh(content));
  let now = reading;
  if (reading.of !== content) setReading((now = fresh(content)));
  const read = useCallback((next: Partial<Reading> | ((old: Reading) => Partial<Reading>)) => setReading((old) => ({ ...old, ...(typeof next === 'function' ? next(old) : next) })), []);

  const wanted = useDeferredValue(settings.query).trim().toLocaleLowerCase();
  const matches = useMemo(() => findMatches(rows, wanted), [rows, wanted]);
  const matchRows = useMemo(() => [...new Set(matches.map((match) => match.place))], [matches]);
  const only = now.only && wanted !== '';

  // With nothing changed there is nothing to fold the page around
  const folds = changes.length > 0 && !now.all;
  const shown = useMemo(() => (folds ? shownRows(rows.length, changes, now.opened) : new Uint8Array(rows.length).fill(1)), [folds, rows, changes, now.opened]);
  const items = useMemo<Item[]>(() => (only ? matchRows.map((place) => ({ fold: false, place })) : listItems(shown)), [only, matchRows, shown]);
  const ofChange = useMemo(() => changeOfRow(rows.length, changes), [rows, changes]);
  const marks = useMemo(() => stripMarks(changes, rows.length), [changes, rows]);
  const hitMarks = useMemo(() => matchMarks(matches, Math.max(1, rows.length)), [matches, rows]);

  const parts = useMemo(() => (as === 'html' ? lineParts(rows) : NO_PARTS), [as, rows]);
  // 11px mono is 6.6px a letter
  const place = Math.max(40, Math.ceil(parts.letters * 6.6) + 6);
  const pane = Math.max(200, width - STRIP);
  const layout: Layout = !diff ? 'one' : pane >= BESIDE[as] ? 'beside' : 'under';
  const head = pane < NARROW ? HEAD_NARROW : HEAD;
  const guess = useMemo(() => guesser(rows, as, layout, pane, place), [rows, as, layout, pane, place]);
  const virtual = useVirtualRows(items, {
    guess,
    layout: `${as} ${layout} ${pane} ${place} ${url}`,
    head: diff ? head : 0,
    onReader: (top, bottom) => {
      if (changes.length > 0) read({ change: changeInView(changes, top, bottom) });
    },
  });

  // Going somewhere can open a fold first: the jump waits for the list that has the row
  const [target, setTarget] = useState<{ place: number; always: boolean } | null>(null);
  const { show } = virtual;
  useLayoutEffect(() => {
    if (target) show(target.place, target.always);
  }, [target, show]);
  // Another answer starts at its top, or at its first change when that is further down than the screen
  // biome-ignore lint/correctness/useExhaustiveDependencies: only another answer starts over, not another list of its changes
  useLayoutEffect(() => {
    show(0, true);
    setTarget(changes[0] ? { place: changes[0].from, always: false } : null);
  }, [content]);

  const goToChange = (ordinal: number) => {
    const to = changes[ordinal - 1];
    if (!to) return;
    read({ change: ordinal, only: false });
    setTarget({ place: to.from, always: false });
  };
  const goToMatch = (index: number) => {
    const match = matches[index];
    if (!match) return;
    read((old) => ({ hit: index, ...(folds && !shown[match.place] && { opened: [...old.opened, [Math.max(0, match.place - 3), match.place + 4] as const] }) }));
    setTarget({ place: match.place, always: false });
  };
  const stepMatch = (by: 1 | -1) => matches.length > 0 && goToMatch((now.hit + by + matches.length) % matches.length);
  const goToPlace = (share: number) => {
    const place = Math.min(rows.length - 1, Math.floor(share * rows.length + 1e-6));
    read({ change: ofChange[place] || changeInView(changes, place, place) });
    setTarget({ place, always: true });
  };

  // A new text goes to its first match from here on
  const found = matches.length > 0;
  const top = virtual.view.top;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new text jumps; scrolling must not
  useEffect(() => {
    if (!found) return;
    const next = matches.findIndex((match) => match.place >= Math.floor(top));
    goToMatch(Math.max(0, next));
  }, [wanted, content, found]);

  const act = useRef({ goToChange, stepMatch, change: now.change, total: changes.length, searching: wanted !== '' });
  act.current = { goToChange, stepMatch, change: now.change, total: changes.length, searching: wanted !== '' };
  const stepTo = (by: 1 | -1) => act.current.goToChange(stepChange(act.current.total, act.current.change, by));

  useEffect(() => {
    const focusSearch = () => {
      field.current?.focus();
      field.current?.select();
    };
    const inside = () => root.current?.contains(document.activeElement) ?? false;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || !root.current) return;
      const { key } = event;
      const on = document.activeElement;
      if (event.metaKey || event.ctrlKey) {
        // The browser's own find sees only the rows that are drawn. Pressed again in the field, it is the browser's.
        if (!event.altKey && !event.shiftKey && key.toLowerCase() === 'f' && inside() && on !== field.current) {
          event.preventDefault();
          focusSearch();
        }
        return;
      }
      if (event.altKey || (on instanceof HTMLElement && (on.isContentEditable || on.matches('input, textarea, select, [role^="menuitem"]')))) return;
      // Single keys only where the viewer is what the reader is at (WCAG 2.1.4)
      const here = on === null || on === document.body || inside() || (on.closest('[role="dialog"]')?.contains(root.current) ?? false) || on.id === 'main' || on.matches('h1, h2');
      if (!here) return;
      if (key === '/') focusSearch();
      else if ((key === 'n' || key === 'p') && act.current.total > 0) act.current.goToChange(stepChange(act.current.total, act.current.change, key === 'n' ? 1 : -1));
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    const stop = onFind((command) => {
      if (!inside()) return false;
      if (command === 'find' || !act.current.searching) focusSearch();
      else act.current.stepMatch(command === 'find-next' ? 1 : -1);
      return true;
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      stop();
    };
  }, []);

  const failure = readFailure(source);
  const current = matches[now.hit] ?? null;
  const share = (place: number) => (rows.length > 0 ? place / rows.length : 0);
  const reason = content?.kind === 'none' ? content.reason : content?.kind === 'page' ? content.reason : null;
  const copies = copiesOf(content);
  const dates = content?.kind === 'diff' ? [content.answer.before!.startedAt, content.answer.after.startedAt] : [];

  const drawn: ReactNode[] = [];
  for (let index = virtual.first; index < virtual.last; index++) {
    const item = items[index]!;
    if (item.fold) {
      drawn.push(<Fold key={`fold-${item.place}`} item={item} index={index} as={as} onOpen={() => read((old) => ({ opened: [...old.opened, [item.place, item.place + item.count] as const] }))} />);
      continue;
    }
    const { place } = item;
    const ordinal = ofChange[place]!;
    const change = ordinal > 0 ? changes[ordinal - 1] : undefined;
    drawn.push(
      <SourceRow
        key={place}
        row={rows[place]!}
        place={place}
        index={index}
        layout={layout}
        as={as}
        url={url}
        query={wanted}
        match={current?.place === place ? current : null}
        current={ordinal > 0 && ordinal === now.change}
        changeId={change?.from === place ? change.id : undefined}
        part={parts.of[place]}
        long={now.long.has(place)}
        onLong={openLong}
      />
    );
  }
  function openLong(place: number) {
    read((old) => ({ long: new Set(old.long).add(place) }));
  }

  const steps = changes.length > 0 && <ChangeSteps at={now.change} total={changes.length} onStep={stepTo} />;
  return (
    <div ref={root} className="src" data-expanded={expanded || undefined}>
      <div className="src-tools">
        <ViewTabs view={view} hasRendered={data?.rendered ?? null} panelId={panelId} onView={(next) => onState({ view: next })} />
        {view === 'rendered' && data?.rendered && (
          <Segmented
            label="The rendered page as"
            value={settings.renderedAs}
            options={[
              { value: 'html', label: 'Source' },
              { value: 'text', label: 'Text' },
            ]}
            onChange={(renderedAs) => onSettings({ renderedAs })}
          />
        )}
        {data && <ComparePicker auditId={auditId} versions={data.versions} compared={data.compared} comparing={comparing} onCompare={(id) => onState({ compareAuditId: id })} />}
        {rows.length > 0 && (
          <SourceSearch value={settings.query} field={field} at={now.hit + 1} total={matches.length} busy={wanted !== settings.query.trim().toLocaleLowerCase()} onSearch={(query) => onSettings({ query })} onStep={stepMatch} />
        )}
        {steps}
      </div>

      {data && !failure && content?.kind !== 'none' && (
        <div className="src-about">
          <div className="min-w-0">
            {reason && <ReasonText reason={reason} />}
            <p>
              {diff ? summaryOf(diff) : content?.kind === 'page' && pageFacts(content.page, content.startedAt, reason !== null, parts.split, [...(data?.versions ?? []), data?.compared].map((version) => version?.startedAt))}
              {wanted !== '' && matches.length > 0 && (
                <>
                  {' '}
                  {matches.length === 1 ? '1 match' : `${count(matches.length)} matches`} in {count(matchRows.length)} {unitsOf(as, matchRows.length)}.{' '}
                  <button type="button" className="src-action" aria-pressed={only} onClick={() => { read({ only: !now.only }); setTarget({ place: matches[now.hit]!.place, always: true }); }}>
                    {only ? 'Show the lines around them' : 'Show only these'}
                  </button>
                </>
              )}
              {diff && changes.length > 0 && !only && (now.all || now.opened.length > 0 || items.some((item) => item.fold)) && (
                <>
                  {' '}
                  <button type="button" className="src-action" onClick={() => { const place = Math.floor(top); read({ all: !now.all && now.opened.length === 0, opened: [] }); setTarget({ place, always: true }); }}>
                    {now.all || now.opened.length > 0 ? 'Fold what did not change' : 'Show the whole page'}
                  </button>
                </>
              )}
            </p>
            {diff && (
              <Noise
                hidden={noiseOf(diff)}
                raw={diff.raw}
                onRaw={(raw) => onSettings({ raw })}
              />
            )}
            {parts.split && (
              <p>
                {!diff && rows.length === source.total && `The file has ${count(rows.at(-1)!.after!.line)} ${unitsOf('html', rows.at(-1)!.after!.line)}. `}
                A long line is shown in parts, broken at its tags: 1, 1.2, 1.3.
              </p>
            )}
            {diff && diff.changed && diff.granularity === 'block' && <p>{diff.notice}</p>}
          </div>
          {copies.length > 0 && <CopyHtml versions={copies} />}
        </div>
      )}

      <div id={panelId} role="tabpanel" aria-labelledby={`${panelId}-${view}`} aria-busy={source.loading} className="src-pane" data-as={as} data-waiting={(source.loading && data !== null) || undefined} style={{ '--src-place': `${place}px` } as CSSProperties}>
        {failure ? (
          <div className="src-word-pane">
            <PageError kind={failure} {...(failure === 'read-failed' && { title: comparing ? 'The two versions could not be compared' : 'The stored page could not be read', message: source.error ?? '' })} onRetry={source.reload} />
          </div>
        ) : !data ? (
          <p className="src-word-pane" role="status">
            {comparing ? 'Comparing the two versions…' : 'Reading the stored page…'}
          </p>
        ) : content?.kind === 'none' ? (
          <div className="src-word-pane">
            <ReasonText reason={content.reason} />
          </div>
        ) : rows.length === 0 ? (
          <p className="src-word-pane">{as === 'text' ? 'This page has no text in it.' : 'This page has nothing in it.'}</p>
        ) : (
          <>
            <div
              ref={virtual.scroller}
              className="src-scroll"
              tabIndex={0}
              role={diff ? 'table' : 'region'}
              aria-label={diff ? 'The two versions, side by side' : as === 'text' ? 'The page’s text' : 'The page’s HTML'}
              aria-rowcount={diff ? rows.length + 1 : undefined}
              onScroll={virtual.onScroll}
            >
              {diff && content?.kind === 'diff' && (
                <div role="row" aria-rowindex={1} className="src-head" data-layout={layout} data-narrow={pane < NARROW || undefined} style={{ height: head }}>
                  <div role="columnheader">
                    <span aria-hidden="true" className="src-head-sign is-before">−</span>
                    <b title={formatDate(content.answer.before!.startedAt, dates)}>{shortDate(content.answer.before!.startedAt, dates)}</b> <span className="figure src-muted">before</span>
                  </div>
                  <div role="columnheader">
                    <span aria-hidden="true" className="src-head-sign is-after">+</span>
                    <b title={formatDate(content.answer.after.startedAt, dates)}>{shortDate(content.answer.after.startedAt, dates)}</b> <span className="figure src-muted">after</span>
                  </div>
                </div>
              )}
              <div role={diff ? 'presentation' : undefined} style={{ height: virtual.above }} />
              <div ref={virtual.list} role={diff ? 'rowgroup' : undefined}>
                {drawn}
              </div>
              <div role={diff ? 'presentation' : undefined} style={{ height: virtual.below }} />
            </div>
            <PositionStrip
              marks={marks}
              matches={hitMarks}
              from={share(virtual.view.top)}
              to={share(virtual.view.bottom)}
              label={changes.length > 0 ? `Change ${now.change} of ${changes.length}` : `${unitsOf(as, 1)} ${count(Math.floor(top) + 1)} of ${count(source.total)}`}
              onJump={goToPlace}
              onStep={(by) => (changes.length > 0 ? stepTo(by) : wanted !== '' ? stepMatch(by) : goToPlace(share(Math.max(0, itemsStep(items, top, virtual.view.bottom, by)))))}
            />
          </>
        )}
      </div>
    </div>
  );
}

/** The place one screen further, for a page with nothing to step through */
const itemsStep = (items: readonly Item[], top: number, bottom: number, by: 1 | -1): number => items[itemAt(items, by === 1 ? bottom : top - (bottom - top))]?.place ?? 0;

const fresh = (content: SourceContent | undefined): Reading => ({
  of: content,
  opened: [],
  all: false,
  long: new Set(),
  only: false,
  change: content?.kind === 'diff' && content.answer.diff!.changes.length > 0 ? 1 : 0,
  hit: 0,
});

function pageFacts(page: Extract<SourceContent, { kind: 'page' }>['page'], startedAt: string | null, dated: boolean, split: boolean, shown: Parameters<typeof formatDate>[1]): string {
  // Of a page broken at its tags the rows are counted, and its lines are said on their own
  const size = `${count(page.total)} ${split ? 'rows' : unitsOf(page.view, page.total)} · ${metricValue(page.rawBytes, 'bytes')}, stored in ${metricValue(page.storedBytes, 'bytes')}`;
  return dated && startedAt ? `The version of ${formatDate(startedAt, shown)}: ${size}.` : `${size}.`;
}

function copiesOf(content: SourceContent | undefined): Copied[] {
  if (content?.kind === 'page') return [{ auditId: content.page.auditId, url: content.page.url, document: content.page.kind, startedAt: content.startedAt ?? '' }];
  if (content?.kind !== 'diff') return [];
  const { before, after, document } = content.answer;
  return [before!, after].map((side) => ({ auditId: side.auditId, url: side.url!, document, startedAt: side.startedAt }));
}

function ReasonText({ reason }: { reason: Reason }) {
  return (
    <p className="src-reason" role="status">
      <b>{reason.text}</b> {reason.todo}
    </p>
  );
}

function Noise({ hidden, raw, onRaw }: { hidden: string | null; raw: boolean; onRaw: (raw: boolean) => void }) {
  if (raw) {
    return (
      <p className="src-muted">
        Every difference is shown, also what a build changes by itself.{' '}
        <button type="button" className="src-action" onClick={() => onRaw(false)}>
          Hide build noise
        </button>
      </p>
    );
  }
  if (!hidden) return null;
  return (
    <p className="src-muted">
      {hidden}{' '}
      <button type="button" className="src-action" onClick={() => onRaw(true)}>
        Show everything
      </button>
    </p>
  );
}

function Fold({ item, index, as, onOpen }: { item: Extract<Item, { fold: true }>; index: number; as: 'text' | 'html'; onOpen: () => void }) {
  return (
    <div role="row" data-index={index} className="src-fold">
      <div role="cell" aria-colspan={2}>
        <button type="button" onClick={onOpen}>
          Show {count(item.count)} unchanged {unitsOf(as, item.count)}
        </button>
      </div>
    </div>
  );
}

/** A row's height before it was drawn, from the characters that fit on a line */
function guesser(rows: readonly DiffRow[], as: 'text' | 'html', layout: Layout, pane: number, place: number): (item: Item) => number {
  const room = (layout === 'beside' ? pane / 2 : pane) - place - 32;
  const [letter, line, padding] = as === 'html' ? [7.2, 19, 4] : [7, 20, 6];
  const tall = (cell: DiffRow['before']) => {
    if (!cell) return 0;
    const big = cell.block?.level === 1 ? 1.5 : cell.block?.level === 2 ? 1.2 : 1;
    const lines = Math.max(1, Math.ceil((Math.min(cell.text.length, DRAWN) * letter * big) / Math.min(room, as === 'text' ? 760 : room)));
    return lines * line * big + padding + (cell.block?.level ? 10 : 0);
  };
  return (item) => {
    if (item.fold) return 35;
    const row = rows[item.place]!;
    const [before, after] = [tall(row.before), tall(row.after)];
    return layout === 'under' && row.type !== 'same' ? before + after : Math.max(layout === 'beside' ? before : 0, after || before);
  };
}
