/**
 * How an address is written on the screen. Nothing here changes an address:
 * what is linked, copied, sent and stored is the one the audit has.
 *
 * `shortUrls` cuts the addresses of a list to a width so that no two of them
 * read the same; one that no cut of that width tells apart is not cut at all.
 */

import { UNSEEN, escaped, readableUrl } from '../../src/shared/readable-url.js';

export { readableUrl };

export interface UrlPiece {
  text: string;
  /** Cut from what is seen; an ellipsis stands for it. It is still in the document. */
  cut: boolean;
}

export interface ShortUrl {
  /** What comes before the text and need not be seen: the scheme, and the host when all share it */
  origin: string;
  pieces: UrlPiece[];
  /** Letters of the first piece that are the host */
  host: number;
  /** Nothing is cut, though it is wider than its line: it takes as many lines as it needs */
  wraps: boolean;
}

interface Line {
  origin: string;
  host: number;
  text: string;
  /** What is seen as one letter each, and how many cells it takes */
  letters: string[];
  cells: number[];
  width: number;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
// eslint-disable-next-line no-control-regex
const lettersOf = (text: string): string[] => (/^[\x00-\x7f]*$/.test(text) ? text.split('') : Array.from(segmenter.segment(text), ({ segment }) => segment));
/** Wide letters take two cells of a monospaced line */
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;
const cellsOf = (letter: string): number => (letter.length === 1 && letter < '\u1100' ? 1 : WIDE.test(letter) ? 2 : 1);

function parts(url: string): { scheme: string; host: string; rest: string } {
  const match = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)(.*)$/is.exec(url);
  return match ? { scheme: match[1]!, host: match[2]!, rest: match[3]! || '/' } : { scheme: '', host: '', rest: url };
}

/** Kept stretches of a line, from letter to letter */
type Kept = ReadonlyArray<readonly [number, number]>;

/** Whether `text` could be what is behind the kept stretches and the ellipses between them */
function reads(line: Line, kept: Kept, text: string): boolean {
  const said = kept.map(([from, to]) => line.letters.slice(from, to).join(''));
  const open = kept.at(-1)![1] < line.letters.length;
  let at = 0;
  for (const [i, piece] of said.entries()) {
    if (i === said.length - 1 && !open) return text.length - piece.length >= at && text.endsWith(piece);
    const found = i === 0 && kept[0]![0] === 0 ? (text.startsWith(piece) ? 0 : -1) : text.indexOf(piece, at);
    if (found < 0) return false;
    at = found + piece.length;
  }
  return true;
}

const HOLD = 10;

/** The ways to cut a line to `fit` cells, the one that is easiest to read first */
function* cuts(line: Line, fit: number, alike: () => Line[]): Generator<Kept> {
  const { letters, cells } = line;
  const end = letters.length;
  /** The most letters from `from` on, or back from `to`, in so many cells */
  const ahead = (from: number, room: number) => {
    let to = from;
    for (let used = 0; to < end && used + cells[to]! <= room; to++) used += cells[to]!;
    return to;
  };
  const back = (to: number, room: number) => {
    let from = to;
    for (let used = 0; from > 0 && used + cells[from - 1]! <= room; from--) used += cells[from - 1]!;
    return from;
  };
  const wide = (from: number, to: number) => cells.slice(from, to).reduce((sum, one) => sum + one, 0);

  // The host first, when the list has several; one too long keeps its start, where a subdomain is
  const host = line.host === 0 ? 0 : ahead(0, Math.min(wide(0, line.host), Math.max(8, Math.floor(fit * 0.5))));
  const lead: Array<[number, number]> = host > 0 ? [[0, host]] : [];
  const room = fit - wide(0, host) - 1;
  if (room < 6) {
    yield [[0, ahead(0, fit - 1)]];
    return;
  }
  const query = letters.indexOf('?', line.host);
  const path = query < 0 ? end : query;
  const slashes: number[] = [];
  for (let i = line.host; i < path; i++) if (letters[i] === '/' && i + 1 < end) slashes.push(i);

  // Whole last folders: `…/shoes/red`
  const folder = slashes.find((at) => at > host && wide(at, end) <= room);
  if (folder !== undefined) yield [...lead, [folder, end]];
  // The start and the end of the last one: `…/summer-shoes-…-42.html`
  const last = Math.max(slashes.at(-1) ?? line.host, host);
  const tail = Math.min(12, Math.floor((room - 1) / 3));
  if (wide(last, end) > room) yield [...lead, [last, ahead(last, room - 1 - tail)], [back(end, tail), end]];
  // From where it parts from the ones it would be taken for
  const others = alike();
  const common = others.map((other) => {
    let i = 0;
    while (i < end && letters[i] === other.letters[i]) i++;
    return i;
  });
  for (const parting of [...new Set(common)].sort((a, b) => b - a).slice(0, 4)) {
    let from = Math.max(host, Math.min(parting, end - 1));
    for (let i = from; i > Math.max(host, from - HOLD); i--) {
      if (/[/?&=_-]/.test(letters[i]!)) {
        from = i;
        break;
      }
    }
    if (wide(from, end) <= room) yield [...lead, [back(end, room), end]];
    else {
      yield [...lead, [from, ahead(from, room - 1 - tail)], [back(end, tail), end]];
      yield [...lead, [from, ahead(from, room - 1)]];
    }
  }
  // Where one is the start of another, only the end says so
  yield [...lead, [back(end, room), end]];
}

function toPieces(line: Line, kept: Kept): UrlPiece[] {
  const pieces: UrlPiece[] = [];
  let at = 0;
  const add = (from: number, to: number, cut: boolean) => {
    if (to <= from) return;
    const text = line.letters.slice(from, to).join('');
    const before = pieces.at(-1);
    if (before?.cut === cut) before.text += text;
    else pieces.push({ text, cut });
  };
  for (const [from, to] of kept) {
    add(at, from, true);
    add(Math.max(from, at), to, false);
    at = Math.max(at, to);
  }
  add(at, line.letters.length, true);
  return pieces;
}

/** What is seen of a line: what is kept, with an ellipsis for each stretch that is not */
const seenOf = (line: Line, kept: Kept): string => toPieces(line, kept).map(({ text, cut }) => (cut ? '…' : text)).join('');

/**
 * The cut of each line, null for one that is left whole. A line is first cut
 * for reading, so that no other could be meant. Where the width is too small
 * for that, lines can come out the same: those are cut again, by where they
 * part from one another, until each reads as itself. What is left then
 * (they part twice, too far from each other) is shown whole.
 */
function cutLines(lines: readonly Line[], fit: number): Array<Kept | null> {
  const kept = lines.map((line): Kept => {
    if (line.width <= fit) return [[0, line.letters.length]];
    let best: Kept = [];
    let alike: Line[] = [];
    let least = Infinity;
    for (const cut of cuts(line, fit, () => alike)) {
      const others = lines.filter((other) => other !== line && reads(line, cut, other.text));
      if (alike.length === 0) alike = others;
      if (others.length < least) [least, best] = [others.length, cut];
      if (least === 0) break;
    }
    return best;
  });

  const seen = lines.map((line, i) => seenOf(line, kept[i]!));
  const shown = new Map<string, number[]>();
  seen.forEach((text, i) => shown.set(text, [...(shown.get(text) ?? []), i]));
  const result: Array<Kept | null> = kept;
  for (const [text, same] of [...shown]) {
    if (same.length === 1) continue;
    const group = same.map((i) => lines[i]!);
    shown.delete(text);
    for (const i of same) {
      const line = lines[i]!;
      if (line.width <= fit) {
        shown.set(text, [i]);
        continue;
      }
      const rest = group.filter((other) => other !== line);
      // One that shows what this address has and the others of the group have not
      const own = [...cuts(line, fit, () => rest)]
        .filter((cut) => !rest.some((other) => reads(line, cut, other.text)))
        .map((cut) => ({ cut, text: seenOf(line, cut) }))
        .find((one) => !shown.has(one.text));
      result[i] = own?.cut ?? null;
      if (own) shown.set(own.text, [i]);
    }
  }
  return result;
}

/**
 * The addresses of one list, each in `fit` cells of a monospaced line; null
 * leaves them whole. An address is cut where it stays readable, and never to
 * something another address of the list could be read as, while a cut of that
 * width can tell them apart. No two are ever shown as the same text: what no
 * cut can tell apart is left whole, over several lines. `withHost` puts the
 * host before the path: of all of them, or of those on another host than the
 * one named.
 */
export function shortUrls(urls: readonly string[], fit: number | null, withHost: boolean | string = false): Map<string, ShortUrl> {
  const all = [...new Set(urls)];
  const split = all.map(parts);
  const named = split.map(({ host }) => (typeof withHost === 'string' ? host !== withHost : withHost));
  // The same page over http and https is two addresses, wherever it is
  const schemes = new Map<string, Set<string>>();
  for (const { scheme, host, rest } of split) schemes.set(host + rest, (schemes.get(host + rest) ?? new Set()).add(scheme.toLowerCase()));
  const before = split.map(({ scheme, host, rest }, i) => {
    const both = schemes.get(host + rest)!.size > 1;
    return (both ? scheme : '') + (both || named[i] ? host : '');
  });
  const written = split.map(({ rest }, i) => before[i] + rest);
  const readable = written.map(readableUrl);
  // Two spellings of one address read the same once they are decoded
  const spelled = new Map<string, number>();
  for (const text of readable) spelled.set(text.normalize('NFC'), (spelled.get(text.normalize('NFC')) ?? 0) + 1);

  const lines = all.map((_, i): Line => {
    const { scheme, host } = split[i]!;
    const text = spelled.get(readable[i]!.normalize('NFC'))! > 1 ? written[i]!.replace(new RegExp(UNSEEN.source, 'gu'), escaped) : readable[i]!;
    const letters = lettersOf(text);
    const cells = letters.map(cellsOf);
    return {
      origin: (scheme + host).slice(0, scheme.length + host.length - before[i]!.length),
      host: before[i]!.length,
      text, letters, cells,
      width: cells.reduce((sum, one) => sum + one, 0),
    };
  });

  const cut = fit === null ? null : cutLines(lines, Math.max(fit, 8));
  return new Map(
    lines.map((line, i) => {
      const kept = cut === null ? undefined : cut[i];
      return [all[i]!, { origin: line.origin, host: line.host, pieces: toPieces(line, kept ?? [[0, line.letters.length]]), wraps: kept === null }];
    })
  );
}
