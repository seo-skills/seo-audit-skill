/**
 * Which lines two versions of a page share, in order.
 *
 * Patience first: lines that occur once on each side are matched, which keeps
 * a moved block from tearing the lines around it apart and splits a large
 * page into small gaps. Each gap is then compared with Myers' algorithm.
 *
 * Both parts are bounded. A gap whose sides have almost nothing in common, or
 * a page that used up the whole budget, is answered as one replaced block:
 * still true, only coarser, and counted so that the caller can say so.
 */

/** `length` lines from `before` on the old side and `after` on the new are the same */
export interface Match {
  before: number;
  after: number;
  length: number;
}

export interface SequenceDiff {
  matches: Match[];
  /** Gaps given as one replaced block because comparing them would take too long */
  coarseGaps: number;
}

/** Most edits looked for in one gap: its memory grows with the square of this */
const MAX_EDITS = 1500;
/** Steps for a whole comparison: about a second at worst */
const BUDGET = 60_000_000;

export function diffSequence(before: ArrayLike<number>, after: ArrayLike<number>, budget = BUDGET): SequenceDiff {
  const matches: Match[] = [];
  let coarseGaps = 0;
  let left = budget;

  const match = (a: number, b: number, length: number) => {
    if (length === 0) return;
    const last = matches[matches.length - 1];
    if (last && last.before + last.length === a && last.after + last.length === b) last.length += length;
    else matches.push({ before: a, after: b, length });
  };

  /** Lines that occur once in each range and come in the same order on both sides */
  const anchors = (a0: number, a1: number, b0: number, b1: number): Array<[number, number]> => {
    const seen = new Map<number, { inA: number; inB: number; a: number; b: number }>();
    for (let i = a0; i < a1; i++) {
      const entry = seen.get(before[i]!);
      if (entry) entry.inA++;
      else seen.set(before[i]!, { inA: 1, inB: 0, a: i, b: -1 });
    }
    for (let j = b0; j < b1; j++) {
      const entry = seen.get(after[j]!);
      if (!entry) continue;
      entry.inB++;
      entry.b = j;
    }
    // Map order is the order in `before`; the longest increasing run in `after` is kept
    const pairs = [...seen.values()].filter((entry) => entry.inA === 1 && entry.inB === 1);
    const tails: number[] = [];
    const previous = new Int32Array(pairs.length);
    pairs.forEach((pair, i) => {
      let low = 0;
      let high = tails.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (pairs[tails[middle]!]!.b < pair.b) low = middle + 1;
        else high = middle;
      }
      previous[i] = low > 0 ? tails[low - 1]! : -1;
      tails[low] = i;
    });
    const run: Array<[number, number]> = [];
    for (let i = tails.length > 0 ? tails[tails.length - 1]! : -1; i >= 0; i = previous[i]!) run.push([pairs[i]!.a, pairs[i]!.b]);
    return run.reverse();
  };

  /** Myers' greedy algorithm; false when it takes more edits or steps than allowed */
  const myers = (a0: number, a1: number, b0: number, b1: number): boolean => {
    const n = a1 - a0;
    const m = b1 - b0;
    const most = Math.min(n + m, MAX_EDITS);
    const offset = most + 1;
    const furthest = new Int32Array(2 * most + 3);
    const trace: Int32Array[] = [];
    for (let edits = 0; edits <= most; edits++) {
      trace.push(furthest.slice(offset - edits - 1, offset + edits + 2));
      for (let k = -edits; k <= edits; k += 2) {
        let x =
          k === -edits || (k !== edits && furthest[offset + k - 1]! < furthest[offset + k + 1]!)
            ? furthest[offset + k + 1]!
            : furthest[offset + k - 1]! + 1;
        let y = x - k;
        const from = x;
        while (x < n && y < m && before[a0 + x] === after[b0 + y]) {
          x++;
          y++;
        }
        left -= x - from + 1;
        furthest[offset + k] = x;
        if (k === n - m && x >= n) {
          walkBack(trace, edits, k, a0, b0, n, m);
          return true;
        }
      }
      if (left < 0) return false;
    }
    return false;
  };

  const walkBack = (trace: Int32Array[], edits: number, k: number, a0: number, b0: number, n: number, m: number) => {
    const found: Match[] = [];
    let x = n;
    let y = m;
    for (let d = edits; d >= 0; d--) {
      // trace[d] holds diagonals -d-1 to d+1, as they stood before step d
      const row = trace[d]!;
      const at = (diagonal: number) => row[diagonal + d + 1]!;
      const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
      const start = d === 0 ? 0 : down ? at(k + 1) : at(k - 1) + 1;
      if (x > start) found.push({ before: a0 + start, after: b0 + (start - k), length: x - start });
      if (d === 0) break;
      k = down ? k + 1 : k - 1;
      x = at(k);
      y = x - k;
    }
    for (const { before: a, after: b, length } of found.reverse()) match(a, b, length);
  };

  // A stack rather than recursion: the work left, last first
  const work: Array<{ gap: [number, number, number, number] } | { match: Match }> = [
    { gap: [0, before.length, 0, after.length] },
  ];
  while (work.length > 0) {
    const next = work.pop()!;
    if ('match' in next) {
      match(next.match.before, next.match.after, next.match.length);
      continue;
    }
    let [a0, a1, b0, b1] = next.gap;
    const startA = a0;
    const startB = b0;
    while (a0 < a1 && b0 < b1 && before[a0] === after[b0]) {
      a0++;
      b0++;
    }
    match(startA, startB, a0 - startA);
    let tail = 0;
    while (a0 < a1 && b0 < b1 && before[a1 - 1] === after[b1 - 1]) {
      a1--;
      b1--;
      tail++;
    }
    if (tail > 0) work.push({ match: { before: a1, after: b1, length: tail } });
    if (a0 === a1 || b0 === b1) continue;

    left -= a1 - a0 + (b1 - b0);
    const shared = left > 0 ? anchors(a0, a1, b0, b1) : [];
    if (shared.length === 0) {
      if (left <= 0 || !myers(a0, a1, b0, b1)) coarseGaps++;
      continue;
    }
    const parts: typeof work = [];
    let [a, b] = [a0, b0];
    for (const [i, j] of shared) {
      parts.push({ gap: [a, i, b, j] }, { match: { before: i, after: j, length: 1 } });
      [a, b] = [i + 1, j + 1];
    }
    parts.push({ gap: [a, a1, b, b1] });
    work.push(...parts.reverse());
  }
  return { matches, coarseGaps };
}

/** Texts as numbers, equal exactly when the texts are: quick to compare */
export function intern(...lists: ReadonlyArray<readonly string[]>): Int32Array[] {
  const ids = new Map<string, number>();
  return lists.map((list) =>
    Int32Array.from(list, (text) => {
      let id = ids.get(text);
      if (id === undefined) ids.set(text, (id = ids.size));
      return id;
    })
  );
}
