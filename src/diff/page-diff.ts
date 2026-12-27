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
import { generatedNames } from './generated-names.js';
import { htmlLines, lineKey, textLines, type DiffLine, type TextBlock, type TextLink } from './lines.js';
import { normalForm, plainHref, tagParts, type NoiseKind, type NoiseListener } from './noise.js';
import { separateSheets, settleMoved } from './moved-styles.js';
import { diffSequence, intern, type SequenceDiff } from './sequence.js';

export type { NoiseKind } from './noise.js';
export type { BlockKind, TextBlock } from './lines.js';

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
  /**
   * `text` view, for drawing the page as a page. Default false. With it
   * - cells have `block` (heading, list item, …) and `spans` (links, changed words),
   *   rows have `change` and `differs`;
   * - a block whose words stayed but whose link targets or heading level did not
   *   is a `changed` row, and counted as one;
   * - the alternative text of each image is a block of its own;
   * - a cell holds up to 20,000 characters instead of 2,000.
   *
   * Without it such blocks are `same` rows, and `notShown` counts them.
   */
  rich?: boolean;
  /**
   * Every row of the page in one hunk, also when nothing changed, and every
   * line uncut: for a reader that folds and searches on its own. Default
   * false. `context` and `maxRows` then do not apply.
   */
  whole?: boolean;
  /** The two pages' addresses, to make their links absolute */
  addresses?: { before?: string; after?: string };
}

/** A run of characters in a changed line, and whether the other side lacks it */
export interface DiffPart {
  text: string;
  changed: boolean;
  /** Differs from the other side, but by noise only (never with `raw`) */
  noise?: true;
}

/**
 * A run of characters in a block of text, to draw as it is. Page content is
 * untrusted: make a link only of an `http:`, `https:`, `mailto:` or `tel:` target.
 */
export interface DiffSpan {
  text: string;
  /** The target of the link it is part of, absolute; the link may go on in the next span */
  href?: string;
  /** Words the other side lacks */
  changed?: true;
  /** Differs from the other side, but by noise only */
  noise?: true;
  /** The other side does not link here at this place: a new, removed or altered target */
  hrefChanged?: true;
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
  /** With `rich`: what the block is. The two sides of a row can differ in it. */
  block?: TextBlock;
  /** With `rich`: `text` in runs, joined they are `text`. Absent when it is one plain run. */
  spans?: DiffSpan[];
}

/** A row of the side-by-side view; a side without a cell is empty */
export interface DiffRow {
  type: 'same' | 'changed' | 'added' | 'removed';
  before?: DiffCell;
  after?: DiffCell;
  /** On a `same` row: the two sides differ by noise only */
  noise?: true;
  /** With `rich`, on every row that is not `same`: the `ordinal` of its change */
  change?: number;
  /** With `rich`, on a `changed` row: in what the two sides differ */
  differs?: DiffAspect[];
}

/** `text`: the words. `link`: a link's target. `heading`: the level, or whether it is a heading at all. */
export type DiffAspect = 'text' | 'link' | 'heading';

/** Where a change stands on one side */
export interface ChangeSide {
  /** `line` of its first cell; with `count` 0, of the last cell before the change, 0 at the page's start */
  line: number;
  /** Cells it takes up on this side */
  count: number;
}

/**
 * One stop of "next change": neighbouring rows that are not `same`. All of a
 * page's changes are given, also those in rows past `maxRows`.
 */
export interface DiffChange {
  /** The same in every answer about one pair of pages with one `view`, `raw` and `rich`, whatever is folded */
  id: string;
  /** From 1, in the order of the page */
  ordinal: number;
  /** `changed` also when it has rows of more than one type; see the counts */
  type: 'changed' | 'added' | 'removed';
  /** Place of its first row among all rows of the page, from 0, as in `DiffHunk.from` */
  from: number;
  /** Rows it takes up */
  rows: number;
  /** Rows by type; their sum is `rows` */
  added: number;
  removed: number;
  changed: number;
  before: ChangeSide;
  after: ChangeSide;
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
  /** The page's size: `rows` in the side-by-side view, folded ones too, and cells on each side */
  totals: { rows: number; before: number; after: number };
  /** Words on one side only, in all changed, added and removed rows */
  words: { added: number; removed: number };
  changes: DiffChange[];
  /** Whether `rich` applied: always false in the `html` view */
  rich: boolean;
  /**
   * `text` view without `rich`: blocks among the `same` ones whose link targets
   * or heading level changed. With `rich` they are changes, and this is 0.
   */
  notShown: number;
  /** Differences left out because a build or a request makes them; always 0 with `raw` */
  noise: {
    /** Lines, or blocks of text, that differ by noise only */
    hidden: number;
    /** What is hidden in them, a line counted once for each kind it has: the sum of `kinds` */
    differences: number;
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
/** The same two limits with `rich`, whose reader searches and reads whole blocks */
const RICH_CELL = 20_000;
const RICH_WORDS = 10_000;
/** Largest block of removed and added lines paired by likeness; a larger one is paired in order */
const MAX_PAIRING = 60;

export function diffPages(before: string, after: string, options: PageDiffOptions = {}): PageDiff {
  const { view = 'text', raw = false, context = DEFAULT_CONTEXT } = options;
  const maxRows = options.maxRows === 0 ? Infinity : (options.maxRows ?? DEFAULT_MAX_ROWS);
  const rich = view === 'text' && options.rich === true;
  const whole = options.whole === true && !options.range;
  const mode: Mode = { raw, rich, whole };
  const range = whole ? { from: 0, count: Infinity } : options.range;
  const result: PageDiff = {
    view,
    raw,
    identical: before === after,
    changed: false,
    summary: { added: 0, removed: 0, changed: 0, unchanged: 0 },
    totals: { rows: 0, before: 0, after: 0 },
    words: { added: 0, removed: 0 },
    changes: [],
    rich,
    notShown: 0,
    noise: { hidden: 0, differences: 0, kinds: {}, samples: [] },
    hunks: [],
    skippedAfter: 0,
    omittedRows: 0,
    granularity: 'line',
    notice: null,
  };
  const { addresses = {} } = options;
  const cut = (html: string, url: string | undefined) =>
    withoutBlanks(view === 'html' ? (raw ? htmlLines(html) : separateSheets(htmlLines(html))) : textLines(html, { images: rich, ...(url !== undefined && { url }) }), raw);
  let old = cut(before, addresses.before);
  const now = before === after ? old : cut(after, addresses.after);
  result.totals = { rows: old.length, before: old.length, after: now.length };
  if (before === after) {
    result.summary.unchanged = old.length;
    if (range) {
      const { from, count } = range;
      const rows = old.slice(from, from + count).map((line): DiffRow => ({ type: 'same', before: cell(line, mode), after: cell(line, mode) }));
      if (rows.length > 0) result.hunks.push({ skipped: 0, from, rows });
    } else result.skippedAfter = old.length;
    return result;
  }
  const generated = view === 'html' && !raw ? generatedNames(old, now) : undefined;
  if (generated) {
    for (const line of old) line.generated = generated[0];
    for (const line of now) line.generated = generated[1];
  }
  if (view === 'html' && !raw) old = settleMoved(old, now);

  const { matches, coarseGaps } = align(old, now, mode);

  const rows: DiffRow[] = [];
  const { summary } = result;
  const targets = view === 'text' ? targetReader(raw) : undefined;
  let i = 0;
  let j = 0;
  for (const match of [...matches, { before: old.length, after: now.length, length: 0 }]) {
    for (const row of changedRows(old.slice(i, match.before), now.slice(j, match.after), mode, targets, result.words)) {
      summary[row.type as 'added' | 'removed' | 'changed']++;
      rows.push(row);
    }
    for (let n = 0; n < match.length; n++) {
      const [x, y] = [old[match.before + n]!, now[match.after + n]!];
      const moved = targets?.(x, y);
      const releveled = x.block?.level !== y.block?.level;
      if ((moved?.changed || releveled) && rich) {
        summary.changed++;
        rows.push(changedRow(x, y, mode, targets));
        continue;
      }
      if (moved?.changed || releveled) result.notShown++;
      const noise = x.raw !== y.raw || x.moved || (rich && moved?.noise === true);
      if (noise) countNoise(result, x, y);
      summary.unchanged++;
      rows.push({ type: 'same', before: cell(x, mode), after: cell(y, mode), ...(noise && { noise: true as const }) });
    }
    i = match.before + match.length;
    j = match.after + match.length;
  }
  result.changed = summary.added + summary.removed + summary.changed > 0;
  result.totals.rows = rows.length;
  result.changes = listChanges(rows, rich);
  if (range) slice(result, rows, range);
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
    else if (view === 'text') notices.push(`The visible text is the same${rich ? ', and so are its links and headings' : ''}; the HTML differs.`);
  }
  result.notice = notices.length > 0 ? notices.join(' ') : null;
  return result;
}

interface Mode {
  raw: boolean;
  rich: boolean;
  /** Lines are given uncut */
  whole: boolean;
}

/** Which lines stayed. With `rich`, blocks that kept links and level too are matched before those that only kept their words. */
function align(old: DiffLine[], now: DiffLine[], { raw, rich }: Mode): SequenceDiff {
  const keyOf = (line: DiffLine) => (raw ? line.raw : lineKey(line));
  if (!rich) {
    const [a, b] = intern(old.map(keyOf), now.map(keyOf)) as [Int32Array, Int32Array];
    return diffSequence(a, b);
  }
  // An image's text is never the same as text on the page
  const wordsOf = (line: DiffLine) => (line.block!.kind === 'image' ? `\u0001${keyOf(line)}` : keyOf(line));
  const [oldWords, nowWords] = [old.map(wordsOf), now.map(wordsOf)];
  const whole = (lines: DiffLine[], keys: string[]) =>
    lines.map(({ block, links }, i) => (links || block!.level ? `${keys[i]}\u0002${block!.level ?? ''}\u0002${links?.map((link) => link.href).join('\u0002') ?? ''}` : keys[i]!));
  const [a, b] = intern(oldWords, nowWords) as [Int32Array, Int32Array];
  const [x, y] = intern(whole(old, oldWords), whole(now, nowWords)) as [Int32Array, Int32Array];

  const matches: SequenceDiff['matches'] = [];
  let coarseGaps = 0;
  let i = 0;
  let j = 0;
  for (const match of [...diffSequence(x, y).matches, { before: old.length, after: now.length, length: 0 }]) {
    if (match.before > i && match.after > j) {
      const inner = diffSequence(a.subarray(i, match.before), b.subarray(j, match.after));
      coarseGaps += inner.coarseGaps;
      for (const one of inner.matches) matches.push({ before: i + one.before, after: j + one.after, length: one.length });
    }
    if (match.length > 0) matches.push(match);
    i = match.before + match.length;
    j = match.after + match.length;
  }
  return { matches, coarseGaps };
}

/** What became of the link targets between two forms of a block */
interface Targets {
  changed: boolean;
  /** They differ, but by noise only */
  noise: boolean;
  /** Links whose target the other side lacks, by their place in `links` */
  before: Set<number>;
  after: Set<number>;
}

const NO_LINKS: TextLink[] = [];

/** Compares the link targets of two blocks; undefined when they are the same */
function targetReader(raw: boolean): (before: DiffLine, after: DiffLine) => Targets | undefined {
  const plain = new Map<string, string>();
  const keyOf = ({ href }: TextLink) => {
    if (raw) return href;
    let key = plain.get(href);
    if (key === undefined) plain.set(href, (key = plainHref(href)));
    return key;
  };
  return ({ links: old = NO_LINKS }, { links: now = NO_LINKS }) => {
    if (old.length === now.length && old.every((link, i) => link.href === now[i]!.href)) return undefined;
    const [a, b] = intern(old.map(keyOf), now.map(keyOf)) as [Int32Array, Int32Array];
    const [before, after] = [new Set(old.keys()), new Set(now.keys())];
    for (const match of diffSequence(a, b, 2_000_000).matches) {
      for (let n = 0; n < match.length; n++) {
        before.delete(match.before + n);
        after.delete(match.after + n);
      }
    }
    const changed = before.size + after.size > 0;
    return { changed, noise: !changed, before, after };
  };
}

type TargetReader = ReturnType<typeof targetReader>;

/** Runs of rows that are not `same`, numbered; with `mark` each row is told its number */
function listChanges(rows: DiffRow[], mark: boolean): DiffChange[] {
  const changes: DiffChange[] = [];
  let open: DiffChange | undefined;
  let [before, after] = [0, 0];
  rows.forEach((row, i) => {
    if (row.type === 'same') open = undefined;
    else {
      if (!open) {
        const ordinal = changes.length + 1;
        open = { id: `row-${i}`, ordinal, type: row.type, from: i, rows: 0, added: 0, removed: 0, changed: 0, before: { line: before, count: 0 }, after: { line: after, count: 0 } };
        changes.push(open);
      }
      if (row.before && open.before.count++ === 0) open.before.line = row.before.line;
      if (row.after && open.after.count++ === 0) open.after.line = row.after.line;
      open.rows++;
      open[row.type]++;
      if (row.type !== open.type) open.type = 'changed';
      if (mark) row.change = open.ordinal;
    }
    before = row.before?.line ?? before;
    after = row.after?.line ?? after;
  });
  return changes;
}

const wordsIn = (text: string): string[] => text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];
const countWords = (text: string): number => wordsIn(text).length;

/** Blank lines between elements are layout; only `raw` compares them */
function withoutBlanks(lines: DiffLine[], raw: boolean): DiffLine[] {
  return raw ? lines : lines.filter((line) => line.raw.trim() !== '');
}

function countNoise(result: PageDiff, before: DiffLine, after: DiffLine): void {
  const kinds = noiseKinds(before, after);
  result.noise.hidden++;
  result.noise.differences += kinds.length;
  for (const kind of kinds) result.noise.kinds[kind] = (result.noise.kinds[kind] ?? 0) + 1;
  // One example of each kind before a second of any
  const { samples } = result.noise;
  const known = kinds.every((kind) => samples.some((sample) => sample.kinds.includes(kind)));
  if (samples.length >= MAX_SAMPLES || (known && samples.length >= MAX_SAMPLES / 2)) return;
  // Blocks with the same words differ in their links
  const whole = (line: DiffLine) => (before.raw === after.raw ? [line.raw, ...(line.links ?? NO_LINKS).map((link) => link.href)].join(' ') : line.raw).trim();
  const [x, y] = [whole(before), whole(after)];
  const from = Math.max(0, firstDifference(x, y) - 100);
  const clip = (text: string) => (from > 0 ? '…' : '') + text.slice(from, from + 300) + (text.length > from + 300 ? '…' : '');
  samples.push({ kinds, before: clip(x), after: clip(y) });
}

/** Which kinds of noise two lines with one normal form differ by */
function noiseKinds(before: DiffLine, after: DiffLine): NoiseKind[] {
  const values = (line: DiffLine) => {
    const found = new Map<NoiseKind, string>();
    const note: NoiseListener = (kind, value) => found.set(kind, `${found.get(kind) ?? ''}\n${value}`);
    lineKey(line, note);
    if (before.raw === after.raw) for (const { href } of line.links ?? NO_LINKS) plainHref(href, note);
    return found;
  };
  const [x, y] = [values(before), values(after)];
  const kinds = [...new Set([...x.keys(), ...y.keys()])].filter((kind) => x.get(kind) !== y.get(kind));
  if (before.moved) kinds.push('moved-style');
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

export interface PageLinesOptions {
  view?: DiffView;
  from?: number;
  count?: number;
  search?: string;
  /** Lines uncut; in the `text` view with what `rich` gives a diff: `block`, `spans`, and images by their text */
  rich?: boolean;
  /** The page's address, to make its links absolute */
  address?: string;
}

/** One page cut into the lines a diff compares, a slice at a time; with `search`, the lines that hold that text */
export function pageLines(html: string, options: PageLinesOptions = {}): PageLines {
  const { view = 'text', from = 0, count = 1000, rich = false, address } = options;
  const wanted = options.search?.toLocaleLowerCase();
  const mode: Mode = { raw: false, rich: rich && view === 'text', whole: rich };
  const lines = withoutBlanks(view === 'html' ? htmlLines(html) : textLines(html, { images: rich, ...(address !== undefined && { url: address }) }), false);
  const found = wanted ? lines.filter((line) => line.raw.toLocaleLowerCase().includes(wanted)) : lines;
  return {
    view,
    total: found.length,
    from,
    lines: found.slice(from, from + count).map((line) => cell(line, mode, undefined, wanted ? line.raw.trim().toLocaleLowerCase().indexOf(wanted) : 0)),
  };
}

/** A line's text as shown, around `focus` when it is too long to show whole; `moved` are its links with a changed target */
function cell(line: DiffLine, { rich, whole }: Mode, parts?: DiffPart[], focus = 0, moved?: Set<number>): DiffCell {
  const text = line.raw.trim();
  const most = whole ? Infinity : rich ? RICH_CELL : MAX_CELL;
  const base = { line: line.number, ...(line.tag !== undefined && { tag: line.tag }) };
  const from = whole ? 0 : Math.max(0, Math.min(focus - 200, text.length - most));
  const to = Math.min(text.length, from + most);
  const spans = rich ? spansOf(text, from, to, parts, line.links, moved) : undefined;
  const more = { ...(rich && { block: line.block! }), ...(spans && { spans }) };
  if (text.length <= most) return { ...base, text, ...(parts && { parts }), ...more };
  return { ...base, text: `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`, clipped: text.length - most, ...more };
}

/** The characters `from` to `to` of a block, cut wherever a link or a change starts or ends; undefined for one plain run */
function spansOf(text: string, from: number, to: number, parts: DiffPart[] = [], links: TextLink[] = NO_LINKS, moved?: Set<number>): DiffSpan[] | undefined {
  if (links.length === 0 && !parts.some((part) => part.changed || part.noise)) return undefined;
  const spans: DiffSpan[] = [];
  let part = 0;
  let partEnd = parts[0]?.text.length ?? text.length;
  let link = 0;
  for (let at = from; at < to; ) {
    while (partEnd <= at && part < parts.length - 1) partEnd += parts[++part]!.text.length;
    while (link < links.length && links[link]!.to <= at) link++;
    const next = links[link];
    const inside = next !== undefined && next.from <= at;
    const end = Math.min(to, partEnd > at ? partEnd : to, next ? (inside ? next.to : next.from) : to);
    spans.push({
      text: text.slice(at, end),
      ...(inside && { href: next.href }),
      ...(parts[part]?.changed && { changed: true as const }),
      ...(parts[part]?.noise && { noise: true as const }),
      ...(inside && moved?.has(link) && { hrefChanged: true as const }),
    });
    at = end;
  }
  if (from > 0) spans.unshift({ text: '…' });
  if (to < text.length) spans.push({ text: '…' });
  return spans;
}

/** Removed and added lines side by side: a line and its edited form share a row */
function changedRows(removed: DiffLine[], added: DiffLine[], mode: Mode, targets: TargetReader | undefined, total: PageDiff['words']): DiffRow[] {
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...pairs(removed, added, mode.rich), [removed.length, added.length] as const]) {
    while (i < x) {
      total.removed += countWords(removed[i]!.raw);
      rows.push({ type: 'removed', before: cell(removed[i++]!, mode) });
    }
    while (j < y) {
      total.added += countWords(added[j]!.raw);
      rows.push({ type: 'added', after: cell(added[j++]!, mode) });
    }
    if (i === removed.length && j === added.length) break;
    const [old, now] = [removed[i++]!, added[j++]!];
    const row = changedRow(old, now, mode, targets);
    const edited = (parts: DiffPart[]) => parts.reduce((n, part) => n + (part.changed ? countWords(part.text) : 0), 0);
    if (row.before!.parts && row.after!.parts) {
      total.removed += edited(row.before!.parts);
      total.added += edited(row.after!.parts);
    } else {
      // Too long to compare word by word: the words each side has more of
      const left = new Map<string, number>();
      for (const word of wordsIn(old.raw)) left.set(word, (left.get(word) ?? 0) + 1);
      for (const word of wordsIn(now.raw)) {
        const n = left.get(word) ?? 0;
        if (n > 0) left.set(word, n - 1);
        else total.added++;
      }
      for (const n of left.values()) total.removed += n;
    }
    rows.push(row);
  }
  return rows;
}

const words = (text: string): string[] => text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

/** Which removed line became which added one, in order on both sides */
function pairs(removed: DiffLine[], added: DiffLine[], rich: boolean): Array<readonly [number, number]> {
  const [n, m] = [removed.length, added.length];
  if (n === 0 || m === 0) return [];
  if (n > MAX_PAIRING || m > MAX_PAIRING) {
    return n === m ? removed.map((_, i) => [i, i] as const) : [];
  }
  const bags = [removed, added].map((lines) => lines.map((line) => new Set(words(line.raw.slice(0, MAX_CELL)).filter((word) => /[\p{L}\p{N}]/u.test(word)))));
  const alike = (i: number, j: number): number => {
    const [x, y] = [bags[0]![i]!, bags[1]![j]!];
    if ((removed[i]!.block?.kind === 'image') !== (added[j]!.block?.kind === 'image')) return 0;
    if (x.size + y.size === 0) return removed[i]!.raw.trim() === added[j]!.raw.trim() ? 1 : 0;
    let shared = 0;
    for (const word of x) if (y.has(word)) shared++;
    const likeness = (2 * shared) / (x.size + y.size);
    if (likeness >= 0.3) return likeness;
    // A page's main heading written anew is still its main heading
    return rich && removed[i]!.block?.level === 1 && added[j]!.block?.level === 1 ? 0.01 : 0;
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

function changedRow(before: DiffLine, after: DiffLine, mode: Mode, targets?: TargetReader): DiffRow {
  const { raw, rich } = mode;
  const long = rich || mode.whole;
  const [x, y] = [before.raw.trim(), after.raw.trim()];
  const focus = firstDifference(x, y);
  const moved = rich ? targets?.(before, after) : undefined;
  const reworded = raw ? x !== y : lineKey(before) !== lineKey(after);
  const row = (left?: DiffPart[], right?: DiffPart[]): DiffRow => ({
    type: 'changed',
    before: cell(before, mode, left, focus, moved?.before),
    after: cell(after, mode, right, focus, moved?.after),
    ...(rich && {
      differs: [
        ...(reworded ? (['text'] as const) : []),
        ...(moved?.changed ? (['link'] as const) : []),
        ...(before.block?.level !== after.block?.level ? (['heading'] as const) : []),
      ],
    }),
  });
  if (rich && !reworded) return row();
  if (x === y) {
    // `raw` can find two lines different by the space around them alone
    return { type: 'changed', before: cell({ ...before, raw: visible(before.raw) }, mode), after: cell({ ...after, raw: visible(after.raw) }, mode) };
  }
  const [old, now] = [words(x), words(y)];
  const most = long ? RICH_WORDS : MAX_WORDS;
  if (Math.max(x.length, y.length) > (long ? RICH_CELL : MAX_CELL) || old.length > most || now.length > most) return row();
  return row(...changedParts(before, after, raw));
}

interface Token {
  text: string;
  key: string;
}

/** A line's elements, attributes and texts, each with its normal form; joined, the texts are the line, trimmed */
function tokensOf(line: DiffLine): Token[] {
  const tokens = line.pieces.flatMap(({ text, type }) => (type === 'tag' ? tagParts(text, line.generated) : [{ text, key: normalForm(text, type, undefined, line.generated) }]));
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
