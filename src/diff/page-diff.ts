/**
 * What changed between two versions of a page, ready to show side by side.
 *
 * `text` compares what a visitor reads, `html` the source. What a new build
 * or a new request changes by itself is left out (see `noise.ts`) and always
 * counted: the result says how many differences it does not show, of which
 * kind, with examples. `raw` leaves nothing out.
 *
 * The result is plain data. The CLI prints it, the dashboard and the desktop
 * app draw it.
 */
import { htmlLines, lineKey, textLines, type DiffLine } from './lines.js';
import { normalForm, tagParts, type NoiseKind } from './noise.js';
import { diffSequence, intern } from './sequence.js';

export type { NoiseKind } from './noise.js';

export type DiffView = 'text' | 'html';

export interface PageDiffOptions {
  /** Default `text` */
  view?: DiffView;
  /** Show every difference, noise included. Default false. */
  raw?: boolean;
  /** Unchanged lines around each change. Default 3. */
  context?: number;
  /** Most rows returned; 0 for all. Default 5,000. The rest is counted in `omittedRows`. */
  maxRows?: number;
  /**
   * Only these rows, unfolded: how a reader opens the unchanged lines a hunk
   * skipped, which start at `hunk.from - hunk.skipped`. `context` and
   * `maxRows` then do not apply; the counts are of the whole page as ever.
   */
  range?: { from: number; count: number };
}

/** A run of characters in a changed line, and whether the other side lacks it */
export interface DiffPart {
  text: string;
  changed: boolean;
  /** Differs from the other side, but by noise only (never with `raw`) */
  noise?: true;
}

/** One side of a row */
export interface DiffCell {
  /** `html`: line in the served file. `text`: number of the block. From 1. */
  line: number;
  text: string;
  /** `text` view: the element the block stands in, e.g. `h2` */
  tag?: string;
  /** Only on a `changed` row: `text` in parts, joined they are `text` */
  parts?: DiffPart[];
  /** Characters left out of a very long line; `…` marks where */
  clipped?: number;
}

/** A row of the side-by-side view; a side without a cell is empty */
export interface DiffRow {
  type: 'same' | 'changed' | 'added' | 'removed';
  before?: DiffCell;
  after?: DiffCell;
  /** On a `same` row: the two sides differ by noise only */
  noise?: true;
}

export interface DiffHunk {
  /** Unchanged lines between the hunk before this one, or the page's start, and this one */
  skipped: number;
  /** Place of its first row among all rows of the page, from 0 */
  from: number;
  rows: DiffRow[];
}

export interface NoiseSample {
  kinds: NoiseKind[];
  before: string;
  after: string;
}

export interface PageDiff {
  view: DiffView;
  raw: boolean;
  /** The two documents are the same, byte for byte */
  identical: boolean;
  /** Something changed that is not noise (with `raw`: anything) */
  changed: boolean;
  /** Lines */
  summary: { added: number; removed: number; changed: number; unchanged: number };
  /** Differences left out because a build or a request makes them; always 0 with `raw` */
  noise: {
    hidden: number;
    /** Lines by kind; a line can have several */
    kinds: Partial<Record<NoiseKind, number>>;
    samples: NoiseSample[];
  };
  hunks: DiffHunk[];
  /** Unchanged lines after the last hunk */
  skippedAfter: number;
  /** Rows past `maxRows` */
  omittedRows: number;
  /**
   * `block`: part of the page changed too much to compare line by line, and is
   * given as one removed and one added block. `notice` says so in words.
   */
  granularity: 'line' | 'block';
  /** What the reader should know about this diff; null when there is nothing */
  notice: string | null;
}

const DEFAULT_CONTEXT = 3;
const DEFAULT_MAX_ROWS = 5000;
const MAX_SAMPLES = 10;
const MAX_CELL = 2000;
/** Words compared inside one changed line */
const MAX_WORDS = 3000;
/** Largest block of removed and added lines paired by likeness; a larger one is paired in order */
const MAX_PAIRING = 60;

export function diffPages(before: string, after: string, options: PageDiffOptions = {}): PageDiff {
  const { view = 'text', raw = false, context = DEFAULT_CONTEXT } = options;
  const maxRows = options.maxRows === 0 ? Infinity : (options.maxRows ?? DEFAULT_MAX_ROWS);
  const result: PageDiff = {
    view,
    raw,
    identical: before === after,
    changed: false,
    summary: { added: 0, removed: 0, changed: 0, unchanged: 0 },
    noise: { hidden: 0, kinds: {}, samples: [] },
    hunks: [],
    skippedAfter: 0,
    omittedRows: 0,
    granularity: 'line',
    notice: null,
  };
  const cut = view === 'html' ? htmlLines : textLines;
  const old = withoutBlanks(cut(before), raw);
  const now = before === after ? old : withoutBlanks(cut(after), raw);
  if (before === after) {
    result.summary.unchanged = old.length;
    if (options.range) slice(result, old.map((line) => ({ type: 'same', before: cell(line), after: cell(line) })), options.range);
    else result.skippedAfter = old.length;
    return result;
  }

  const keyOf = (line: DiffLine) => (raw ? line.raw : lineKey(line));
  const [a, b] = intern(old.map(keyOf), now.map(keyOf)) as [Int32Array, Int32Array];
  const { matches, coarseGaps } = diffSequence(a, b);

  const rows: DiffRow[] = [];
  const { summary } = result;
  let i = 0;
  let j = 0;
  for (const match of [...matches, { before: old.length, after: now.length, length: 0 }]) {
    for (const row of changedRows(old.slice(i, match.before), now.slice(j, match.after), raw)) {
      summary[row.type as 'added' | 'removed' | 'changed']++;
      rows.push(row);
    }
    for (let n = 0; n < match.length; n++) {
      const [x, y] = [old[match.before + n]!, now[match.after + n]!];
      const noise = x.raw !== y.raw;
      if (noise) countNoise(result, x, y);
      summary.unchanged++;
      rows.push({ type: 'same', before: cell(x), after: cell(y), ...(noise && { noise: true as const }) });
    }
    i = match.before + match.length;
    j = match.after + match.length;
  }
  result.changed = summary.added + summary.removed + summary.changed > 0;
  if (options.range) slice(result, rows, options.range);
  else fold(result, rows, Math.max(0, context), maxRows);

  const notices: string[] = [];
  if (coarseGaps > 0) {
    result.granularity = 'block';
    notices.push(
      `${coarseGaps === 1 ? 'Part' : `${coarseGaps} parts`} of the page changed too much to compare line by line and ${coarseGaps === 1 ? 'is' : 'are'} shown as replaced.`
    );
  }
  if (result.omittedRows > 0) notices.push(`${result.omittedRows} more rows are not shown.`);
  if (!result.changed) {
    if (result.noise.hidden > 0) notices.push('Only values that change with every build or request differ.');
    else if (view === 'text') notices.push('The visible text is the same; the HTML differs.');
  }
  result.notice = notices.length > 0 ? notices.join(' ') : null;
  return result;
}

/** Blank lines between elements are layout; only `raw` compares them */
function withoutBlanks(lines: DiffLine[], raw: boolean): DiffLine[] {
  return raw ? lines : lines.filter((line) => line.raw.trim() !== '');
}

function countNoise(result: PageDiff, before: DiffLine, after: DiffLine): void {
  const kinds = noiseKinds(before, after);
  result.noise.hidden++;
  for (const kind of kinds) result.noise.kinds[kind] = (result.noise.kinds[kind] ?? 0) + 1;
  // One example of each kind before a second of any
  const { samples } = result.noise;
  const known = kinds.every((kind) => samples.some((sample) => sample.kinds.includes(kind)));
  if (samples.length >= MAX_SAMPLES || (known && samples.length >= MAX_SAMPLES / 2)) return;
  const [x, y] = [before.raw.trim(), after.raw.trim()];
  const from = Math.max(0, firstDifference(x, y) - 100);
  const clip = (text: string) => (from > 0 ? '…' : '') + text.slice(from, from + 300) + (text.length > from + 300 ? '…' : '');
  samples.push({ kinds, before: clip(x), after: clip(y) });
}

/** Which kinds of noise two lines with one normal form differ by */
function noiseKinds(before: DiffLine, after: DiffLine): NoiseKind[] {
  const values = (line: DiffLine) => {
    const found = new Map<NoiseKind, string>();
    lineKey(line, (kind, value) => found.set(kind, `${found.get(kind) ?? ''}\n${value}`));
    return found;
  };
  const [x, y] = [values(before), values(after)];
  const kinds = [...new Set([...x.keys(), ...y.keys()])].filter((kind) => x.get(kind) !== y.get(kind));
  return kinds.length > 0 ? kinds : ['formatting'];
}

function firstDifference(a: string, b: string): number {
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  return at;
}

/** Lines of one page, for reading it: `total` is how many there are, or how many hold `search` */
export interface PageLines {
  view: DiffView;
  total: number;
  /** Place of the first line given among them, from 0 */
  from: number;
  lines: DiffCell[];
}

/** One page cut into the lines a diff compares, a slice at a time; with `search`, the lines that hold that text */
export function pageLines(html: string, options: { view?: DiffView; from?: number; count?: number; search?: string } = {}): PageLines {
  const { view = 'text', from = 0, count = 1000 } = options;
  const wanted = options.search?.toLocaleLowerCase();
  const lines = withoutBlanks((view === 'html' ? htmlLines : textLines)(html), false);
  const found = wanted ? lines.filter((line) => line.raw.toLocaleLowerCase().includes(wanted)) : lines;
  return {
    view,
    total: found.length,
    from,
    lines: found.slice(from, from + count).map((line) => cell(line, undefined, wanted ? line.raw.trim().toLocaleLowerCase().indexOf(wanted) : 0)),
  };
}

/** A line's text as shown, around `focus` when it is too long to show whole */
function cell(line: DiffLine, parts?: DiffPart[], focus = 0): DiffCell {
  const text = line.raw.trim();
  const base = { line: line.number, ...(line.tag !== undefined && { tag: line.tag }) };
  if (text.length <= MAX_CELL) return { ...base, text, ...(parts && { parts }) };
  const from = Math.max(0, Math.min(focus - 200, text.length - MAX_CELL));
  const shown = text.slice(from, from + MAX_CELL);
  return { ...base, text: `${from > 0 ? '…' : ''}${shown}${from + MAX_CELL < text.length ? '…' : ''}`, clipped: text.length - MAX_CELL };
}

/** Removed and added lines side by side: a line and its edited form share a row */
function changedRows(removed: DiffLine[], added: DiffLine[], raw: boolean): DiffRow[] {
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...pairs(removed, added), [removed.length, added.length] as const]) {
    while (i < x) rows.push({ type: 'removed', before: cell(removed[i++]!) });
    while (j < y) rows.push({ type: 'added', after: cell(added[j++]!) });
    if (i === removed.length && j === added.length) break;
    rows.push(changedRow(removed[i++]!, added[j++]!, raw));
  }
  return rows;
}

const words = (text: string): string[] => text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

/** Which removed line became which added one, in order on both sides */
function pairs(removed: DiffLine[], added: DiffLine[]): Array<readonly [number, number]> {
  const [n, m] = [removed.length, added.length];
  if (n === 0 || m === 0) return [];
  if (n > MAX_PAIRING || m > MAX_PAIRING) {
    return n === m ? removed.map((_, i) => [i, i] as const) : [];
  }
  const bags = [removed, added].map((lines) => lines.map((line) => new Set(words(line.raw.slice(0, MAX_CELL)).filter((word) => /[\p{L}\p{N}]/u.test(word)))));
  const alike = (i: number, j: number): number => {
    const [x, y] = [bags[0]![i]!, bags[1]![j]!];
    if (x.size + y.size === 0) return removed[i]!.raw.trim() === added[j]!.raw.trim() ? 1 : 0;
    let shared = 0;
    for (const word of x) if (y.has(word)) shared++;
    const likeness = (2 * shared) / (x.size + y.size);
    return likeness >= 0.3 ? likeness : 0;
  };
  // The pairing with the most likeness in total, lines staying in order
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const likeness = Array.from({ length: n }, (_, i) => Float64Array.from({ length: m }, (_, j) => alike(i, j)));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const paired = likeness[i]![j]! > 0 ? likeness[i]![j]! + best[i + 1]![j + 1]! : 0;
      best[i]![j] = Math.max(paired, best[i + 1]![j]!, best[i]![j + 1]!);
    }
  }
  const found: Array<readonly [number, number]> = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (best[i]![j] === best[i + 1]![j]) i++;
    else if (best[i]![j] === best[i]![j + 1]) j++;
    else found.push([i++, j++]);
  }
  // One line for one line is an edit, however little is left of it
  return found.length === 0 && n === 1 && m === 1 && removed[0]!.tag === added[0]!.tag && removed[0]!.tag !== undefined ? [[0, 0]] : found;
}

function changedRow(before: DiffLine, after: DiffLine, raw: boolean): DiffRow {
  const [x, y] = [before.raw.trim(), after.raw.trim()];
  const focus = firstDifference(x, y);
  // `raw` can find two lines different by the space around them alone
  if (x === y) return { type: 'changed', before: cell({ ...before, raw: visible(before.raw) }), after: cell({ ...after, raw: visible(after.raw) }) };
  const [old, now] = [words(x), words(y)];
  if (Math.max(x.length, y.length) > MAX_CELL || old.length > MAX_WORDS || now.length > MAX_WORDS) {
    return { type: 'changed', before: cell(before, undefined, focus), after: cell(after, undefined, focus) };
  }
  const [left, right] = changedParts(before, after, raw);
  return { type: 'changed', before: cell(before, left), after: cell(after, right) };
}

interface Token {
  text: string;
  key: string;
}

/** A line's elements, attributes and texts, each with its normal form; joined, the texts are the line, trimmed */
function tokensOf(line: DiffLine): Token[] {
  const tokens = line.pieces.flatMap(({ text, type }) => (type === 'tag' ? tagParts(text) : [{ text, key: normalForm(text, type) }]));
  while (tokens.length > 0 && tokens[0]!.text.trim() === '') tokens.shift();
  while (tokens.length > 0 && tokens[tokens.length - 1]!.text.trim() === '') tokens.pop();
  if (tokens.length === 0) return tokens;
  tokens[0]!.text = tokens[0]!.text.trimStart();
  tokens[tokens.length - 1]!.text = tokens[tokens.length - 1]!.text.trimEnd();
  return tokens;
}

/** The two sides in parts: what stayed, what changed, and what only a build or a request made differ */
function changedParts(before: DiffLine, after: DiffLine, raw: boolean): [DiffPart[], DiffPart[]] {
  const sides: [DiffPart[], DiffPart[]] = [[], []];
  const add = (side: 0 | 1, text: string, changed: boolean, noise = false) => {
    if (text === '') return;
    const parts = sides[side];
    const last = parts[parts.length - 1];
    if (last && last.changed === changed && !!last.noise === noise) last.text += text;
    else parts.push({ text, changed, ...(noise && { noise: true as const }) });
  };
  const compare = (old: Token[], now: Token[], unmatched: (old: Token[], now: Token[]) => void) => {
    const [a, b] = intern(old.map((one) => one.key), now.map((one) => one.key)) as [Int32Array, Int32Array];
    let i = 0;
    let j = 0;
    for (const match of [...diffSequence(a, b, 2_000_000).matches, { before: old.length, after: now.length, length: 0 }]) {
      unmatched(old.slice(i, match.before), now.slice(j, match.after));
      for (let n = 0; n < match.length; n++) {
        const [x, y] = [old[match.before + n]!.text, now[match.after + n]!.text];
        add(0, x, false, x !== y);
        add(1, y, false, x !== y);
      }
      i = match.before + match.length;
      j = match.after + match.length;
    }
  };
  const byWord = (old: Token[], now: Token[]) => {
    const [x, y] = [old, now].map((tokens) => words(tokens.map((one) => one.text).join('')).map((text) => ({ text, key: text })));
    compare(x!, y!, (gone, come) => {
      for (const one of gone) add(0, one.text, true);
      for (const one of come) add(1, one.text, true);
    });
  };
  if (raw || before.tag !== undefined) byWord([{ text: before.raw.trim(), key: '' }], [{ text: after.raw.trim(), key: '' }]);
  else compare(tokensOf(before), tokensOf(after), byWord);
  return sides;
}

/** Spaces made visible, for a line whose only change is one */
function visible(text: string): string {
  const show = (space: string) => space.replace(/\r/g, '␍').replace(/\n/g, '⏎').replace(/\t/g, '⇥').replace(/ /g, '·');
  return text.replace(/^\s+|\s+$/g, show);
}

/** The rows asked for, as one hunk */
function slice(result: PageDiff, rows: DiffRow[], { from, count }: { from: number; count: number }): void {
  const picked = rows.slice(from, from + count);
  if (picked.length > 0) result.hunks.push({ skipped: 0, from, rows: picked });
}

/** Keep the changed rows with their surroundings, and count what is folded away */
function fold(result: PageDiff, rows: DiffRow[], context: number, maxRows: number): void {
  const shown = new Uint8Array(rows.length);
  rows.forEach((row, i) => {
    if (row.type !== 'same') shown.fill(1, Math.max(0, i - context), i + context + 1);
  });
  let hunk: DiffHunk | undefined;
  let skipped = 0;
  let room = maxRows;
  rows.forEach((row, i) => {
    if (!shown[i]) {
      skipped++;
      hunk = undefined;
    } else if (room <= 0) result.omittedRows++;
    else {
      if (!hunk) result.hunks.push((hunk = { skipped, from: i, rows: [] }));
      skipped = 0;
      hunk.rows.push(row);
      room--;
    }
  });
  result.skippedAfter = skipped;
}
