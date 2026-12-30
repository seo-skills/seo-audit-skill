/** One row of the viewer: a line of a page, or the same line in two versions of it */

import { memo, type ReactNode } from 'react';
import type { DiffCell, DiffRow } from '../../../electron/shared/ipc-types.js';
import { count } from '../compare/words.js';
import { changeNotes, drawnPart, occurrences, piecesOf, placeOfPart, safeTarget, shortTarget, type LineParts, type Match, type Piece, type Range, type SideName } from './model.js';

/** `one`: a page alone. `beside`: two columns. `under`: one column, the old line above the new. */
export type Layout = 'one' | 'beside' | 'under';

const SIGN = { before: { sign: '−', word: 'Removed: ' }, after: { sign: '+', word: 'Added: ' } } as const;

export interface RowProps {
  row: DiffRow;
  place: number;
  index: number;
  layout: Layout;
  as: 'text' | 'html';
  /** The page's address, to shorten its own links by */
  url: string;
  /** Lower case; empty for no search */
  query: string;
  /** The match the reader is at, when it is in this row */
  match: Match | null;
  /** It belongs to the change the reader is at */
  current: boolean;
  /** First row of a change: its id, to link and scroll to */
  changeId: string | undefined;
  /** Which part of its line a row of HTML is, on each side */
  part?: LineParts | undefined;
  /** Its very long lines are drawn whole */
  long: boolean;
  onLong: (place: number) => void;
}

export const SourceRow = memo(function SourceRow(props: RowProps) {
  const { row, place, index, layout, as, current, changeId } = props;
  const side = (name: SideName) => <Side key={name} side={name} {...props} />;
  const changed = row.type !== 'same';
  return (
    <div
      role={layout === 'one' ? undefined : 'row'}
      aria-rowindex={layout === 'one' ? undefined : place + 2}
      id={changeId}
      data-index={index}
      data-type={row.type}
      className={`src-row is-${layout}${current ? ' is-now' : ''}`}
      title={row.noise ? 'Differs by build noise only' : undefined}
    >
      {layout === 'one' || (layout === 'under' && !changed) ? side(row.after ? 'after' : 'before') : (['before', 'after'] as const).map(side)}
      {as === 'text' && changed && row.type === 'changed' && <Notes row={row} />}
    </div>
  );
});

function Notes({ row }: { row: DiffRow }) {
  const notes = changeNotes(row);
  if (notes.length === 0) return null;
  return (
    <div role="cell" className="src-notes">
      {notes.join(' · ')}
    </div>
  );
}

function Side({ row, side, layout, as, url, query, match, part, long, onLong, place }: RowProps & { side: SideName }) {
  const cell = row[side];
  const role = layout === 'one' ? undefined : 'cell';
  if (!cell) {
    // In one column there is no other side to leave empty
    if (layout !== 'beside') return null;
    return (
      <div role={role} className="src-cell is-none" data-side={side}>
        <span className="sr-only">{side === 'before' ? 'Not there before' : 'Not there any more'}</span>
      </div>
    );
  }
  const changed = row.type !== 'same';
  const nth = part?.[side] ?? 1;
  return (
    <div role={role} className={`src-cell ${blockClass(cell, as)}${changed ? ` is-${side}` : ''}`} data-side={side}>
      <span className="src-place" aria-hidden={as === 'text' ? undefined : true} title={as === 'text' ? `Stands in <${cell.tag ?? 'body'}>` : nth > 1 ? `Line ${count(cell.line)}, part ${count(nth)}` : undefined}>
        {as === 'text' ? cell.tag : placeOfPart(cell.line, nth)}
      </span>
      <span className="src-sign" aria-hidden="true">
        {changed ? SIGN[side].sign : ''}
      </span>
      <span className="src-text">
        {changed && <span className="sr-only">{SIGN[side].word}</span>}
        {cell.block?.list?.first && <span className="src-bullet">{cell.block.list.ordered ? `${cell.block.list.number}.` : '•'}</span>}
        {cell.block?.kind === 'image' && (
          <span className="src-kind" title={cell.block.src}>
            Image
          </span>
        )}
        <Line cell={cell} side={side} whole={row.type === 'added' || row.type === 'removed'} as={as} url={url} query={query} current={match?.side === side ? match : null} long={long} onLong={() => onLong(place)} />
      </span>
    </div>
  );
}

function blockClass({ block }: DiffCell, as: 'text' | 'html'): string {
  if (as === 'html' || !block) return '';
  const depth = Math.min(block.list?.depth ?? 0, 6);
  return `is-${block.kind}${block.level ? ` is-h${block.level}` : ''}${depth ? ` is-in-list src-deep-${depth}` : ''}${block.table ? ` is-in-table${block.table.column === 1 ? ' is-row-start' : ''}${block.table.header ? ' is-header' : ''}` : ''}`;
}

const around = (from: number, length: number): Range => [Math.max(0, from - 400), Math.min(length, from + 1600)];

function Line({ cell, side, whole, as, url, query, current, long, onLong }: { cell: DiffCell; side: SideName; whole: boolean; as: 'text' | 'html'; url: string; query: string; current: Match | null; long: boolean; onLong: () => void }) {
  let part = long ? undefined : drawnPart(cell);
  const { length } = cell.text;
  // The match the reader went to is always drawn
  if (part && current && (current.from < part[0] || current.to > part[1])) part = around(current.from, length);
  const pieces = piecesOf(cell, { html: as === 'html', hits: query ? occurrences(cell.text, query) : [], current: current?.from, window: part });
  const hidden = part ? length - (part[1] - part[0]) : 0;
  return (
    <>
      {part && part[0] > 0 && '…'}
      {drawLinks(pieces, side, whole, url)}
      {part && part[1] < length && '…'}
      {hidden > 0 && (
        <button type="button" className="src-more" onClick={onLong}>
          Show {count(hidden)} more characters
        </button>
      )}
      {cell.clipped ? <span className="src-muted"> ({count(cell.clipped)} characters left out)</span> : null}
    </>
  );
}

/** Neighbouring pieces of one link make one link */
function drawLinks(pieces: readonly Piece[], side: SideName, whole: boolean, url: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  for (let i = 0; i < pieces.length; ) {
    const { href } = pieces[i]!;
    const from = i++;
    if (href === undefined) {
      nodes.push(<Run key={from} piece={pieces[from]!} side={side} whole={whole} />);
      continue;
    }
    while (i < pieces.length && pieces[i]!.href === href) i++;
    const group = pieces.slice(from, i);
    const words = group.map((piece, n) => <Run key={n} piece={piece} side={side} whole={whole} />);
    const target = safeTarget(href);
    nodes.push(
      target ? (
        <a key={from} href={target} target="_blank" rel="noopener noreferrer" className="src-link" title={href}>
          {words}
        </a>
      ) : (
        <span key={from} title={href}>
          {words}
        </span>
      )
    );
    if (group.some((piece) => piece.hrefChanged)) {
      const Changed = side === 'before' ? 'del' : 'ins';
      nodes.push(
        <span key={`${from}-target`} className="src-target">
          {' → '}
          <Changed className="src-word">{shortTarget(href, url)}</Changed>
        </span>
      );
    }
  }
  return nodes;
}

function Run({ piece, side, whole }: { piece: Piece; side: SideName; /** The line is only on this side, so all its words are marked */ whole: boolean }) {
  let node: ReactNode = piece.text;
  if (piece.kind) node = <span className={`src-${piece.kind}`}>{node}</span>;
  if (piece.noise) {
    node = (
      <span className="src-noise" title="Differs by build noise only">
        {node}
      </span>
    );
  }
  if (piece.match) node = <mark className={piece.match === 'current' ? 'src-hit is-current' : 'src-hit'}>{node}</mark>;
  if (piece.changed || whole) {
    const Changed = side === 'before' ? 'del' : 'ins';
    node = <Changed className="src-word">{node}</Changed>;
  }
  return <>{node}</>;
}
