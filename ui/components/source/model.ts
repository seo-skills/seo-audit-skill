/**
 * What the source viewer draws, worked out without React: which rows are
 * folded, where the changes and the search matches stand, and how one line is
 * cut into runs of text.
 *
 * A "place" is a row's position among all rows of the page, from 0, folded
 * ones included. It is the one coordinate everything here shares.
 */
import type { DiffCell, DiffChange, DiffRow, NoiseKind, PageDiff } from '../../../electron/shared/ipc-types.js';
import { count } from '../compare/words.js';
import { markup, type MarkupKind } from './markup.js';

/** Unchanged rows shown around each change */
export const CONTEXT = 3;

// ─── Links ────────────────────────────────────────────────────────────────

const LINKED = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/** A link target from an audited page, or undefined when a click on it could do more than open a page, a mail or a call */
export function safeTarget(href: string): string | undefined {
  try {
    const { protocol } = new URL(href);
    return LINKED.has(protocol) ? href : undefined;
  } catch {
    return undefined;
  }
}

/** A target as short as it can be said: without the host when it is the page's own */
export function shortTarget(href: string, pageUrl: string): string {
  try {
    const [target, page] = [new URL(href), new URL(pageUrl)];
    return target.origin === page.origin ? href.slice(target.origin.length) || '/' : href;
  } catch {
    return href;
  }
}

// ─── Folding ──────────────────────────────────────────────────────────────

/** One thing in the list: a row, or a run of unchanged rows folded into a button */
export type Item = { fold: false; place: number } | { fold: true; place: number; count: number };

export type Range = readonly [from: number, to: number];

/** Which rows are drawn: those near a change, and those that were opened */
export function shownRows(total: number, changes: readonly DiffChange[], opened: readonly Range[] = [], context = CONTEXT): Uint8Array {
  const shown = new Uint8Array(total);
  for (const { from, rows } of changes) shown.fill(1, Math.max(0, from - context), from + rows + context);
  for (const [from, to] of opened) shown.fill(1, Math.max(0, from), to);
  // A button to open one row takes more room than the row
  for (let i = 0; i < total; i++) if (!shown[i] && (i === 0 || shown[i - 1]) && (i === total - 1 || shown[i + 1])) shown[i] = 1;
  return shown;
}

export function listItems(shown: Uint8Array): Item[] {
  const items: Item[] = [];
  for (let i = 0; i < shown.length; ) {
    if (shown[i]) {
      items.push({ fold: false, place: i++ });
      continue;
    }
    const from = i;
    while (i < shown.length && !shown[i]) i++;
    items.push({ fold: true, place: from, count: i - from });
  }
  return items;
}

/** The item that holds a place; for a place that is not in the list, the one before it */
export function itemAt(items: readonly Item[], place: number): number {
  let [low, high] = [0, items.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (items[middle]!.place <= place) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

/** How far down the drawn list a place starts: inside a fold by its share of the fold, and for a row that is not in the list at the end of the one before. `tops` has where each item starts, and the end of the last. */
export function heightAt(items: readonly Item[], tops: ArrayLike<number>, place: number): number {
  const index = itemAt(items, place);
  const item = items[index];
  if (!item) return 0;
  const share = Math.min(1, Math.max(0, (place - item.place) / (item.fold ? item.count : 1)));
  return tops[index]! + share * (tops[index + 1]! - tops[index]!);
}

// ─── Changes ──────────────────────────────────────────────────────────────

/** The change after or before `ordinal`, going round at the ends; 0 when there is none */
export function stepChange(total: number, ordinal: number, by: 1 | -1): number {
  if (total === 0) return 0;
  if (ordinal === 0) return by === 1 ? 1 : total;
  return ((ordinal - 1 + by + total) % total) + 1;
}

/** The change a reader is at when the rows from `top` to `bottom` are on screen: the last that starts in their upper part, else the one before */
export function changeInView(changes: readonly DiffChange[], top: number, bottom: number): number {
  const line = top + (bottom - top) / 3;
  let [low, high] = [0, changes.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (changes[middle]!.from <= line) low = middle + 1;
    else high = middle;
  }
  return Math.max(low, changes.length > 0 ? 1 : 0);
}

/** The change each row belongs to, 0 for none */
export function changeOfRow(total: number, changes: readonly DiffChange[]): Uint32Array {
  const of = new Uint32Array(total);
  for (const { from, rows, ordinal } of changes) of.fill(ordinal, from, from + rows);
  return of;
}

/** A mark on the position strip; places are shares of the strip, 0 to 1 */
export interface Mark {
  top: number;
  height: number;
  /** Something was there before, and is gone or different */
  before: boolean;
  /** Something is there now that was not */
  after: boolean;
}

/** Changes as marks on a strip. Those that would fall on one spot are one mark, so a page with thousands draws a few hundred; one whose rows are not in the list has none. */
export function stripMarks(changes: readonly DiffChange[], shareOf: (place: number) => number, spots = 300): Mark[] {
  const marks: Mark[] = [];
  let last = -1;
  for (const change of changes) {
    const [before, after] = [change.removed + change.changed > 0, change.added + change.changed > 0];
    const top = shareOf(change.from);
    const height = shareOf(change.from + change.rows) - top;
    if (height <= 0) continue;
    const spot = Math.floor(top * spots);
    const open = marks[marks.length - 1];
    if (open && (spot === last || top <= open.top + open.height)) {
      open.height = Math.max(open.height, top + height - open.top);
      open.before ||= before;
      open.after ||= after;
    } else marks.push({ top, height, before, after });
    last = spot;
  }
  return marks;
}

/** Where the middles of the rows with a search match are, one entry a spot */
export function matchMarks(matches: readonly Match[], shareOf: (place: number) => number, spots = 300): number[] {
  const marks = new Map<number, number>();
  for (const { place } of matches) {
    const share = shareOf(place + 0.5);
    const spot = Math.floor(share * spots);
    if (!marks.has(spot)) marks.set(spot, share);
  }
  return [...marks.values()];
}

// ─── Search ───────────────────────────────────────────────────────────────

export type SideName = 'before' | 'after';

export interface Match {
  place: number;
  side: SideName;
  from: number;
  to: number;
}

/** Where a text holds `wanted`, which is in lower case */
export function occurrences(text: string, wanted: string): Range[] {
  if (wanted === '') return [];
  let lower = text.toLocaleLowerCase();
  // Lower-casing can change a string's length (İ), and the places with it: then letter by letter, where it does not
  if (lower.length !== text.length) lower = Array.from(text, (char) => (char.toLocaleLowerCase().length === char.length ? char.toLocaleLowerCase() : char)).join('');
  const found: Range[] = [];
  for (let at = lower.indexOf(wanted); at >= 0; at = lower.indexOf(wanted, at + wanted.length)) found.push([at, at + wanted.length]);
  return found;
}

/**
 * Every match on the page, folded rows too. A row that did not change is on
 * both sides and counts once; where noise made its sides differ, the old one
 * is looked at when the new one has nothing.
 */
export function findMatches(rows: readonly DiffRow[], query: string): Match[] {
  const wanted = query.trim().toLocaleLowerCase();
  const found: Match[] = [];
  if (!wanted) return found;
  rows.forEach((row, place) => {
    const add = (side: SideName) => {
      const ranges = row[side] ? occurrences(row[side].text, wanted) : [];
      for (const [from, to] of ranges) found.push({ place, side, from, to });
      return ranges.length;
    };
    if (row.type !== 'same') {
      add('before');
      add('after');
    } else if (add('after') === 0 && row.before && row.before.text !== row.after?.text) add('before');
  });
  return found;
}

// ─── One line ─────────────────────────────────────────────────────────────

/** A run of text to draw in one way */
export interface Piece {
  text: string;
  /** What it is in the HTML */
  kind?: MarkupKind;
  changed?: true;
  noise?: true;
  href?: string;
  hrefChanged?: true;
  match?: 'hit' | 'current';
}

type Layer = Array<{ from: number; to: number; is: Omit<Piece, 'text'> }>;

export interface PieceOptions {
  html?: boolean;
  /** Matches in this line */
  hits?: readonly Range[];
  /** Start of the match the reader is at */
  current?: number | undefined;
  /** Only these characters */
  window?: Range | undefined;
}

/** A line cut wherever a link, an edit, a match or a piece of markup starts or ends */
export function piecesOf(cell: DiffCell, { html = false, hits = [], current, window }: PieceOptions = {}): Piece[] {
  const { text } = cell;
  const [start, stop] = window ?? [0, text.length];
  const layers: Layer[] = [];
  const runs = cell.spans ?? cell.parts;
  if (runs) {
    let at = 0;
    layers.push(
      runs.map(({ text: run, ...is }) => {
        const from = at;
        at += run.length;
        const { changed, ...rest } = is;
        return { from, to: at, is: { ...rest, ...(changed && { changed: true as const }) } };
      })
    );
  }
  if (html) layers.push(markup(text).map(({ from, to, kind }) => ({ from, to, is: { kind } })));
  if (hits.length > 0) layers.push(hits.map(([from, to]) => ({ from, to, is: { match: from === current ? ('current' as const) : ('hit' as const) } })));
  if (layers.length === 0) return stop > start ? [{ text: text.slice(start, stop) }] : [];

  const next = layers.map(() => 0);
  const pieces: Piece[] = [];
  for (let at = start; at < stop; ) {
    let end = stop;
    const is: Omit<Piece, 'text'> = {};
    layers.forEach((layer, i) => {
      while (next[i]! < layer.length && layer[next[i]!]!.to <= at) next[i]!++;
      const run = layer[next[i]!];
      if (!run) return;
      if (run.from <= at) {
        Object.assign(is, run.is);
        end = Math.min(end, run.to);
      } else end = Math.min(end, run.from);
    });
    pieces.push({ text: text.slice(at, end), ...is });
    at = end;
  }
  return pieces;
}

/** Characters of a very long line drawn before it is opened: an inlined picture can be half a megabyte */
export const DRAWN = 2000;

/** The part of a line to draw, around the first thing worth seeing in it; undefined for all of it */
export function drawnPart(cell: DiffCell): Range | undefined {
  const { length } = cell.text;
  if (length <= DRAWN * 1.2) return undefined;
  let at = 0;
  let first = 0;
  for (const run of cell.spans ?? cell.parts ?? []) {
    if (run.changed || ('hrefChanged' in run && run.hrefChanged)) {
      first = at;
      break;
    }
    at += run.text.length;
  }
  const from = Math.max(0, Math.min(first - 200, length - DRAWN));
  return [from, from + DRAWN];
}

// ─── Words ────────────────────────────────────────────────────────────────

const NOISE: Record<NoiseKind, string> = {
  formatting: 'spacing and order of attributes',
  'asset-hash': 'hashed file names',
  'build-id': 'build ids',
  nonce: 'nonces',
  token: 'tokens and request ids',
  'cache-buster': 'cache busters',
  timestamp: 'timestamps',
  'generated-name': 'generated names',
  'moved-style': 'generated styles that moved',
};

const UNITS = { text: ['block of text', 'blocks of text'], html: ['line', 'lines'] } as const;

export const unitsOf = (view: 'text' | 'html', n: number): string => UNITS[view][n === 1 ? 0 : 1];

/** "2 lines changed, 1 added. 148 the same." */
export function summaryOf(diff: Pick<PageDiff, 'identical' | 'summary' | 'view' | 'notice' | 'granularity'>): string {
  const { summary, view } = diff;
  if (diff.identical) return 'No changes. The two files are the same, byte for byte.';
  const parts = (
    [
      [summary.changed, 'changed'],
      [summary.added, 'added'],
      [summary.removed, 'removed'],
    ] as const
  ).filter(([n]) => n > 0);
  if (parts.length === 0) return `No changes. ${diff.notice ?? ''}`.trim();
  return `${parts.map(([n, word], i) => `${count(n)}${i === 0 ? ` ${unitsOf(view, n)}` : ''} ${word}`).join(', ')}. ${count(summary.unchanged)} the same.`;
}

/** "11 differences in 10 lines hidden as build noise: hashed file names 9, build ids 2.": a line can have two kinds */
export function noiseOf({ noise: { hidden, differences, kinds }, view }: Pick<PageDiff, 'noise' | 'view'>): string | null {
  if (hidden === 0) return null;
  const named = (Object.entries(kinds) as Array<[NoiseKind, number]>).sort((a, b) => b[1] - a[1]).map(([kind, n]) => `${NOISE[kind]} ${count(n)}`);
  return `${count(differences)} ${differences === 1 ? 'difference' : 'differences'} in ${count(hidden)} ${unitsOf(view, hidden)} hidden as build noise: ${named.join(', ')}.`;
}

/** What changed in a block beside its words, or though its words are the same: "H2 → H3", "Link target changed" */
export function changeNotes(row: DiffRow): string[] {
  const level = (cell?: DiffCell) => (cell?.block?.level ? `H${cell.block.level}` : 'not a heading');
  return [
    ...(row.differs?.includes('heading') ? [`${level(row.before)} → ${level(row.after)}`] : []),
    ...(row.differs?.includes('link') && !row.differs.includes('text') ? ['Link target changed'] : []),
  ];
}

/** Which part of its line a row is on each side, from 1; nothing on a side that is not there */
export type LineParts = Partial<Record<SideName, number>>;

/** `12`, and `12.2` for what comes after the first part of a line */
export const placeOfPart = (line: number, part: number): string => (part > 1 ? `${line}.${part}` : String(line));

/**
 * A minified page is a line or two, shown in rows broken at its tags: without
 * their part every row would have the number 1. Neighbours of one line count
 * on; the number of the line itself stays what the file has.
 */
export function lineParts(rows: readonly DiffRow[]): { of: LineParts[]; split: boolean; /** Letters of the longest number */ letters: number } {
  const last: Record<SideName, { line: number; part: number }> = { before: { line: 0, part: 0 }, after: { line: 0, part: 0 } };
  let split = false;
  let letters = 1;
  const of = rows.map((row) => {
    const parts: LineParts = {};
    for (const side of ['before', 'after'] as const) {
      const cell = row[side];
      if (!cell) continue;
      const part = last[side].line === cell.line ? last[side].part + 1 : 1;
      last[side] = { line: cell.line, part };
      parts[side] = part;
      split ||= part > 1;
      letters = Math.max(letters, placeOfPart(cell.line, part).length);
    }
    return parts;
  });
  return { of, split, letters };
}

/** A storage message without what only a config file or the command line can use */
export const plainMessage = (message: string): string =>
  message.replace(/ \(\[storage\] \w+\)/g, '').replace(/ \(\d{4}-\d{2}-\d{2}-[0-9a-f]+\)/g, '');
